//! Library MCP bodies and per-client config slots (Cursor / Claude / Qoder / Codex).
//! Secrets stay in the credential store; library JSON never keeps plaintext tokens.
//! Client adapters: `json` (`mcpServers` object) and `toml` (Codex `[mcp_servers.*]`).

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::open::{canonicalize_or_absolute, load_profile, save_profile, OpenError, OpenPaths};
use crate::profile::{MachineProfile, RegisteredMcpClient};
use crate::webdav::CredentialStore;

const SECRET_PLACEHOLDER: &str = "";
const MASK: &str = "••••••";

/// Built-in MCP client presets. Paths are relative to home or appdata as noted.
#[derive(Debug, Clone, Copy)]
struct McpPresetDef {
    id: &'static str,
    display_name: &'static str,
    /// Relative path under home, or under appdata when `under_appdata` is true.
    config_rel: &'static str,
    under_appdata: bool,
    /// Alternate relative path under home (tried when primary missing).
    alt_home_rel: Option<&'static str>,
    /// `json` or `toml`.
    format: &'static str,
}

const MCP_PRESETS: &[McpPresetDef] = &[
    McpPresetDef {
        id: "cursor",
        display_name: "Cursor",
        config_rel: ".cursor/mcp.json",
        under_appdata: false,
        alt_home_rel: None,
        format: "json",
    },
    McpPresetDef {
        id: "claude",
        display_name: "Claude Code",
        config_rel: ".claude.json",
        under_appdata: false,
        alt_home_rel: Some(".claude/settings.json"),
        format: "json",
    },
    McpPresetDef {
        id: "qoder",
        display_name: "Qoder",
        config_rel: "Qoder/SharedClientCache/mcp.json",
        under_appdata: true,
        alt_home_rel: Some(".qoder/mcp.json"),
        format: "json",
    },
    McpPresetDef {
        id: "codex",
        display_name: "Codex",
        config_rel: ".codex/config.toml",
        under_appdata: false,
        alt_home_rel: None,
        format: "toml",
    },
];

