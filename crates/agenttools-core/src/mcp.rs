//! Library MCP bodies and per-client config slots (Grok Build / Claude / Qoder / Codex).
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
        display_name: "Grok Build",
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
    /// Library lists secret keys, and this machine's credential store is missing one.
    pub secrets_missing: bool,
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
    /// Library lists secret keys, and this machine's credential store is missing one.
    pub secrets_missing: bool,
    /// Local profile says this local-only server should not be offered for import.
    #[serde(default)]
    pub ignored: bool,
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
    let id_raw = registration.id.trim();
    let display_name = registration.display_name.trim();
    let config_path_raw = registration.config_path.trim();
    let format = registration.format.trim();
    if id_raw.is_empty() {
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
    // New `custom-*` registrations get a backend-generated id (nanos + pid).
    // Presets, updates, and existing `custom-*` ids keep the caller value.
    let id = if id_raw.starts_with("custom-")
        && !profile.mcp_clients.iter().any(|c| c.id == id_raw)
    {
        format!("custom-{}-{}", unique_stamp(), std::process::id())
    } else {
        id_raw.to_string()
    };

    if let Some(existing) = profile.mcp_clients.iter_mut().find(|c| c.id == id) {
        existing.display_name = display_name.to_string();
        existing.config_path = absolute_str;
        existing.format = format.to_string();
        existing.writable = registration.writable;
    } else {
        profile.mcp_clients.push(RegisteredMcpClient {
            id,
            display_name: display_name.to_string(),
            config_path: absolute_str,
            format: format.to_string(),
            writable: registration.writable,
        });
    }
    save_profile(&paths.config_dir, &profile)
}