/// One server as stored in `{library}/mcp/{name}.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerBody {
    /// Client-facing server definition (secrets emptied).
    pub definition: Value,
    /// Dot-paths into `definition` that hold secrets (e.g. `env.API_KEY`).
    #[serde(default)]
    pub secret_keys: Vec<String>,
    #[serde(default)]
    pub expected_agents: Vec<String>,
    #[serde(default)]
    pub expected_machines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpPresetOffer {
    pub id: String,
    pub display_name: String,
    pub config_path: String,
    pub format: String,
    pub writable: bool,
    /// True when the config file already exists on disk.
    pub config_exists: bool,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpClientRegistration {
    pub id: String,
    pub display_name: String,
    pub config_path: String,
    #[serde(default = "default_json_format")]
    pub format: String,
    pub writable: bool,
}

fn default_json_format() -> String {
    "json".to_string()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpPage {
    pub clients: Vec<McpClientScan>,
    pub preset_offers: Vec<McpPresetOffer>,
    /// Library server names (for library view matrix).
    pub library_servers: Vec<McpLibraryRow>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpLibraryRow {
    pub name: String,
    pub expected_agents: Vec<String>,
    pub expected_machines: Vec<String>,
    /// clientId → source
    pub client_statuses: BTreeMap<String, String>,
    pub summary_source: String,
    /// Masked definition JSON for preview.
    pub masked_definition: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpClientScan {
    pub id: String,
    pub display_name: String,
    pub config_path: String,
    pub writable: bool,
    pub format: String,
    pub groups: Vec<McpGroup>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpGroup {
    /// `localOnly`, `notInstalled`, `consistent`, or `modified`.
    pub source: String,
    pub folded_by_default: bool,
    pub servers: Vec<McpEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpEntry {
    pub name: String,
    pub in_library: bool,
    pub expected_agents: Vec<String>,
    pub expected_machines: Vec<String>,
    /// Masked JSON preview of the client (or library) definition.
    pub masked_definition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpDiffSides {
    pub library_text: String,
    pub client_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopyMcpResult {
    pub copied: Vec<String>,
    pub needs_confirm: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteMcpPreview {
    pub last_copy_without_library: Vec<String>,
    pub warnings: Vec<String>,
}

/// Account key for [`CredentialStore`]: `mcp:{server}:{secret_path}`.
pub fn mcp_secret_account_key(server: &str, secret_path: &str) -> String {
    format!("mcp:{server}:{secret_path}")
}

/// Preset MCP clients with resolved default paths. Always offered (path may not exist yet).
pub fn mcp_preset_offers(home: &Path, appdata: &Path) -> Vec<McpPresetOffer> {
    let mut offers = Vec::new();
    for preset in MCP_PRESETS {
        let (path, exists) = resolve_preset_path(preset, home, appdata);
        let config_path = match canonicalize_or_absolute(&path) {
            Ok(p) => p.to_string_lossy().into_owned(),
            Err(_) => path.to_string_lossy().into_owned(),
        };
        offers.push(McpPresetOffer {
            id: preset.id.to_string(),
            display_name: preset.display_name.to_string(),
            config_path,
            format: preset.format.to_string(),
            writable: true,
            config_exists: exists,
        });
    }
    offers
}

fn resolve_preset_path(preset: &McpPresetDef, home: &Path, appdata: &Path) -> (PathBuf, bool) {
    let primary = if preset.under_appdata {
        appdata.join(preset.config_rel)
    } else {
        home.join(preset.config_rel)
    };
    if primary.is_file() {
        return (primary, true);
    }
    if let Some(alt) = preset.alt_home_rel {
        let alt_path = home.join(alt);
        if alt_path.is_file() {
            return (alt_path, true);
        }
        // Prefer primary default path for registration even if missing.
        if primary.parent().map(|p| p.is_dir()).unwrap_or(false)
            || (!preset.under_appdata && home.join(preset.config_rel).parent().is_some())
        {
            return (primary, false);
        }
        return (alt_path, false);
    }
    (primary, false)
}

/// Persist an MCP client into the machine profile.
pub fn register_mcp_client(
    paths: &OpenPaths,
    registration: McpClientRegistration,
) -> Result<(), OpenError> {
    let id = registration.id.trim();
    let display_name = registration.display_name.trim();
    let config_path_raw = registration.config_path.trim();
    let format = registration.format.trim();
    if id.is_empty() {
        return Err(OpenError::Mcp("MCP 客户端 id 不能为空".into()));
    }
    if display_name.is_empty() {
        return Err(OpenError::Mcp("请填写显示名".into()));
    }
    if config_path_raw.is_empty() {
        return Err(OpenError::Mcp("请填写配置路径".into()));
    }
    let format = normalize_mcp_format(format)?;

    let absolute = canonicalize_or_absolute(Path::new(config_path_raw))?;
    let absolute_str = absolute.to_string_lossy().into_owned();

    let mut profile = load_profile(&paths.config_dir)?;
    if let Some(existing) = profile.mcp_clients.iter_mut().find(|c| c.id == id) {
        existing.display_name = display_name.to_string();
        existing.config_path = absolute_str;
        existing.format = format.to_string();
        existing.writable = registration.writable;
    } else {
        profile.mcp_clients.push(RegisteredMcpClient {
            id: id.to_string(),
            display_name: display_name.to_string(),
            config_path: absolute_str,
            format: format.to_string(),
            writable: registration.writable,
        });
    }
    save_profile(&paths.config_dir, &profile)
}

/// Read-only scan of library MCP bodies vs registered client configs.
pub fn scan_mcp(
    paths: &OpenPaths,
    home: &Path,
    appdata: &Path,
    name_query: &str,
) -> Result<McpPage, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let query = name_query.trim().to_ascii_lowercase();
    let library = Path::new(&profile.library_path);
    let library_bodies = load_all_library_bodies(library)?;
    let library_names: HashSet<String> = library_bodies.keys().cloned().collect();

    let mut clients = Vec::new();
    for client in &profile.mcp_clients {
        let servers_map =
            read_client_servers(&client.config_path, &client.format).unwrap_or_default();
        let mut by_source: BTreeMap<String, Vec<McpEntry>> = BTreeMap::new();

        let mut seen_on_client: HashSet<String> = HashSet::new();
        for (name, def) in &servers_map {
            if !query.is_empty() && !name.to_ascii_lowercase().contains(&query) {
                continue;
            }
            seen_on_client.insert(name.clone());
            let (expected_agents, expected_machines, in_library) =
                match library_bodies.get(name) {
                    Some(body) => (
                        body.expected_agents.clone(),
                        body.expected_machines.clone(),
                        true,
                    ),
                    None => (Vec::new(), Vec::new(), false),
                };
            let source = if !in_library {
                "localOnly"
            } else if definitions_match(
                &library_bodies[name].definition,
                &library_bodies[name].secret_keys,
                def,
            ) {
                "consistent"
            } else {
                "modified"
            };
            let masked = mask_definition_json(def, &library_bodies.get(name).map(|b| b.secret_keys.as_slice()).unwrap_or(&[]));
            by_source.entry(source.to_string()).or_default().push(McpEntry {
                name: name.clone(),
                in_library,
                expected_agents,
                expected_machines,
                masked_definition: masked,
            });
        }

        // Expected but missing on this client / machine.
        for (name, body) in &library_bodies {
            if seen_on_client.contains(name) {
                continue;
            }
            if !query.is_empty() && !name.to_ascii_lowercase().contains(&query) {
                continue;
            }
            if !is_expected_on_machine(body, &client.id, &profile.machine_name) {
                continue;
            }
            if servers_map.contains_key(name) {
                continue;
            }
            let masked = mask_definition_json(&body.definition, &body.secret_keys);
            by_source
                .entry("notInstalled".to_string())
                .or_default()
                .push(McpEntry {
                    name: name.clone(),
                    in_library: true,
                    expected_agents: body.expected_agents.clone(),
                    expected_machines: body.expected_machines.clone(),
                    masked_definition: masked,
                });
        }

        let mut groups = Vec::new();
        for source in ["modified", "notInstalled", "localOnly", "consistent"] {
            if let Some(mut servers) = by_source.remove(source) {
                servers.sort_by(|a, b| a.name.cmp(&b.name));
                groups.push(McpGroup {
                    source: source.to_string(),
                    folded_by_default: source == "consistent",
                    servers,
                });
            }
        }

        clients.push(McpClientScan {
            id: client.id.clone(),
            display_name: client.display_name.clone(),
            config_path: client.config_path.clone(),
            writable: client.writable,
            format: client.format.clone(),
            groups,
        });
    }

    let mut library_servers = Vec::new();
    for (name, body) in &library_bodies {
        if !query.is_empty() && !name.to_ascii_lowercase().contains(&query) {
            continue;
        }
        let mut client_statuses = BTreeMap::new();
        for client in &profile.mcp_clients {
            let servers_map =
                read_client_servers(&client.config_path, &client.format).unwrap_or_default();
            let status = match servers_map.get(name) {
                Some(def) if definitions_match(&body.definition, &body.secret_keys, def) => {
                    "consistent"
                }
                Some(_) => "modified",
                None if is_expected_on_machine(body, &client.id, &profile.machine_name) => {
                    "notInstalled"
                }
                None => "absent",
            };
            if status != "absent" {
                client_statuses.insert(client.id.clone(), status.to_string());
            }
        }
        let summary = pick_summary(
            client_statuses
                .values()
                .map(|s| s.as_str())
                .collect::<Vec<_>>(),
        );
        library_servers.push(McpLibraryRow {
            name: name.clone(),
            expected_agents: body.expected_agents.clone(),
            expected_machines: body.expected_machines.clone(),
            client_statuses,
            summary_source: summary,
            masked_definition: mask_definition_json(&body.definition, &body.secret_keys),
        });
    }
    library_servers.sort_by(|a, b| a.name.cmp(&b.name));
    let _ = library_names;

    Ok(McpPage {
        clients,
        preset_offers: mcp_preset_offers(home, appdata),
        library_servers,
    })
}

/// Import one server from a client config into the library; extract secrets to the store.
pub fn import_mcp(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    client_id: &str,
    server_name: &str,
    agent_ids: &[String],
) -> Result<(), OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Mcp("库路径未设置".into()));
    }
    let client = find_client(&profile, client_id)?;
    let servers = read_client_servers(&client.config_path, &client.format)?;
    let definition = servers
        .get(&server_name)
        .cloned()
        .ok_or_else(|| OpenError::Mcp(format!("客户端上没有 server「{server_name}」")))?;

    let (clean, secret_keys, secrets) = extract_secrets(&definition);
    for (key, value) in &secrets {
        credentials
            .set_password(&mcp_secret_account_key(&server_name, key), value)
            .map_err(OpenError::Mcp)?;
    }

    let body = McpServerBody {
        definition: clean,
        secret_keys,
        expected_agents: agent_ids.to_vec(),
        expected_machines: Vec::new(),
    };
    write_library_body(&library, &server_name, &body)?;
    Ok(())
}

/// Replace expected install for one library MCP server.
pub fn set_mcp_expected_install(
    paths: &OpenPaths,
    server_name: &str,
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    let server_name = validate_server_name(server_name)?;
    for id in agent_ids.iter().chain(machines.iter()) {
        if id.contains(['/', '\\']) || Path::new(id).is_absolute() {
            return Err(OpenError::Mcp(
                "期望安装不能写绝对路径，只用客户端 id 或机器名".into(),
            ));
        }
    }
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let mut body = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    body.expected_agents = agent_ids.to_vec();
    body.expected_machines = machines.to_vec();
    write_library_body(&library, &server_name, &body)
}

/// Install library body into a registered client config, merging secrets from the store.
pub fn install_mcp(
    paths: &OpenPaths,
    credentials: &dyn CredentialStore,
    client_id: &str,
    server_name: &str,
) -> Result<(), OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let body = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    let client = find_client(&profile, client_id)?;
    if !client.writable {
        return Err(OpenError::Mcp("该 MCP 客户端是只读的，不能写入".into()));
    }
    let merged = merge_secrets(&body.definition, &body.secret_keys, &server_name, credentials)?;
    write_client_server(&client.config_path, &client.format, &server_name, merged)
}

/// Same as install — explicit overwrite.
pub fn overwrite_mcp_from_library(
    paths: &OpenPaths,
    credentials: &dyn CredentialStore,
    client_id: &str,
    server_name: &str,
) -> Result<(), OpenError> {
    install_mcp(paths, credentials, client_id, server_name)
}

/// Replace library body from client; re-extract secrets.
pub fn adopt_mcp_from_client(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    client_id: &str,
    server_name: &str,
) -> Result<(), OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let existing = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    let client = find_client(&profile, client_id)?;
    let servers = read_client_servers(&client.config_path, &client.format)?;
    let definition = servers
        .get(&server_name)
        .cloned()
        .ok_or_else(|| OpenError::Mcp(format!("客户端上没有 server「{server_name}」")))?;

    let (clean, secret_keys, secrets) = extract_secrets(&definition);
    for (key, value) in &secrets {
        credentials
            .set_password(&mcp_secret_account_key(&server_name, key), value)
            .map_err(OpenError::Mcp)?;
    }

    let body = McpServerBody {
        definition: clean,
        secret_keys,
        expected_agents: existing.expected_agents,
        expected_machines: existing.expected_machines,
    };
    write_library_body(&library, &server_name, &body)
}

/// Copy servers between registered clients. Source stays. Secrets copied in credential store.
pub fn copy_mcp(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    source_client_id: &str,
    server_names: &[String],
    target_client_id: &str,
) -> Result<CopyMcpResult, OpenError> {
    copy_mcp_inner(
        paths,
        credentials,
        source_client_id,
        server_names,
        target_client_id,
        false,
    )
}

/// Overwrite same-named servers on the target from the source.
pub fn copy_mcp_overwrite(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    source_client_id: &str,
    server_names: &[String],
    target_client_id: &str,
) -> Result<(), OpenError> {
    let result = copy_mcp_inner(
        paths,
        credentials,
        source_client_id,
        server_names,
        target_client_id,
        true,
    )?;
    if !result.needs_confirm.is_empty() {
        return Err(OpenError::Mcp(format!(
            "覆盖未确认：{}",
            result.needs_confirm.join(", ")
        )));
    }
    Ok(())
}

/// Copy then delete from source when every name copied with no pending confirm.
pub fn migrate_mcp(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    source_client_id: &str,
    server_names: &[String],
    target_client_id: &str,
) -> Result<CopyMcpResult, OpenError> {
    let result = copy_mcp(
        paths,
        credentials,
        source_client_id,
        server_names,
        target_client_id,
    )?;
    if !result.needs_confirm.is_empty() {
        return Ok(result);
    }
    delete_mcp_from_client(paths, source_client_id, &result.copied, false)?;
    Ok(result)
}

fn copy_mcp_inner(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    source_client_id: &str,
    server_names: &[String],
    target_client_id: &str,
    overwrite: bool,
) -> Result<CopyMcpResult, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let source = find_client(&profile, source_client_id)?;
    let target = find_client(&profile, target_client_id)?;
    if !target.writable {
        return Err(OpenError::Mcp("目标 MCP 客户端是只读的，不能写入".into()));
    }
    let source_servers = read_client_servers(&source.config_path, &source.format)?;
    let mut target_servers =
        read_client_servers(&target.config_path, &target.format).unwrap_or_default();

    let mut copied = Vec::new();
    let mut needs_confirm = Vec::new();

    for raw in server_names {
        let name = validate_server_name(raw)?;
        let def = source_servers
            .get(&name)
            .cloned()
            .ok_or_else(|| OpenError::Mcp(format!("来源客户端上没有 server「{name}」")))?;

        if let Some(existing) = target_servers.get(&name) {
            if definitions_equal_raw(&def, existing) {
                copied.push(name);
                continue;
            }
            if !overwrite {
                needs_confirm.push(name);
                continue;
            }
        }

        // Re-extract secrets from source entry into store under same server name.
        let (_, secret_keys, secrets) = extract_secrets(&def);
        for (key, value) in &secrets {
            credentials
                .set_password(&mcp_secret_account_key(&name, key), value)
                .map_err(OpenError::Mcp)?;
        }
        let _ = secret_keys;
        target_servers.insert(name.clone(), def);
        copied.push(name);
    }

    if overwrite || needs_confirm.is_empty() || !copied.is_empty() {
        // Write only when we actually changed something that was confirmed/copied.
        if overwrite || !copied.is_empty() {
            // Always write if we mutated target_servers for copied names.
            write_client_servers_map(&target.config_path, &target.format, &target_servers)?;
        }
    }

    Ok(CopyMcpResult {
        copied,
        needs_confirm,
    })
}

/// Preview warnings before deleting servers from a client.
pub fn preview_delete_mcp(
    paths: &OpenPaths,
    client_id: &str,
    server_names: &[String],
) -> Result<DeleteMcpPreview, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let client = find_client(&profile, client_id)?;
    let servers = read_client_servers(&client.config_path, &client.format).unwrap_or_default();

    let mut last_copy_without_library = Vec::new();
    let mut warnings = Vec::new();

    for raw in server_names {
        let name = validate_server_name(raw)?;
        if !servers.contains_key(&name) {
            continue;
        }
        let in_library = load_library_body(&library, &name)?.is_some();
        let elsewhere = profile.mcp_clients.iter().any(|c| {
            c.id != client.id
                && read_client_servers(&c.config_path, &c.format)
                    .map(|m| m.contains_key(&name))
                    .unwrap_or(false)
        });
        if !elsewhere && !in_library {
            last_copy_without_library.push(name.clone());
            warnings.push(format!(
                "「{name}」是本机最后一份，库里也没有正文；删了就没了。"
            ));
        }
    }

    Ok(DeleteMcpPreview {
        last_copy_without_library,
        warnings,
    })
}

/// Delete servers from one registered writable client. Optionally delete library body (single).
pub fn delete_mcp_from_client(
    paths: &OpenPaths,
    client_id: &str,
    server_names: &[String],
    also_delete_library: bool,
) -> Result<(), OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let client = find_client(&profile, client_id)?;
    if !client.writable {
        return Err(OpenError::Mcp("该 MCP 客户端是只读的，不能删除".into()));
    }
    let names: Vec<String> = server_names
        .iter()
        .map(|n| validate_server_name(n))
        .collect::<Result<Vec<_>, _>>()?;

    let library = PathBuf::from(&profile.library_path);
    if also_delete_library {
        if names.len() != 1 {
            return Err(OpenError::Mcp(
                "同时删库正文时一次只能选一个 server".into(),
            ));
        }
        let path = library_server_path(&library, &names[0]);
        if path.is_file() {
            fs::remove_file(&path)?;
        } else {
            return Err(OpenError::Mcp(format!("库里没有 MCP「{}」", names[0])));
        }
    }

    let mut servers = read_client_servers(&client.config_path, &client.format).unwrap_or_default();
    for name in &names {
        servers.remove(name);
    }
    write_client_servers_map(&client.config_path, &client.format, &servers)
}

/// Masked library vs client definition texts for the detail pane.
pub fn list_mcp_diff(
    paths: &OpenPaths,
    client_id: &str,
    server_name: &str,
) -> Result<McpDiffSides, OpenError> {
    read_mcp_diff(paths, client_id, server_name)
}

pub fn read_mcp_diff(
    paths: &OpenPaths,
    client_id: &str,
    server_name: &str,
) -> Result<McpDiffSides, OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let body = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    let client = find_client(&profile, client_id)?;
    let servers = read_client_servers(&client.config_path, &client.format)?;
    let client_def = servers.get(&server_name).cloned().unwrap_or(Value::Null);

    Ok(McpDiffSides {
        library_text: mask_definition_json(&body.definition, &body.secret_keys),
        client_text: mask_definition_json(&client_def, &body.secret_keys),
    })
}

// --- helpers ---

fn find_client<'a>(
    profile: &'a MachineProfile,
    client_id: &str,
) -> Result<&'a RegisteredMcpClient, OpenError> {
    profile
        .mcp_clients
        .iter()
        .find(|c| c.id == client_id)
        .ok_or_else(|| OpenError::Mcp(format!("未登记 MCP 客户端「{client_id}」")))
}

fn normalize_mcp_format(format: &str) -> Result<&'static str, OpenError> {
    match format.trim().to_ascii_lowercase().as_str() {
        "" | "json" => Ok("json"),
        "toml" => Ok("toml"),
        other => Err(OpenError::Mcp(format!(
            "不支持的 MCP 格式「{other}」，请选 json 或 toml"
        ))),
    }
}