/// Remove one MCP client from the machine profile only (config / library untouched).
pub fn unregister_mcp_client(paths: &OpenPaths, client_id: &str) -> Result<(), OpenError> {
    let client_id = client_id.trim();
    if client_id.is_empty() {
        return Err(OpenError::Mcp("MCP 客户端 id 不能为空".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    let before = profile.mcp_clients.len();
    profile.mcp_clients.retain(|c| c.id != client_id);
    if profile.mcp_clients.len() == before {
        return Err(OpenError::Mcp(format!("未登记 MCP 客户端「{client_id}」")));
    }
    save_profile(&paths.config_dir, &profile)
}

/// shortcut: a credential-store error is not treated as missing, so a locked store stays quiet.
fn secrets_missing(
    credentials: Option<&dyn CredentialStore>,
    server_name: &str,
    secret_keys: &[String],
) -> bool {
    let Some(store) = credentials else {
        return false;
    };
    secret_keys.iter().any(|key| {
        match store.get_password(&mcp_secret_account_key(server_name, key)) {
            Ok(Some(value)) => value.is_empty(),
            Ok(None) => true,
            Err(_) => false,
        }
    })
}

/// Read-only scan of library MCP bodies vs registered client configs.
pub fn scan_mcp(
    paths: &OpenPaths,
    home: &Path,
    appdata: &Path,
    name_query: &str,
) -> Result<McpPage, OpenError> {
    scan_mcp_with_credentials(paths, home, appdata, name_query, None)
}

/// Same as [`scan_mcp`], and sets `secrets_missing` when a store is provided.
pub fn scan_mcp_with_credentials(
    paths: &OpenPaths,
    home: &Path,
    appdata: &Path,
    name_query: &str,
    credentials: Option<&dyn CredentialStore>,
) -> Result<McpPage, OpenError> {
    crate::agent::reconcile_machine_profile(paths, home)?;
    let profile = load_profile(&paths.config_dir)?;
    let query = name_query.trim().to_ascii_lowercase();
    let library = Path::new(&profile.library_path);
    let library_bodies = load_all_library_bodies(library)?;

    // Parse each client config once; reuse the maps for library rows below.
    let mut clients = Vec::new();
    let mut client_server_maps: BTreeMap<String, BTreeMap<String, Value>> = BTreeMap::new();
    for client in &profile.mcp_clients {
        let ignored_names: HashSet<String> = profile
            .ignored_mcp
            .iter()
            .filter(|row| row.client_id == client.id)
            .map(|row| row.name.clone())
            .collect();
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
            let secret_keys = library_bodies
                .get(name)
                .map(|b| b.secret_keys.as_slice())
                .unwrap_or(&[]);
            let masked = mask_definition_json(def, secret_keys);
            by_source.entry(source.to_string()).or_default().push(McpEntry {
                name: name.clone(),
                in_library,
                expected_agents,
                expected_machines,
                masked_definition: masked,
                secrets_missing: secrets_missing(credentials, name, secret_keys),
                ignored: source == "localOnly" && ignored_names.contains(name),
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
                    secrets_missing: secrets_missing(credentials, name, &body.secret_keys),
                    ignored: false,
                });
        }

        let mut groups = Vec::new();
        for source in ["modified", "notInstalled", "localOnly", "consistent"] {
            if let Some(mut servers) = by_source.remove(source) {
                servers.sort_by(|a, b| a.name.cmp(&b.name));
                groups.push(McpGroup {
                    source: source.to_string(),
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
        client_server_maps.insert(client.id.clone(), servers_map);
    }

    let mut library_servers = Vec::new();
    for (name, body) in &library_bodies {
        if !query.is_empty() && !name.to_ascii_lowercase().contains(&query) {
            continue;
        }
        let mut client_statuses = BTreeMap::new();
        for client in &profile.mcp_clients {
            let empty = BTreeMap::new();
            let servers_map = client_server_maps.get(&client.id).unwrap_or(&empty);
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
            secrets_missing: secrets_missing(credentials, name, &body.secret_keys),
        });
    }
    library_servers.sort_by(|a, b| a.name.cmp(&b.name));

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
    machines: &[String],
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
        expected_machines: machines
            .iter()
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .collect(),
    };
    write_library_body(&library, &server_name, &body)?;
    Ok(())
}

/// Import many servers from one client; stops at the first error.
pub fn import_mcp_many(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    client_id: &str,
    server_names: &[String],
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    if server_names.is_empty() {
        return Err(OpenError::Mcp("请至少选择一个 server".into()));
    }
    for name in server_names {
        import_mcp(paths, credentials, client_id, name, agent_ids, machines)?;
    }
    Ok(())
}

/// Remember or forget MCP servers that must not count as 未入库 on this machine.
pub fn set_mcp_ignored(
    paths: &OpenPaths,
    client_id: &str,
    server_names: &[String],
    ignored: bool,
) -> Result<(), OpenError> {
    let client_id = client_id.trim();
    if client_id.is_empty() {
        return Err(OpenError::Mcp("client id is required".into()));
    }
    if server_names.is_empty() {
        return Err(OpenError::Mcp("请至少选择一个 server".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    if !profile.mcp_clients.iter().any(|client| client.id == client_id) {
        return Err(OpenError::Mcp(format!("未登记客户端「{client_id}」")));
    }
    for name in server_names {
        let name = validate_server_name(name)?;
        profile
            .ignored_mcp
            .retain(|row| !(row.client_id == client_id && row.name == name));
        if ignored {
            profile.ignored_mcp.push(crate::profile::IgnoredMcp {
                client_id: client_id.to_string(),
                name,
            });
        }
    }
    profile
        .ignored_mcp
        .sort_by(|a, b| (&a.client_id, &a.name).cmp(&(&b.client_id, &b.name)));
    save_profile(&paths.config_dir, &profile)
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

/// Secret key paths listed on the library body. Never returns stored values.
pub fn list_mcp_secret_keys(paths: &OpenPaths, server_name: &str) -> Result<Vec<String>, OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let body = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    Ok(body.secret_keys)
}

/// Write secrets into the OS credential store. Library JSON is not modified.
pub fn set_mcp_secrets(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    server_name: &str,
    secrets: &BTreeMap<String, String>,
) -> Result<(), OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let body = load_library_body(&library, &server_name)?
        .ok_or_else(|| OpenError::Mcp(format!("库里没有 MCP「{server_name}」")))?;
    let before = fs::read_to_string(library_server_path(&library, &server_name))?;
    for (key, value) in secrets {
        if !body.secret_keys.iter().any(|listed| listed == key) {
            return Err(OpenError::Mcp(format!(
                "MCP「{server_name}」没有密钥项「{key}」"
            )));
        }
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        credentials
            .set_password(&mcp_secret_account_key(&server_name, key), value)
            .map_err(OpenError::Mcp)?;
    }
    let after = fs::read_to_string(library_server_path(&library, &server_name))?;
    if before != after {
        return Err(OpenError::Mcp("写入密钥时库文件被改动，已中止".into()));
    }
    Ok(())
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

/// Install one library server into many clients; stops at the first error.
pub fn install_mcp_many(
    paths: &OpenPaths,
    credentials: &dyn CredentialStore,
    server_name: &str,
    client_ids: &[String],
) -> Result<(), OpenError> {
    if client_ids.is_empty() {
        return Err(OpenError::Mcp("请至少选择一个客户端".into()));
    }
    for client_id in client_ids {
        install_mcp(paths, credentials, client_id, server_name)?;
    }
    Ok(())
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
    let mut target_servers = read_client_servers(&target.config_path, &target.format)?;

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

        // Keep secrets in the target client config. Only seed the library keyring when
        // the account is absent — never clobber an existing library credential.
        let (_, _secret_keys, secrets) = extract_secrets(&def);
        for (key, value) in &secrets {
            let account = mcp_secret_account_key(&name, key);
            if credentials
                .get_password(&account)
                .map_err(OpenError::Mcp)?
                .is_none()
            {
                credentials
                    .set_password(&account, value)
                    .map_err(OpenError::Mcp)?;
            }
        }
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

/// Facts before deleting MCP bodies from the library. Does not write.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteLibraryMcpPreview {
    /// Still present on at least one registered client (will become 只在本机).
    pub still_on_clients: Vec<String>,
    pub warnings: Vec<String>,
}

/// Preview warnings for deleting MCP bodies from the library. Does not write.
pub fn preview_delete_mcp_from_library(
    paths: &OpenPaths,
    server_names: &[String],
) -> Result<DeleteLibraryMcpPreview, OpenError> {
    let (profile, _library, names) = prepare_library_mcp_delete(paths, server_names)?;
    let mut still_on_clients = Vec::new();
    let mut warnings = Vec::new();

    for name in &names {
        if mcp_on_any_registered_client(&profile, name) {
            still_on_clients.push(name.clone());
            warnings.push(format!(
                "「{name}」仍在部分客户端配置里；删库后那些条目会变成「只在本机」。"
            ));
        }
    }

    Ok(DeleteLibraryMcpPreview {
        still_on_clients,
        warnings,
    })
}

/// Delete MCP bodies from the library. Does not touch client configs.
pub fn delete_mcp_from_library(
    paths: &OpenPaths,
    server_names: &[String],
) -> Result<(), OpenError> {
    delete_mcp_from_library_inner(paths, None, server_names)
}

/// Same as [`delete_mcp_from_library`], and also removes each `secret_keys` entry
/// from the credential store.
pub fn delete_mcp_from_library_with_credentials(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    server_names: &[String],
) -> Result<(), OpenError> {
    delete_mcp_from_library_inner(paths, Some(credentials), server_names)
}

fn delete_mcp_from_library_inner(
    paths: &OpenPaths,
    credentials: Option<&mut dyn CredentialStore>,
    server_names: &[String],
) -> Result<(), OpenError> {
    let (_profile, library, names) = prepare_library_mcp_delete(paths, server_names)?;
    let mut secret_pairs: Vec<(String, Vec<String>)> = Vec::new();
    for name in &names {
        let body = load_library_body(&library, name)?.ok_or_else(|| {
            OpenError::Mcp(format!("库里没有 MCP「{name}」"))
        })?;
        secret_pairs.push((name.clone(), body.secret_keys));
        fs::remove_file(library_server_path(&library, name))?;
    }
    if let Some(creds) = credentials {
        for (name, keys) in &secret_pairs {
            for sk in keys {
                creds
                    .delete_password(&mcp_secret_account_key(name, sk))
                    .map_err(OpenError::Mcp)?;
            }
        }
    }
    Ok(())
}

fn prepare_library_mcp_delete(
    paths: &OpenPaths,
    server_names: &[String],
) -> Result<(crate::profile::MachineProfile, PathBuf, Vec<String>), OpenError> {
    if server_names.is_empty() {
        return Err(OpenError::Mcp("server 名不能为空".into()));
    }
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Mcp("库路径未设置".into()));
    }

    let mut names = Vec::new();
    for raw in server_names {
        let name = validate_server_name(raw)?;
        if !names.iter().any(|n: &String| n == &name) {
            names.push(name);
        }
    }
    for name in &names {
        if load_library_body(&library, name)?.is_none() {
            return Err(OpenError::Mcp(format!("库里没有 MCP「{name}」")));
        }
    }
    Ok((profile, library, names))
}

fn purge_library_mcp(
    library: &Path,
    credentials: Option<&mut dyn CredentialStore>,
    name: &str,
) -> Result<(), OpenError> {
    let path = library_server_path(library, name);
    let secret_keys = if path.is_file() {
        load_library_body(library, name)?
            .map(|b| b.secret_keys)
            .unwrap_or_default()
    } else {
        return Err(OpenError::Mcp(format!("库里没有 MCP「{name}」")));
    };
    fs::remove_file(&path)?;
    if let Some(creds) = credentials {
        for sk in &secret_keys {
            creds
                .delete_password(&mcp_secret_account_key(name, sk))
                .map_err(OpenError::Mcp)?;
        }
    }
    Ok(())
}

fn mcp_on_any_registered_client(
    profile: &crate::profile::MachineProfile,
    server_name: &str,
) -> bool {
    profile.mcp_clients.iter().any(|c| {
        read_client_servers(&c.config_path, &c.format)
            .map(|m| m.contains_key(server_name))
            .unwrap_or(false)
    })
}

/// Delete servers from one registered writable client. Optionally delete library body (single).
pub fn delete_mcp_from_client(
    paths: &OpenPaths,
    client_id: &str,
    server_names: &[String],
    also_delete_library: bool,
) -> Result<(), OpenError> {
    delete_mcp_from_client_inner(paths, None, client_id, server_names, also_delete_library)
}

/// Same as [`delete_mcp_from_client`], and when `also_delete_library` is true also
/// removes each `secret_keys` entry from the credential store.
pub fn delete_mcp_from_client_with_credentials(
    paths: &OpenPaths,
    credentials: &mut dyn CredentialStore,
    client_id: &str,
    server_names: &[String],
    also_delete_library: bool,
) -> Result<(), OpenError> {
    delete_mcp_from_client_inner(
        paths,
        Some(credentials),
        client_id,
        server_names,
        also_delete_library,
    )
}

fn delete_mcp_from_client_inner(
    paths: &OpenPaths,
    credentials: Option<&mut dyn CredentialStore>,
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
        purge_library_mcp(&library, credentials, &names[0])?;
    }

    let mut servers = read_client_servers(&client.config_path, &client.format)?;
    for name in &names {
        servers.remove(name);
    }
    write_client_servers_map(&client.config_path, &client.format, &servers)
}

/// Masked library vs client definition texts for the detail pane.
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

/// Masked source vs target client definition texts for copy/migrate overwrite.
pub fn read_mcp_copy_diff(
    paths: &OpenPaths,
    source_client_id: &str,
    target_client_id: &str,
    server_name: &str,
) -> Result<McpDiffSides, OpenError> {
    let server_name = validate_server_name(server_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let source = find_client(&profile, source_client_id)?;
    let target = find_client(&profile, target_client_id)?;
    let source_servers = read_client_servers(&source.config_path, &source.format)?;
    let target_servers = read_client_servers(&target.config_path, &target.format)?;
    let source_def = source_servers
        .get(&server_name)
        .cloned()
        .unwrap_or(Value::Null);
    let target_def = target_servers
        .get(&server_name)
        .cloned()
        .unwrap_or(Value::Null);
    let library = PathBuf::from(&profile.library_path);
    let secret_keys = load_library_body(&library, &server_name)?
        .map(|body| body.secret_keys)
        .unwrap_or_default();

    Ok(McpDiffSides {
        library_text: mask_definition_json(&source_def, &secret_keys),
        client_text: mask_definition_json(&target_def, &secret_keys),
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
    let mut map = read_client_servers(config_path, format)?;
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
        serde_json::from_str::<Value>(&text).map_err(|e| {
            OpenError::Mcp(format!("MCP 配置不是合法 JSON，拒绝写入：{e}"))
        })?
    } else {
        json!({})
    };
    if !root.is_object() {
        return Err(OpenError::Mcp(
            "MCP 配置根节点不是 JSON 对象，拒绝写入".into(),
        ));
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
        toml::from_str::<toml::Value>(&text).map_err(|e| {
            OpenError::Mcp(format!("MCP 配置不是合法 TOML，拒绝写入：{e}"))
        })?
    } else {
        toml::Value::Table(toml::map::Map::new())
    };
    if !root.is_table() {
        return Err(OpenError::Mcp(
            "MCP 配置根节点不是 TOML table，拒绝写入".into(),
        ));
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
    ];
    if NEEDLES.iter().any(|n| lower == *n || lower.contains(n)) {
        return true;
    }
    // Bare "auth" only as the whole key or a `_` / `-` delimited segment — never as a
    // substring of "author" / "authority".
    key_segments(&lower).into_iter().any(|seg| seg == "auth")
}

fn key_segments(lower_key: &str) -> Vec<&str> {
    lower_key
        .split(|c| c == '_' || c == '-' || c == '.')
        .filter(|s| !s.is_empty())
        .collect()
}

fn url_has_userinfo(s: &str) -> bool {
    let Some(scheme_end) = s.find("://") else {
        return false;
    };
    let rest = &s[scheme_end + 3..];
    let Some(at) = rest.find('@') else {
        return false;
    };
    rest[..at].contains(':')
}

fn is_secret_cli_flag(flag: &str) -> bool {
    let lower = flag.to_ascii_lowercase();
    const FLAGS: &[&str] = &[
        "--token",
        "--secret",
        "--password",
        "--passwd",
        "--api-key",
        "--apikey",
        "--api_key",
        "--access-key",
        "--access_key",
        "--private-key",
        "--private_key",
        "--credential",
        "--authorization",
    ];
    FLAGS.iter().any(|f| lower == *f)
}

fn header_looks_like_auth(header: &str) -> bool {
    let lower = header.trim().to_ascii_lowercase();
    lower.starts_with("authorization:") || lower.starts_with("authorization=")
}

/// Pull secret-looking string fields out of a definition. Returns cleaned def, keys, values.
fn extract_secrets(definition: &Value) -> (Value, Vec<String>, BTreeMap<String, String>) {
    let mut secrets = BTreeMap::new();
    let mut keys = Vec::new();
    let clean = walk_extract(definition, "", &mut keys, &mut secrets);
    (clean, keys, secrets)
}

fn record_secret(
    path: String,
    value: &str,
    keys: &mut Vec<String>,
    secrets: &mut BTreeMap<String, String>,
) {
    if value.is_empty() {
        return;
    }
    if !secrets.contains_key(&path) {
        keys.push(path.clone());
    }
    secrets.insert(path, value.to_string());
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
                if (k == "args" || k == "arguments") && v.is_array() {
                    out.insert(
                        k.clone(),
                        walk_extract_args(v.as_array().unwrap(), &child_path, keys, secrets),
                    );
                    continue;
                }
                if let Value::String(s) = v {
                    if key_looks_secret(k) && !s.is_empty() {
                        record_secret(child_path.clone(), s, keys, secrets);
                        out.insert(k.clone(), Value::String(SECRET_PLACEHOLDER.to_string()));
                        continue;
                    }
                    if url_has_userinfo(s) {
                        record_secret(child_path.clone(), s, keys, secrets);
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
                .map(|(i, v)| {
                    let child = format!("{path}[{i}]");
                    if let Value::String(s) = v {
                        if url_has_userinfo(s) {
                            record_secret(child.clone(), s, keys, secrets);
                            return Value::String(SECRET_PLACEHOLDER.to_string());
                        }
                    }
                    walk_extract(v, &child, keys, secrets)
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

fn walk_extract_args(
    arr: &[Value],
    path: &str,
    keys: &mut Vec<String>,
    secrets: &mut BTreeMap<String, String>,
) -> Value {
    let mut out: Vec<Value> = arr
        .iter()
        .enumerate()
        .map(|(i, v)| match v {
            Value::Object(_) | Value::Array(_) => {
                walk_extract(v, &format!("{path}[{i}]"), keys, secrets)
            }
            other => other.clone(),
        })
        .collect();

    let mut redact: HashSet<usize> = HashSet::new();
    for i in 0..arr.len() {
        let Some(s) = arr[i].as_str() else {
            continue;
        };
        if let Some((flag, val)) = s.split_once('=') {
            if is_secret_cli_flag(flag) && !val.is_empty() {
                redact.insert(i);
                continue;
            }
            if (flag.eq_ignore_ascii_case("--header") || flag.eq_ignore_ascii_case("-H"))
                && header_looks_like_auth(val)
            {
                redact.insert(i);
                continue;
            }
        }
        if is_secret_cli_flag(s) {
            if i + 1 < arr.len() && arr[i + 1].as_str().is_some() {
                redact.insert(i + 1);
            }
            continue;
        }
        if s == "-H" || s.eq_ignore_ascii_case("--header") {
            if let Some(next) = arr.get(i + 1).and_then(|v| v.as_str()) {
                if header_looks_like_auth(next) {
                    redact.insert(i + 1);
                }
            }
            continue;
        }
        if url_has_userinfo(s) {
            redact.insert(i);
        }
    }

    for i in redact {
        if let Some(s) = arr.get(i).and_then(|v| v.as_str()) {
            let child = format!("{path}[{i}]");
            record_secret(child, s, keys, secrets);
            out[i] = Value::String(SECRET_PLACEHOLDER.to_string());
        }
    }
    Value::Array(out)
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
        let password = credentials.get_password(&account).map_err(OpenError::Mcp)?;
        match password {
            Some(password) if !password.is_empty() => {
                set_path_string(&mut merged, key, &password);
            }
            _ => {
                return Err(OpenError::Mcp(format!(
                    "MCP「{server_name}」缺少凭据：{key}"
                )));
            }
        }
    }
    Ok(merged)
}

#[derive(Debug)]
enum PathSeg {
    Key(String),
    Index(usize),
}

fn parse_path_segs(path: &str) -> Vec<PathSeg> {
    let mut segs = Vec::new();
    for part in path.split('.') {
        let mut rest = part;
        while !rest.is_empty() {
            if rest.starts_with('[') {
                let end = match rest.find(']') {
                    Some(i) => i,
                    None => break,
                };
                if let Ok(idx) = rest[1..end].parse::<usize>() {
                    segs.push(PathSeg::Index(idx));
                }
                rest = &rest[end + 1..];
            } else if let Some(bracket) = rest.find('[') {
                segs.push(PathSeg::Key(rest[..bracket].to_string()));
                rest = &rest[bracket..];
            } else {
                segs.push(PathSeg::Key(rest.to_string()));
                rest = "";
            }
        }
    }
    segs
}

fn set_path_string(value: &mut Value, path: &str, new_val: &str) {
    let segs = parse_path_segs(path);
    if segs.is_empty() {
        return;
    }
    let mut cur = value;
    for i in 0..segs.len() {
        let is_last = i + 1 == segs.len();
        match &segs[i] {
            PathSeg::Key(key) => {
                if is_last {
                    if let Value::Object(map) = cur {
                        map.insert(key.clone(), Value::String(new_val.to_string()));
                    }
                    return;
                }
                let next_is_index = matches!(segs.get(i + 1), Some(PathSeg::Index(_)));
                match cur {
                    Value::Object(map) => {
                        cur = map.entry(key.clone()).or_insert_with(|| {
                            if next_is_index {
                                Value::Array(Vec::new())
                            } else {
                                Value::Object(Map::new())
                            }
                        });
                    }
                    _ => return,
                }
            }
            PathSeg::Index(idx) => {
                if is_last {
                    if let Value::Array(arr) = cur {
                        while arr.len() <= *idx {
                            arr.push(Value::Null);
                        }
                        arr[*idx] = Value::String(new_val.to_string());
                    }
                    return;
                }
                let next_is_index = matches!(segs.get(i + 1), Some(PathSeg::Index(_)));
                match cur {
                    Value::Array(arr) => {
                        while arr.len() <= *idx {
                            arr.push(if next_is_index {
                                Value::Array(Vec::new())
                            } else {
                                Value::Object(Map::new())
                            });
                        }
                        if next_is_index {
                            if !arr[*idx].is_array() {
                                arr[*idx] = Value::Array(Vec::new());
                            }
                        } else if !arr[*idx].is_object() {
                            arr[*idx] = Value::Object(Map::new());
                        }
                        cur = &mut arr[*idx];
                    }
                    _ => return,
                }
            }
        }
    }
}

fn get_path_string(value: &Value, path: &str) -> Option<String> {
    let mut cur = value;
    for seg in parse_path_segs(path) {
        match seg {
            PathSeg::Key(key) => {
                cur = cur.get(&key)?;
            }
            PathSeg::Index(idx) => {
                cur = cur.get(idx)?;
            }
        }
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
        .unwrap_or_else(|| "libraryOnly".to_string())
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
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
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
            &[],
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
            &[],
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
        let cursor = offers.iter().find(|o| o.id == "cursor").unwrap();
        assert_eq!(cursor.display_name, "Grok Build");
        assert!(cursor
            .config_path
            .replace('\\', "/")
            .ends_with("/.cursor/mcp.json"));
        let codex = offers.iter().find(|o| o.id == "codex").unwrap();
        assert_eq!(codex.format, "toml");
        assert!(codex
            .config_path
            .replace('\\', "/")
            .ends_with("/.codex/config.toml"));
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

    #[test]
    fn missing_keyring_secret_fails_install_without_write() {
        let (_c, _p, paths, home, _appdata) = setup();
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
            "svc",
            &McpServerBody {
                definition: json!({
                    "command": "npx",
                    "env": { "API_TOKEN": "" }
                }),
                secret_keys: vec!["env.API_TOKEN".into()],
                expected_agents: vec!["cursor".into()],
                expected_machines: vec![],
            },
        )
        .unwrap();

        let before = fs::read_to_string(&cursor_cfg).unwrap();
        let err = install_mcp(&paths, &MemoryCredentials::new(), "cursor", "svc").unwrap_err();
        assert!(err.to_string().contains("svc"));
        assert!(err.to_string().contains("env.API_TOKEN"));
        assert_eq!(fs::read_to_string(&cursor_cfg).unwrap(), before);
        assert!(!read_client_servers(&cursor_cfg.to_string_lossy(), "json")
            .unwrap()
            .contains_key("svc"));

        // Empty stored password is also a failure.
        let mut creds = MemoryCredentials::new();
        creds
            .set_password(&mcp_secret_account_key("svc", "env.API_TOKEN"), "")
            .unwrap();
        let err2 = install_mcp(&paths, &creds, "cursor", "svc").unwrap_err();
        assert!(err2.to_string().contains("env.API_TOKEN"));
        assert_eq!(fs::read_to_string(&cursor_cfg).unwrap(), before);
    }

    #[test]
    fn parse_failure_does_not_rewrite_client_config() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        fs::create_dir_all(cursor_cfg.parent().unwrap()).unwrap();
        let broken = "{\n  \"keepMe\": true,\n  \"mcpServers\": {\n";
        fs::write(&cursor_cfg, broken).unwrap();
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
                definition: json!({"command": "echo"}),
                secret_keys: vec![],
                expected_agents: vec![],
                expected_machines: vec![],
            },
        )
        .unwrap();

        assert!(install_mcp(&paths, &MemoryCredentials::new(), "cursor", "demo").is_err());
        assert_eq!(fs::read_to_string(&cursor_cfg).unwrap(), broken);

        assert!(
            delete_mcp_from_client(&paths, "cursor", &["demo".into()], false).is_err()
        );
        assert_eq!(fs::read_to_string(&cursor_cfg).unwrap(), broken);
    }

    #[test]
    fn key_looks_secret_skips_author_and_authority() {
        assert!(!key_looks_secret("author"));
        assert!(!key_looks_secret("authority"));
        assert!(!key_looks_secret("Author"));
        assert!(key_looks_secret("authorization"));
        assert!(key_looks_secret("Authorization"));
        assert!(key_looks_secret("GITHUB_TOKEN"));
        assert!(key_looks_secret("api-key"));
        assert!(key_looks_secret("my_auth_token"));
        assert!(key_looks_secret("x-auth"));
    }

    #[test]
    fn path_string_supports_array_index() {
        let mut value = json!({
            "headers": [
                { "Authorization": "" },
                { "Accept": "application/json" }
            ],
            "args": ["--token", ""]
        });
        set_path_string(&mut value, "headers[0].Authorization", "Bearer secret");
        set_path_string(&mut value, "args[1]", "tok-value");
        assert_eq!(
            get_path_string(&value, "headers[0].Authorization").as_deref(),
            Some("Bearer secret")
        );
        assert_eq!(
            get_path_string(&value, "args[1]").as_deref(),
            Some("tok-value")
        );
        assert_eq!(value["headers"][0]["Authorization"], "Bearer secret");
        assert_eq!(value["args"][1], "tok-value");
    }

    #[test]
    fn extract_secrets_redacts_args_flags_and_url_userinfo() {
        let def = json!({
            "command": "npx",
            "args": [
                "--token",
                "secret-tok",
                "-H",
                "Authorization: Bearer abc",
                "--api-key=xyz",
                "https://user:pass@host/path"
            ],
            "url": "https://alice:s3cret@example.com/mcp",
            "author": "keep-me",
            "env": { "DEBUG": "1" }
        });
        let (clean, keys, secrets) = extract_secrets(&def);
        assert_eq!(clean["author"], "keep-me");
        assert!(keys.iter().any(|k| k == "args[1]"));
        assert!(keys.iter().any(|k| k == "args[3]"));
        assert!(keys.iter().any(|k| k == "args[4]"));
        assert!(keys.iter().any(|k| k == "args[5]"));
        assert!(keys.iter().any(|k| k == "url"));
        assert!(!keys.iter().any(|k| k == "author"));
        assert_eq!(secrets["args[1]"], "secret-tok");
        assert_eq!(clean["args"][1], "");
        assert_eq!(clean["url"], "");
        assert_eq!(secrets["url"], "https://alice:s3cret@example.com/mcp");
    }

    #[test]
    fn copy_does_not_clobber_library_credential() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        let claude_cfg = home.join(".claude.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "svc": { "command": "npx", "env": { "API_TOKEN": "from-client" } } }"#,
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
        creds
            .set_password(
                &mcp_secret_account_key("svc", "env.API_TOKEN"),
                "from-library",
            )
            .unwrap();

        copy_mcp(
            &paths,
            &mut creds,
            "cursor",
            &["svc".into()],
            "claude",
        )
        .unwrap();

        assert_eq!(
            creds
                .get_password(&mcp_secret_account_key("svc", "env.API_TOKEN"))
                .unwrap()
                .as_deref(),
            Some("from-library")
        );
        assert_eq!(
            read_client_servers(&claude_cfg.to_string_lossy(), "json").unwrap()["svc"]["env"]
                ["API_TOKEN"],
            Value::String("from-client".into())
        );
    }

    #[test]
    fn delete_mcp_from_library_removes_body_and_keeps_client() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "svc": { "command": "npx", "env": { "API_TOKEN": "tok" } } }"#,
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
            "svc",
            &["cursor".into()],
            &[],
        )
        .unwrap();

        let preview = preview_delete_mcp_from_library(&paths, &["svc".into()]).unwrap();
        assert_eq!(preview.still_on_clients, vec!["svc".to_string()]);

        delete_mcp_from_library_with_credentials(&paths, &mut creds, &["svc".into()]).unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        assert!(load_library_body(&library, "svc").unwrap().is_none());
        assert!(creds
            .get_password(&mcp_secret_account_key("svc", "env.API_TOKEN"))
            .unwrap()
            .is_none());
        assert!(read_client_servers(&cursor_cfg.to_string_lossy(), "json")
            .unwrap()
            .contains_key("svc"));
    }

    #[test]
    fn delete_with_credentials_purges_library_secrets() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "svc": { "command": "npx", "env": { "API_TOKEN": "tok" } } }"#,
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
            "svc",
            &["cursor".into()],
            &[],
        )
        .unwrap();
        assert!(creds
            .get_password(&mcp_secret_account_key("svc", "env.API_TOKEN"))
            .unwrap()
            .is_some());

        delete_mcp_from_client_with_credentials(
            &paths,
            &mut creds,
            "cursor",
            &["svc".into()],
            true,
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        assert!(load_library_body(&library, "svc").unwrap().is_none());
        assert!(creds
            .get_password(&mcp_secret_account_key("svc", "env.API_TOKEN"))
            .unwrap()
            .is_none());
    }

    #[test]
    fn scan_library_rows_match_once_parsed_client_maps() {
        let (_c, _p, paths, home, appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "demo": { "command": "echo", "args": ["hi"] } }"#,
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
        write_library_body(
            &library,
            "missing",
            &McpServerBody {
                definition: json!({"command": "true"}),
                secret_keys: vec![],
                expected_agents: vec!["cursor".into()],
                expected_machines: vec![],
            },
        )
        .unwrap();

        let page = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let demo = page
            .library_servers
            .iter()
            .find(|r| r.name == "demo")
            .unwrap();
        assert_eq!(demo.client_statuses.get("cursor").map(String::as_str), Some("consistent"));
        let missing = page
            .library_servers
            .iter()
            .find(|r| r.name == "missing")
            .unwrap();
        assert_eq!(
            missing.client_statuses.get("cursor").map(String::as_str),
            Some("notInstalled")
        );
        let cursor = page.clients.iter().find(|c| c.id == "cursor").unwrap();
        assert!(cursor
            .groups
            .iter()
            .any(|g| g.source == "consistent"
                && g.servers.iter().any(|s| s.name == "demo")));
        assert!(cursor
            .groups
            .iter()
            .any(|g| g.source == "notInstalled"
                && g.servers.iter().any(|s| s.name == "missing")));
    }

    #[test]
    fn unregister_mcp_client_removes_profile_keeps_config() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(&cursor_cfg, r#"{ "svc": { "command": "npx" } }"#);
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

        unregister_mcp_client(&paths, "cursor").unwrap();
        let profile = load_profile(&paths.config_dir).unwrap();
        assert!(!profile.mcp_clients.iter().any(|c| c.id == "cursor"));
        assert!(cursor_cfg.is_file());
        assert!(read_client_servers(&cursor_cfg.to_string_lossy(), "json")
            .unwrap()
            .contains_key("svc"));

        let err = unregister_mcp_client(&paths, "cursor").unwrap_err();
        assert!(err.to_string().contains("未登记"));
    }

    #[test]
    fn register_custom_mcp_client_generates_id() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cfg = home.join("custom-mcp.json");
        write_mcp_json(&cfg, "{}");

        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "custom-caller-raw".into(),
                display_name: "Mine".into(),
                config_path: cfg.to_string_lossy().into_owned(),
                format: "json".into(),
                writable: true,
            },
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        assert!(!profile.mcp_clients.iter().any(|c| c.id == "custom-caller-raw"));
        let stored = profile
            .mcp_clients
            .iter()
            .find(|c| c.display_name == "Mine")
            .unwrap();
        assert!(stored.id.starts_with("custom-"));
        assert_ne!(stored.id, "custom-caller-raw");

        // Updating an existing custom id keeps the caller value.
        let existing_id = stored.id.clone();
        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: existing_id.clone(),
                display_name: "Mine 2".into(),
                config_path: cfg.to_string_lossy().into_owned(),
                format: "json".into(),
                writable: true,
            },
        )
        .unwrap();
        let profile2 = load_profile(&paths.config_dir).unwrap();
        assert!(profile2.mcp_clients.iter().any(|c| c.id == existing_id));
        assert_eq!(
            profile2
                .mcp_clients
                .iter()
                .find(|c| c.id == existing_id)
                .unwrap()
                .display_name,
            "Mine 2"
        );
    }

    #[test]
    fn import_mcp_many_imports_each_name() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{
    "one": { "command": "echo", "args": ["1"] },
    "two": { "command": "echo", "args": ["2"] }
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
        import_mcp_many(
            &paths,
            &mut creds,
            "cursor",
            &["one".into(), "two".into()],
            &["cursor".into()],
            &[],
        )
        .unwrap();

        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        assert!(load_library_body(&library, "one").unwrap().is_some());
        assert!(load_library_body(&library, "two").unwrap().is_some());

        let err = import_mcp_many(&paths, &mut creds, "cursor", &[], &[], &[]).unwrap_err();
        assert!(err.to_string().contains("请至少选择一个"));
    }

    #[test]
    fn scan_marks_missing_secret_on_this_machine() {
        let (_c, _p, paths, home, appdata) = setup();
        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        write_library_body(
            &library,
            "demo",
            &McpServerBody {
                definition: json!({"command": "echo", "env": {"API_KEY": ""}}),
                secret_keys: vec!["env.API_KEY".into()],
                expected_agents: vec![],
                expected_machines: vec![],
            },
        )
        .unwrap();

        let mut creds = MemoryCredentials::new();
        let missing =
            scan_mcp_with_credentials(&paths, &home, &appdata, "", Some(&creds)).unwrap();
        let row = missing
            .library_servers
            .iter()
            .find(|s| s.name == "demo")
            .unwrap();
        assert!(row.secrets_missing);

        creds
            .set_password(&mcp_secret_account_key("demo", "env.API_KEY"), "x")
            .unwrap();
        let present =
            scan_mcp_with_credentials(&paths, &home, &appdata, "", Some(&creds)).unwrap();
        let row = present
            .library_servers
            .iter()
            .find(|s| s.name == "demo")
            .unwrap();
        assert!(!row.secrets_missing);
    }

    #[test]
    fn set_mcp_secrets_writes_store_and_leaves_library_unchanged() {
        let (_c, _p, paths, home, appdata) = setup();
        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        write_library_body(
            &library,
            "demo",
            &McpServerBody {
                definition: json!({"command": "echo", "env": {"API_KEY": ""}}),
                secret_keys: vec!["env.API_KEY".into()],
                expected_agents: vec![],
                expected_machines: vec![],
            },
        )
        .unwrap();
        let before = fs::read_to_string(library.join("mcp").join("demo.json")).unwrap();
        let mut creds = MemoryCredentials::new();
        let mut secrets = BTreeMap::new();
        secrets.insert("env.API_KEY".into(), "filled-secret".into());
        set_mcp_secrets(&paths, &mut creds, "demo", &secrets).unwrap();
        let after = fs::read_to_string(library.join("mcp").join("demo.json")).unwrap();
        assert_eq!(before, after);
        assert!(!after.contains("filled-secret"));
        assert_eq!(
            creds
                .get_password(&mcp_secret_account_key("demo", "env.API_KEY"))
                .unwrap()
                .as_deref(),
            Some("filled-secret")
        );
        let keys = list_mcp_secret_keys(&paths, "demo").unwrap();
        assert_eq!(keys, vec!["env.API_KEY".to_string()]);
        let scanned =
            scan_mcp_with_credentials(&paths, &home, &appdata, "", Some(&creds)).unwrap();
        let row = scanned
            .library_servers
            .iter()
            .find(|s| s.name == "demo")
            .unwrap();
        assert!(!row.secrets_missing);
    }

    #[test]
    fn import_current_machine_and_ignore_local_server() {
        let (_c, _p, paths, home, appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{
    "shared": { "command": "echo", "args": ["s"] },
    "local": { "command": "echo", "args": ["l"] }
  }"#,
        );
        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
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
            "shared",
            &["cursor".into()],
            &["box".into()],
        )
        .unwrap();
        let profile = load_profile(&paths.config_dir).unwrap();
        let library = PathBuf::from(&profile.library_path);
        let body = load_library_body(&library, "shared").unwrap().unwrap();
        assert_eq!(body.expected_machines, vec!["box".to_string()]);
        assert!(is_expected_on_machine(&body, "cursor", "box"));
        assert!(!is_expected_on_machine(&body, "cursor", "other"));

        set_mcp_ignored(&paths, "cursor", &["local".into()], true).unwrap();
        let page = scan_mcp(&paths, &home, &appdata, "").unwrap();
        let client = page.clients.iter().find(|client| client.id == "cursor").unwrap();
        let local = client
            .groups
            .iter()
            .find(|group| group.source == "localOnly")
            .unwrap();
        assert!(local.servers.iter().any(|server| server.name == "local" && server.ignored));
        assert!(!local.servers.iter().any(|server| server.name == "shared"));
    }

    #[test]
    fn copy_diff_masks_secrets_and_shows_both_clients() {
        let (_c, _p, paths, home, _appdata) = setup();
        let cursor_cfg = home.join(".cursor").join("mcp.json");
        let claude_cfg = home.join(".claude.json");
        write_mcp_json(
            &cursor_cfg,
            r#"{ "svc": { "command": "npx", "env": { "API_TOKEN": "from-source" } } }"#,
        );
        write_mcp_json(
            &claude_cfg,
            r#"{ "svc": { "command": "node", "env": { "API_TOKEN": "from-target" } } }"#,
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
        register_mcp_client(
            &paths,
            McpClientRegistration {
                id: "claude".into(),
                display_name: "Claude".into(),
                config_path: claude_cfg.to_string_lossy().into_owned(),
                format: "json".into(),
                writable: true,
            },
        )
        .unwrap();

        let sides = read_mcp_copy_diff(&paths, "cursor", "claude", "svc").unwrap();
        assert!(sides.library_text.contains("npx"));
        assert!(sides.client_text.contains("node"));
        assert!(!sides.library_text.contains("from-source"));
        assert!(!sides.client_text.contains("from-target"));
        assert!(sides.library_text.contains(MASK));
        assert!(sides.client_text.contains(MASK));
    }
}