fn validate_server_name(name: &str) -> Result<String, OpenError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(OpenError::Mcp("server 名不能为空".into()));
    }
    if name.contains(['/', '\\']) || name == "." || name == ".." || name.contains(':') {
        return Err(OpenError::Mcp("server 名无效".into()));
    }
    Ok(name.to_string())
}

fn library_mcp_dir(library: &Path) -> PathBuf {
    library.join("mcp")
}

fn library_server_path(library: &Path, name: &str) -> PathBuf {
    library_mcp_dir(library).join(format!("{name}.json"))
}

fn load_library_body(library: &Path, name: &str) -> Result<Option<McpServerBody>, OpenError> {
    let path = library_server_path(library, name);
    if !path.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path)?;
    let body: McpServerBody =
        serde_json::from_str(&text).map_err(|e| OpenError::Mcp(e.to_string()))?;
    Ok(Some(body))
}

fn load_all_library_bodies(library: &Path) -> Result<BTreeMap<String, McpServerBody>, OpenError> {
    let dir = library_mcp_dir(library);
    let mut map = BTreeMap::new();
    if !dir.is_dir() {
        return Ok(map);
    }
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if let Some(body) = load_library_body(library, stem)? {
            map.insert(stem.to_string(), body);
        }
    }
    Ok(map)
}

fn write_library_body(library: &Path, name: &str, body: &McpServerBody) -> Result<(), OpenError> {
    let dir = library_mcp_dir(library);
    fs::create_dir_all(&dir)?;
    let path = library_server_path(library, name);
    let stamp = unique_stamp();
    let temp = dir.join(format!(".agenttools-tmp-{name}-{stamp}.json"));
    let text = serde_json::to_string_pretty(body).map_err(|e| OpenError::Mcp(e.to_string()))?;
    fs::write(&temp, text)?;
    let temp_display = temp.to_string_lossy().into_owned();
    if let Err(e) = fs::rename(&temp, &path) {
        return Err(OpenError::Mcp(format!(
            "无法写入库内 MCP 正文（{e}）；临时文件留在 {temp_display}"
        )));
    }
    Ok(())
}

fn is_expected_on_machine(body: &McpServerBody, client_id: &str, machine_name: &str) -> bool {
    if !body.expected_agents.iter().any(|a| a == client_id) {
        return false;
    }
    if body.expected_machines.is_empty() {
        return true;
    }
    body.expected_machines.iter().any(|m| m == machine_name)
}

fn read_client_servers(
    config_path: &str,
    format: &str,
) -> Result<BTreeMap<String, Value>, OpenError> {
    let format = normalize_mcp_format(format)?;
    let path = Path::new(config_path);
    if !path.is_file() {
        return Ok(BTreeMap::new());
    }
    let text = fs::read_to_string(path)?;
    match format {
        "toml" => read_client_servers_toml(&text),
        _ => read_client_servers_json(&text),
    }
}

fn read_client_servers_json(text: &str) -> Result<BTreeMap<String, Value>, OpenError> {
    let root: Value = serde_json::from_str(text)
        .map_err(|e| OpenError::Mcp(format!("MCP 配置不是合法 JSON：{e}")))?;
    let Some(obj) = root.get("mcpServers").and_then(|v| v.as_object()) else {
        return Ok(BTreeMap::new());
    };
    let mut map = BTreeMap::new();
    for (k, v) in obj {
        map.insert(k.clone(), v.clone());
    }
    Ok(map)
}

fn read_client_servers_toml(text: &str) -> Result<BTreeMap<String, Value>, OpenError> {
    let root: toml::Value = toml::from_str(text)
        .map_err(|e| OpenError::Mcp(format!("MCP 配置不是合法 TOML：{e}")))?;
    let Some(servers) = root.get("mcp_servers").and_then(|v| v.as_table()) else {
        return Ok(BTreeMap::new());
    };
    let mut map = BTreeMap::new();
    for (name, def) in servers {
        map.insert(name.clone(), toml_to_json(def)?);
    }
    Ok(map)
}

fn write_client_server(
    config_path: &str,
    format: &str,
    name: &str,
    definition: Value,
) -> Result<(), OpenError> {
    let mut map = read_client_servers(config_path, format).unwrap_or_default();
    map.insert(name.to_string(), definition);
    write_client_servers_map(config_path, format, &map)
}

fn write_client_servers_map(
    config_path: &str,
    format: &str,
    servers: &BTreeMap<String, Value>,
) -> Result<(), OpenError> {
    let format = normalize_mcp_format(format)?;
    let path = PathBuf::from(config_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let stamp = unique_stamp();
    let parent = path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(if format == "toml" {
            "config.toml"
        } else {
            "mcp.json"
        });
    let temp = parent.join(format!(".agenttools-tmp-{file_name}-{stamp}"));
    let text = match format {
        "toml" => render_client_servers_toml(&path, servers)?,
        _ => render_client_servers_json(&path, servers)?,
    };
    fs::write(&temp, text)?;
    let temp_display = temp.to_string_lossy().into_owned();
    if let Err(e) = fs::rename(&temp, &path) {
        return Err(OpenError::Mcp(format!(
            "无法写入 MCP 配置（{e}）；临时文件留在 {temp_display}"
        )));
    }
    Ok(())
}

fn render_client_servers_json(
    path: &Path,
    servers: &BTreeMap<String, Value>,
) -> Result<String, OpenError> {
    let mut root = if path.is_file() {
        let text = fs::read_to_string(path)?;
        serde_json::from_str::<Value>(&text).unwrap_or_else(|_| json!({}))
    } else {
        json!({})
    };
    if !root.is_object() {
        root = json!({});
    }
    let obj = root.as_object_mut().unwrap();
    let mut servers_obj = Map::new();
    for (k, v) in servers {
        servers_obj.insert(k.clone(), v.clone());
    }
    obj.insert("mcpServers".to_string(), Value::Object(servers_obj));
    let text = serde_json::to_string_pretty(&root).map_err(|e| OpenError::Mcp(e.to_string()))?;
    Ok(format!("{text}\n"))
}

fn render_client_servers_toml(
    path: &Path,
    servers: &BTreeMap<String, Value>,
) -> Result<String, OpenError> {
    let mut root = if path.is_file() {
        let text = fs::read_to_string(path)?;
        toml::from_str::<toml::Value>(&text).unwrap_or_else(|_| toml::Value::Table(toml::map::Map::new()))
    } else {
        toml::Value::Table(toml::map::Map::new())
    };
    if !root.is_table() {
        root = toml::Value::Table(toml::map::Map::new());
    }
    let table = root.as_table_mut().unwrap();
    let mut servers_table = toml::map::Map::new();
    for (name, def) in servers {
        servers_table.insert(name.clone(), json_to_toml(def)?);
    }
    table.insert(
        "mcp_servers".to_string(),
        toml::Value::Table(servers_table),
    );
    let text = toml::to_string_pretty(&root).map_err(|e| OpenError::Mcp(e.to_string()))?;
    Ok(text)
}

fn toml_to_json(value: &toml::Value) -> Result<Value, OpenError> {
    serde_json::to_value(value).map_err(|e| OpenError::Mcp(e.to_string()))
}

fn json_to_toml(value: &Value) -> Result<toml::Value, OpenError> {
    match value {
        Value::Null => Ok(toml::Value::String(String::new())),
        Value::Bool(b) => Ok(toml::Value::Boolean(*b)),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(toml::Value::Integer(i))
            } else if let Some(u) = n.as_u64() {
                if u <= i64::MAX as u64 {
                    Ok(toml::Value::Integer(u as i64))
                } else {
                    Ok(toml::Value::Float(u as f64))
                }
            } else if let Some(f) = n.as_f64() {
                Ok(toml::Value::Float(f))
            } else {
                Err(OpenError::Mcp("无法把数字写入 TOML".into()))
            }
        }
        Value::String(s) => Ok(toml::Value::String(s.clone())),
        Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(json_to_toml(item)?);
            }
            Ok(toml::Value::Array(out))
        }
        Value::Object(obj) => {
            let mut map = toml::map::Map::new();
            for (k, v) in obj {
                map.insert(k.clone(), json_to_toml(v)?);
            }
            Ok(toml::Value::Table(map))
        }
    }
}

fn key_looks_secret(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    const NEEDLES: &[&str] = &[
        "token",
        "secret",
        "password",
        "passwd",
        "api_key",
        "apikey",
        "api-key",
        "authorization",
        "access_key",
        "access-key",
        "private_key",
        "private-key",
        "credential",
        "auth",
    ];
    NEEDLES.iter().any(|n| lower.contains(n))
}

/// Pull secret-looking string fields out of a definition. Returns cleaned def, keys, values.
fn extract_secrets(definition: &Value) -> (Value, Vec<String>, BTreeMap<String, String>) {
    let mut secrets = BTreeMap::new();
    let mut keys = Vec::new();
    let clean = walk_extract(definition, "", &mut keys, &mut secrets);
    (clean, keys, secrets)
}

fn walk_extract(
    value: &Value,
    path: &str,
    keys: &mut Vec<String>,
    secrets: &mut BTreeMap<String, String>,
) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                let child_path = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                if let Value::String(s) = v {
                    if key_looks_secret(k) && !s.is_empty() {
                        keys.push(child_path.clone());
                        secrets.insert(child_path, s.clone());
                        out.insert(k.clone(), Value::String(SECRET_PLACEHOLDER.to_string()));
                        continue;
                    }
                }
                out.insert(k.clone(), walk_extract(v, &child_path, keys, secrets));
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(
            arr.iter()
                .enumerate()
                .map(|(i, v)| walk_extract(v, &format!("{path}[{i}]"), keys, secrets))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn merge_secrets(
    definition: &Value,
    secret_keys: &[String],
    server_name: &str,
    credentials: &dyn CredentialStore,
) -> Result<Value, OpenError> {
    let mut merged = definition.clone();
    for key in secret_keys {
        let account = mcp_secret_account_key(server_name, key);
        let Some(password) = credentials.get_password(&account).map_err(OpenError::Mcp)? else {
            continue;
        };
        set_path_string(&mut merged, key, &password);
    }
    Ok(merged)
}

fn set_path_string(value: &mut Value, path: &str, new_val: &str) {
    let parts: Vec<&str> = path.split('.').collect();
    let mut cur = value;
    for (i, part) in parts.iter().enumerate() {
        if i + 1 == parts.len() {
            if let Value::Object(map) = cur {
                map.insert((*part).to_string(), Value::String(new_val.to_string()));
            }
            return;
        }
        match cur {
            Value::Object(map) => {
                cur = map
                    .entry((*part).to_string())
                    .or_insert_with(|| Value::Object(Map::new()));
            }
            _ => return,
        }
    }
}

fn get_path_string(value: &Value, path: &str) -> Option<String> {
    let mut cur = value;
    for part in path.split('.') {
        cur = cur.get(part)?;
    }
    cur.as_str().map(|s| s.to_string())
}

fn normalize_for_compare(definition: &Value, secret_keys: &[String]) -> Value {
    let mut normalized = definition.clone();
    for key in secret_keys {
        if get_path_string(&normalized, key).is_some() {
            set_path_string(&mut normalized, key, SECRET_PLACEHOLDER);
        }
    }
    // Also empty any secret-looking keys present on the client side.
    normalized = blank_secret_looking(&normalized);
    normalized
}

fn blank_secret_looking(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                if let Value::String(s) = v {
                    if key_looks_secret(k) && !s.is_empty() {
                        out.insert(k.clone(), Value::String(SECRET_PLACEHOLDER.to_string()));
                        continue;
                    }
                }
                out.insert(k.clone(), blank_secret_looking(v));
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(blank_secret_looking).collect()),
        other => other.clone(),
    }
}

fn definitions_match(library_def: &Value, secret_keys: &[String], client_def: &Value) -> bool {
    let left = normalize_for_compare(library_def, secret_keys);
    let right = normalize_for_compare(client_def, secret_keys);
    canonical_json(&left) == canonical_json(&right)
}

fn definitions_equal_raw(a: &Value, b: &Value) -> bool {
    canonical_json(&blank_secret_looking(a)) == canonical_json(&blank_secret_looking(b))
}

fn canonical_json(value: &Value) -> String {
    // Stable hash via sorted pretty-ish serialization.
    let mut hasher = Sha256::new();
    hash_value(value, &mut hasher);
    format!("{:x}", hasher.finalize())
}

fn hash_value(value: &Value, hasher: &mut Sha256) {
    match value {
        Value::Null => hasher.update(b"null"),
        Value::Bool(b) => hasher.update([u8::from(*b)]),
        Value::Number(n) => hasher.update(n.to_string().as_bytes()),
        Value::String(s) => {
            hasher.update(b"s");
            hasher.update(s.as_bytes());
        }
        Value::Array(arr) => {
            hasher.update(b"[");
            for item in arr {
                hash_value(item, hasher);
                hasher.update(b",");
            }
            hasher.update(b"]");
        }
        Value::Object(map) => {
            hasher.update(b"{");
            let mut keys: Vec<_> = map.keys().cloned().collect();
            keys.sort();
            for k in keys {
                hasher.update(k.as_bytes());
                hasher.update(b":");
                hash_value(&map[&k], hasher);
                hasher.update(b",");
            }
            hasher.update(b"}");
        }
    }
}

fn mask_definition_json(definition: &Value, secret_keys: &[String]) -> String {
    let mut masked = definition.clone();
    for key in secret_keys {
        if get_path_string(&masked, key).is_some() {
            set_path_string(&mut masked, key, MASK);
        }
    }
    masked = mask_secret_looking(&masked);
    serde_json::to_string_pretty(&masked).unwrap_or_else(|_| "{}".to_string())
}

fn mask_secret_looking(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                if let Value::String(s) = v {
                    if key_looks_secret(k) && !s.is_empty() {
                        out.insert(k.clone(), Value::String(MASK.to_string()));
                        continue;
                    }
                }
                out.insert(k.clone(), mask_secret_looking(v));
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(mask_secret_looking).collect()),
        other => other.clone(),
    }
}

fn pick_summary(sources: Vec<&str>) -> String {
    const ORDER: &[&str] = &["modified", "notInstalled", "localOnly", "consistent"];
    for key in ORDER {
        if sources.iter().any(|s| s == key) {
            return (*key).to_string();
        }
    }
    sources
        .first()
        .map(|s| (*s).to_string())
        .unwrap_or_else(|| "consistent".to_string())
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open::OpenPaths;
    use crate::webdav::MemoryCredentials;
    use tempfile::tempdir;

    fn setup() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths, PathBuf, PathBuf) {
        let config = tempdir().unwrap();
        let program = tempdir().unwrap();
        let home = tempdir().unwrap();
        let appdata = tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        let opened = crate::open::open_app(&paths).unwrap();
        let _ = opened;
        (config, program, paths, home.path().to_path_buf(), appdata.path().to_path_buf())
    }

    fn write_mcp_json(path: &Path, servers: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(
            path,
            format!("{{\n  \"mcpServers\": {servers}\n}}\n"),
        )
        .unwrap();
    }

    #[test]
    fn import_install_roundtrip_strips_and_restores_secrets() {
        let (_c, _p, paths, home, appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "ghp_secret_value", "DEBUG": "1" }
    }
  }"#,
        );

        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                config_path: cursor_cfg.to_string_lossy().into_owned(),
                format: "json".into(),
                writable: true,
            },
        )
        .unwrap();

        let mut creds = MemoryCredentials::new();
        import_mcp(
            &paths,
            &mut creds,
            "cursor",
            "github",
            &["cursor".into()],
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        let body = load_library_body(&library, "github").unwrap().unwrap();
        assert_eq!(
            body.definition["env"]["GITHUB_TOKEN"],
            Value::String("".into())
        );
        assert_eq!(body.definition["env"]["DEBUG"], Value::String("1".into()));
        assert!(body.secret_keys.iter().any(|k| k == "env.GITHUB_TOKEN"));
        let lib_text = fs::read_to_string(library_server_path(&library, "github")).unwrap();
        assert!(!lib_text.contains("ghp_secret_value"));

        // Delete from client then reinstall — secret comes back from store.
        delete_mcp_from_client(&paths, "cursor", &["github".into()], false).unwrap();
        let after_delete = read_client_servers(&cursor_cfg.to_string_lossy(), "json").unwrap();
        assert!(!after_delete.contains_key("github"));

        install_mcp(&paths, &creds, "cursor", "github").unwrap();
        let restored = read_client_servers(&cursor_cfg.to_string_lossy(), "json").unwrap();
        assert_eq!(
            restored["github"]["env"]["GITHUB_TOKEN"],
            Value::String("ghp_secret_value".into())
        );

        let page = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let cursor = page.clients.iter().find(|c| c.id == "cursor").unwrap();
        let consistent = cursor
            .groups
            .iter()
            .find(|g| g.source == "consistent")
            .unwrap();
        assert!(consistent.servers.iter().any(|s| s.name == "github"));
        assert!(consistent.servers[0]
            .masked_definition
            .contains(MASK));
    }

    #[test]
    fn scan_detects_not_installed_and_modified() {
        let (_c, _p, paths, home, appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(&cursor_cfg, "{}");

        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                config_path: cursor_cfg.to_string_lossy().into_owned(),
                format: "json".into(),
                writable: true,
            },
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        write_library_body(
            &library,
            "demo",
            &McpServerBody {
                definition: json!({"command": "echo", "args": ["hi"]}),
                secret_keys: vec![],
                expected_agents: vec!["cursor".into()],
                expected_machines: vec![],
            },
        )
        .unwrap();

        let page = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let cursor = &page.clients[0];
        let missing = cursor
            .groups
            .iter()
            .find(|g| g.source == "notInstalled")
            .unwrap();
        assert_eq!(missing.servers[0].name, "demo");

        install_mcp(&paths, &MemoryCredentials::new(), "cursor", "demo").unwrap();
        // Mutate client
        write_mcp_json(
            &cursor_cfg,
            r#"{ "demo": { "command": "echo", "args": ["bye"] } }"#,
        );
        let page2 = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let modified = page2.clients[0]
            .groups
            .iter()
            .find(|g| g.source == "modified")
            .unwrap();
        assert_eq!(modified.servers[0].name, "demo");
    }

    #[test]
    fn migrate_between_clients() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        let claude_cfg = home.join(".claude.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "svc": { "command": "npx", "args": ["x"], "env": { "API_TOKEN": "tok" } } }"#,
        );
        write_mcp_json(&claude_cfg, "{}");

        for (id, name, path) in [
            ("cursor", "Cursor", &cursor_cfg),
            ("claude", "Claude Code", &claude_cfg),
        ] {
            register_mcp_client(
                &paths,
                McpClientRegistration {
                    id: id.into(),
                    display_name: name.into(),
                    config_path: path.to_string_lossy().into_owned(),
                    format: "json".into(),
                    writable: true,
                },
            )
            .unwrap();
        }

        let mut creds = MemoryCredentials::new();
        let result = migrate_mcp(
            &paths,
            &mut creds,
            "cursor",
            &["svc".into()],
            "claude",
        )
        .unwrap();
        assert_eq!(result.copied, vec!["svc"]);
        assert!(result.needs_confirm.is_empty());
        assert!(!read_client_servers(&cursor_cfg.to_string_lossy(), "json")
            .unwrap()
            .contains_key("svc"));
        assert_eq!(
            read_client_servers(&claude_cfg.to_string_lossy(), "json").unwrap()["svc"]["env"]
                ["API_TOKEN"],
            Value::String("tok".into())
        );
    }

    #[test]
    fn codex_toml_import_install_preserves_other_keys() {
        let (_c, _p, paths, home, appdata) = setup();
        let codex_cfg = home.join(".codex").join("config.toml");
        fs::create_dir_all(codex_cfg.parent().unwrap()).unwrap();
        fs::write(
            &codex_cfg,
            r#"
model = "gpt-5"

[mcp_servers.docs]
command = "npx"
args = ["-y", "docs-mcp"]
env = { API_TOKEN = "secret-tok", DEBUG = "1" }
"#,
        )
        .unwrap();

        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                config_path: codex_cfg.to_string_lossy().into_owned(),
                format: "toml".into(),
                writable: true,
            },
        )
        .unwrap();

        let mut creds = MemoryCredentials::new();
        import_mcp(
            &paths,
            &mut creds,
            "codex",
            "docs",
            &["codex".into()],
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        let body = load_library_body(&library, "docs").unwrap().unwrap();
        assert_eq!(body.definition["env"]["API_TOKEN"], Value::String("".into()));
        assert!(!fs::read_to_string(library_server_path(&library, "docs"))
            .unwrap()
            .contains("secret-tok"));

        delete_mcp_from_client(&paths, "codex", &["docs".into()], false).unwrap();
        let after_delete = read_client_servers(&codex_cfg.to_string_lossy(), "toml").unwrap();
        assert!(!after_delete.contains_key("docs"));
        let text_after_delete = fs::read_to_string(&codex_cfg).unwrap();
        assert!(text_after_delete.contains("model"));
        assert!(!text_after_delete.contains("[mcp_servers.docs]"));

        install_mcp(&paths, &creds, "codex", "docs").unwrap();
        let restored = read_client_servers(&codex_cfg.to_string_lossy(), "toml").unwrap();
        assert_eq!(
            restored["docs"]["env"]["API_TOKEN"],
            Value::String("secret-tok".into())
        );
        let text = fs::read_to_string(&codex_cfg).unwrap();
        assert!(text.contains("model"));
        assert!(text.contains("mcp_servers"));

        let page = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let offer = page
            .preset_offers
            .iter()
            .find(|o| o.id == "codex")
            .unwrap();
        assert_eq!(offer.format, "toml");
        let codex = page.clients.iter().find(|c| c.id == "codex").unwrap();
        assert!(codex
            .groups
            .iter()
            .any(|g| g.source == "consistent"
                && g.servers.iter().any(|s| s.name == "docs")));
    }

    #[test]
    fn mcp_preset_offers_include_priority_clients() {
        let home = tempdir().unwrap();
        let appdata = tempdir().unwrap();
        let offers = mcp_preset_offers(home.path(), appdata.path());
        let ids: HashSet<_> = offers.iter().map(|o| o.id.as_str()).collect();
        assert!(ids.contains("cursor"));
        assert!(ids.contains("claude"));
        assert!(ids.contains("qoder"));
        assert!(ids.contains("codex"));
        let codex = offers.iter().find(|o| o.id == "codex").unwrap();
        assert_eq!(codex.format, "toml");
    }

    #[test]
    fn qoder_skill_preset_exists() {
        let home = tempdir().unwrap();
        fs::create_dir_all(home.path().join(".qoder/skills/demo")).unwrap();
        fs::write(
            home.path().join(".qoder/skills/demo/SKILL.md"),
            "# demo\n",
        )
        .unwrap();
        let offers = crate::agent::preset_offers(home.path());
        assert!(offers.iter().any(|o| o.id == "qoder"));
    }
}
