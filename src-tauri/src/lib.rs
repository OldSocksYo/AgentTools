mod credentials;
mod git_backend;
mod portable;
mod webdav_backend;
mod window_state;

use agenttools_core::{
    activation_focus_skills, adopt_from_slot as core_adopt_from_slot,
    adopt_skills as core_adopt_skills,
    adopt_mcp_from_client as core_adopt_mcp_from_client,
    apply_upgradable as core_apply_upgradable,
    check_skill_updates as core_check_skill_updates,
    cleanup_duplicates as core_cleanup_duplicates,
    copy_mcp as core_copy_mcp, copy_mcp_overwrite as core_copy_mcp_overwrite,
    copy_skills as core_copy_skills, copy_skills_overwrite as core_copy_skills_overwrite,
    delete_library_skills as core_delete_library_skills,
    delete_mcp_from_client_with_credentials as core_delete_mcp_from_client_with_credentials,
    delete_mcp_from_library_with_credentials as core_delete_mcp_from_library_with_credentials,
    delete_slot_skills as core_delete_slot_skills,
    find_skill_duplicates as core_find_skill_duplicates, hotkey_is_recorded,
    import_mcp_many as core_import_mcp_many,
    import_all_local_skills as core_import_all_local_skills,
    import_skills as core_import_skills,
    import_skill_folder as core_import_skill_folder,
    create_blank_skill as core_create_blank_skill,
    preview_import_all_local_skills as core_preview_import_all_local_skills,
    install_mcp as core_install_mcp, install_mcp_many as core_install_mcp_many,
    install_skill as core_install_skill, install_skill_to_slots as core_install_skill_to_slots,
    list_skill_copy_diff_files as core_list_skill_copy_diff_files,
    list_skill_diff_files as core_list_skill_diff_files,
    catalog_stamp as core_catalog_stamp, library_path as core_library_path,
    note_library_saved as core_note_library_saved,
    open_app as core_open_app,
    seed_existing_agent_presets as core_seed_existing_agent_presets,
    set_library_path as core_set_library_path,
    set_machine_name as core_set_machine_name,
    overwrite_from_library as core_overwrite_from_library,
    overwrite_mcp_from_library as core_overwrite_mcp_from_library,
    preview_dedupe_cleanup as core_preview_dedupe_cleanup,
    preview_delete_library_skills as core_preview_delete_library_skills,
    preview_delete_mcp as core_preview_delete_mcp,
    preview_delete_mcp_from_library as core_preview_delete_mcp_from_library,
    preview_delete_slot_skills as core_preview_delete_slot_skills,
    read_hotkey as core_read_hotkey, read_mcp_copy_diff as core_read_mcp_copy_diff,
    read_mcp_diff as core_read_mcp_diff,
    read_skill_copy_diff_file as core_read_skill_copy_diff_file,
    read_skill_diff_file as core_read_skill_diff_file,
    read_skill_preview as core_read_skill_preview,
    read_sync_settings_with_credentials as core_read_sync_settings,
    reconcile_git_on_open as core_reconcile_git_on_open,
    reconcile_webdav_on_open as core_reconcile_webdav_on_open,
    add_agent_dir_template as core_add_agent_dir_template,
    looks_like_dir_template, register_agent as core_register_agent,
    set_agent_also_reads as core_set_agent_also_reads,
    register_mcp_client as core_register_mcp_client,
    remove_agent_dir_template as core_remove_agent_dir_template,
    remove_agent_slot as core_remove_agent_slot, resolve_unique_file_template,
    unregister_agent as core_unregister_agent,
    unregister_mcp_client as core_unregister_mcp_client,
    run_due_sync as core_run_due_sync, save_webdav_settings as core_save_webdav_settings,
    scan_mcp_with_credentials as core_scan_mcp_with_credentials,
    list_mcp_secret_keys as core_list_mcp_secret_keys,
    set_mcp_secrets as core_set_mcp_secrets,
    list_library_conflict_paths as core_list_library_conflict_paths,
    scan_skills as core_scan_skills,
    set_expected_install as core_set_expected_install,
    set_skill_dir_templates as core_set_skill_dir_templates,
    set_skill_meta as core_set_skill_meta,
    set_skill_starred as core_set_skill_starred,
    set_skills_ignored as core_set_skills_ignored,
    skill_dir_template_status as core_skill_dir_template_status,
    set_hotkey as core_set_hotkey, set_mcp_expected_install as core_set_mcp_expected_install,
    set_mcp_ignored as core_set_mcp_ignored,
    set_sync_mode as core_set_sync_mode, agent_slot_path as core_agent_slot_path,
    merge_skill_lock_from_peer as core_merge_skill_lock_from_peer,
    repair_skill_lock as core_repair_skill_lock,
    upgrade_skills as core_upgrade_skills,
    webdav_credential_key, AgentRegistration, CopyMcpResult, CopySkillsResult, CredentialStore,
    DedupeCleanupPreview, DedupeKeepChoice, DeleteLibraryMcpPreview, DeleteLibrarySkillsPreview,
    DeleteMcpPreview, DeleteSkillsPreview, DuplicateGroup,
    MachineProfile,
    McpClientRegistration, McpDiffSides, McpPage, OpenPaths, OpenedApp, OpenedLibraryPlace,
    ImportAllLocalPreview, ImportAllLocalResult, SkillDiffSides, SkillDirTemplateStatus,
    SkillLockRepairResult, SkillPage,
    SkillPreview, SkillUpdateCheck, SkillUpgradeResult, SyncIdleState,
    SyncMode,
    SyncSettingsView, SystemSkillsCli, WebDavTier, GitBackend,
};
use std::collections::BTreeMap;
use credentials::SystemCredentials;
use git_backend::SystemGit;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use webdav_backend::HttpWebDav;

struct AppSyncState {
    /// Process-wide gate so manual sync and idle sync cannot run together.
    /// Lock order: take `sync` before `idle`.
    sync: Mutex<()>,
    idle: Mutex<SyncIdleState>,
}

fn local_time_label() -> String {
    chrono::Local::now()
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

fn open_paths() -> Result<OpenPaths, String> {
    // Package is portable; library defaults to `<exe_dir>/data` (sync the whole folder).
    // Machine profile stays in %APPDATA% so each PC keeps its own Agent/MCP paths.
    let program_dir = portable::program_dir()?;
    let config_dir = portable::machine_config_dir()?;
    Ok(OpenPaths::portable_package(config_dir, program_dir))
}

fn home_dir() -> Result<PathBuf, String> {
    dirs::home_dir().ok_or_else(|| "could not resolve home directory".to_string())
}

/// Windows `%APPDATA%` (Roaming). Used for Qoder MCP preset path resolution.
fn appdata_dir() -> Result<PathBuf, String> {
    dirs::config_dir().ok_or_else(|| "could not resolve appdata / config directory".to_string())
}

fn mark_library_saved(state: &AppSyncState) {
    if let Ok(mut idle) = state.idle.lock() {
        core_note_library_saved(&mut idle, SystemTime::now());
    }
}

/// Shared idle-sync path used by the background timer (not an IPC command).
/// Lock order matches former `run_due_sync`: `sync` then `idle`.
fn try_run_due_sync(app: &AppHandle) {
    let Some(state) = app.try_state::<AppSyncState>() else {
        return;
    };
    let Ok(_sync) = state.sync.lock() else {
        return;
    };
    let Ok(mut idle) = state.idle.lock() else {
        return;
    };
    let now = SystemTime::now();
    let was_due = idle
        .due_at()
        .map(|due_at| now >= due_at)
        .unwrap_or(false);
    let Ok(paths) = open_paths() else {
        return;
    };
    let creds = SystemCredentials::new();
    let mut git = SystemGit::new();
    let mut remote = webdav_remote_for(&paths, &creds).unwrap_or_else(|_| {
        HttpWebDav::new(String::new(), String::new(), String::new())
    });
    let Ok(outcome) = core_run_due_sync(
        &paths,
        &mut idle,
        now,
        &local_time_label(),
        &mut git,
        &mut remote,
        &creds,
    ) else {
        return;
    };
    if !was_due {
        return;
    }
    let _ = app.emit(
        "sync-status",
        ManualSyncResult {
            status_label: outcome.status_label(),
            message: outcome.explanation,
        },
    );
}

fn webdav_remote_for(
    paths: &OpenPaths,
    creds: &SystemCredentials,
) -> Result<HttpWebDav, String> {
    let settings = core_read_sync_settings(paths, creds).map_err(|e| e.to_string())?;
    let key_profile = MachineProfile {
        webdav_url: settings.webdav_url.clone(),
        webdav_username: settings.webdav_username.clone(),
        ..Default::default()
    };
    let key = webdav_credential_key(&key_profile);
    let password = creds.get_password(&key)?.unwrap_or_default();
    Ok(HttpWebDav::new(
        settings.webdav_url,
        settings.webdav_username,
        password,
    ))
}

#[tauri::command]
fn open_app(state: State<'_, AppSyncState>) -> Result<OpenedApp, String> {
    let paths = open_paths()?;
    let mut opened = core_open_app(&paths).map_err(|e| e.to_string())?;
    core_seed_existing_agent_presets(&paths, &home_dir()?).map_err(|e| e.to_string())?;
    let creds = SystemCredentials::new();
    let settings = core_read_sync_settings(&paths, &creds).map_err(|e| e.to_string())?;
    if settings.mode == SyncMode::Git {
        let _sync = state.sync.lock().map_err(|e| e.to_string())?;
        let mut git = SystemGit::new();
        let outcome = core_reconcile_git_on_open(&paths, &mut git, &local_time_label())
            .map_err(|e| e.to_string())?;
        opened.sync_status = outcome.status_label();
        opened.sync_message = outcome.explanation;
    } else if settings.mode == SyncMode::Webdav {
        let _sync = state.sync.lock().map_err(|e| e.to_string())?;
        let mut remote = webdav_remote_for(&paths, &creds)?;
        let outcome = core_reconcile_webdav_on_open(
            &paths,
            &mut remote,
            &creds,
            SystemTime::now(),
            &local_time_label(),
        )
        .map_err(|e| e.to_string())?;
        opened.sync_status = outcome.status_label();
        opened.sync_message = outcome.explanation;
    }
    Ok(opened)
}

#[tauri::command]
fn set_library_path(path: String) -> Result<OpenedLibraryPlace, String> {
    core_set_library_path(&open_paths()?, &path).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_machine_name(machine_name: String) -> Result<String, String> {
    core_set_machine_name(&open_paths()?, &machine_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_blank_skill(
    state: State<'_, AppSyncState>,
    skill_name: String,
) -> Result<String, String> {
    let name = core_create_blank_skill(&open_paths()?, &skill_name).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(name)
}

#[tauri::command]
fn import_skill_zip(
    state: State<'_, AppSyncState>,
    zip_path: String,
) -> Result<Vec<String>, String> {
    let zip = PathBuf::from(zip_path.trim());
    if !zip.is_file() {
        return Err("找不到 zip 文件".into());
    }
    let stamp = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dest = std::env::temp_dir().join(format!("agenttools-skill-zip-{stamp}"));
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let status = Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!(
                    "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
                    ps_literal(&zip),
                    ps_literal(&dest)
                ),
            ])
            .status()
            .map_err(|e| format!("无法解压 zip：{e}"))?;
        if !status.success() {
            let _ = std::fs::remove_dir_all(&dest);
            return Err("解压 zip 失败".into());
        }
    }
    #[cfg(not(windows))]
    {
        let _ = std::fs::remove_dir_all(&dest);
        return Err("当前版本只在 Windows 上导入 zip".into());
    }
    let sources = find_skill_roots(&dest);
    if sources.is_empty() {
        let _ = std::fs::remove_dir_all(&dest);
        return Err("zip 里没有带 SKILL.md 的 skill 文件夹".into());
    }
    let paths = open_paths()?;
    let mut names = Vec::with_capacity(sources.len());
    for source in &sources {
        match core_import_skill_folder(&paths, &source.to_string_lossy()) {
            Ok(name) => names.push(name),
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dest);
                return Err(e.to_string());
            }
        }
    }
    let _ = std::fs::remove_dir_all(&dest);
    mark_library_saved(&state);
    Ok(names)
}

#[tauri::command]
fn export_skill_zip(skill_names: Vec<String>, zip_path: String) -> Result<usize, String> {
    if skill_names.is_empty() {
        return Err("库里还没有 skill 可导出".into());
    }
    let zip = PathBuf::from(zip_path.trim());
    if zip.as_os_str().is_empty() {
        return Err("未指定 zip 路径".into());
    }
    let library = core_library_path(&open_paths()?).map_err(|e| e.to_string())?;
    let mut dirs = Vec::with_capacity(skill_names.len());
    for raw in &skill_names {
        let name = raw.trim();
        if name.is_empty() {
            return Err("skill name is required".into());
        }
        if name.contains(['/', '\\']) || name == "." || name == ".." {
            return Err("invalid skill name".into());
        }
        let dir = library.join("skills").join(name);
        if !dir.join("SKILL.md").is_file() {
            return Err(format!("库里没有 skill「{name}」"));
        }
        dirs.push(dir);
    }
    if let Some(parent) = zip.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    #[cfg(windows)]
    {
        let paths = dirs
            .iter()
            .map(|dir| format!("'{}'", ps_literal(dir)))
            .collect::<Vec<_>>()
            .join(",");
        let status = Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!(
                    "Compress-Archive -LiteralPath {paths} -DestinationPath '{}' -Force",
                    ps_literal(&zip)
                ),
            ])
            .status()
            .map_err(|e| format!("无法打包 zip：{e}"))?;
        if !status.success() {
            return Err("打包 zip 失败".into());
        }
    }
    #[cfg(not(windows))]
    {
        return Err("当前版本只在 Windows 上导出 zip".into());
    }
    Ok(dirs.len())
}

fn ps_literal(path: &Path) -> String {
    path.display().to_string().replace('\'', "''")
}

fn find_skill_roots(dir: &Path) -> Vec<PathBuf> {
    if dir.join("SKILL.md").is_file() {
        return vec![dir.to_path_buf()];
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() && path.join("SKILL.md").is_file() {
            found.push(path);
        }
    }
    found.sort();
    found
}

#[tauri::command]
fn list_mcp_secret_keys(server_name: String) -> Result<Vec<String>, String> {
    core_list_mcp_secret_keys(&open_paths()?, &server_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_mcp_secrets(server_name: String, secrets: BTreeMap<String, String>) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_set_mcp_secrets(&open_paths()?, &mut creds, &server_name, &secrets)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn resolve_conflict_reveal_path(library: &Path, raw: &Path) -> PathBuf {
    if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        library.join(raw)
    }
}

#[tauri::command]
fn list_sync_conflicts() -> Result<Vec<String>, String> {
    let paths = open_paths()?;
    let library = core_library_path(&paths).map_err(|e| e.to_string())?;
    let mut files = core_list_library_conflict_paths(&library).map_err(|e| e.to_string())?;
    let git = SystemGit::new();
    if git.has_conflicts(&library).unwrap_or(false) {
        if let Ok(conflict_paths) = git.conflict_paths(&library) {
            for path in conflict_paths {
                let text = resolve_conflict_reveal_path(&library, &path)
                    .to_string_lossy()
                    .into_owned();
                if !files.iter().any(|item| item == &text) {
                    files.push(text);
                }
            }
        }
    }
    files.sort();
    Ok(files)
}

#[tauri::command]
fn update_tray_status(app: AppHandle, pending: u32, sync_status: String) -> Result<(), String> {
    let tooltip = if pending > 0 {
        format!("AgentTools · 待办 {pending} · {sync_status}")
    } else {
        format!("AgentTools · {sync_status}")
    };
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_tooltip(Some(&tooltip)).map_err(|e| e.to_string())?;
        let pending_label = if pending > 0 {
            format!("待办 {pending}")
        } else {
            "没有待办".to_string()
        };
        let pending_item = MenuItem::with_id(&app, "pending", pending_label, false, None::<&str>)
            .map_err(|e| e.to_string())?;
        let show_item =
            MenuItem::with_id(&app, "show", "打开", true, None::<&str>).map_err(|e| e.to_string())?;
        let quit_item =
            MenuItem::with_id(&app, "quit", "退出", true, None::<&str>).map_err(|e| e.to_string())?;
        let menu = Menu::with_items(&app, &[&pending_item, &show_item, &quit_item])
            .map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn register_agent(registration: AgentRegistration) -> Result<(), String> {
    let paths = open_paths()?;
    if looks_like_dir_template(&registration.slot_path) {
        core_add_agent_dir_template(&paths, &home_dir()?, registration).map_err(|e| e.to_string())
    } else {
        core_register_agent(&paths, registration).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn remove_agent_dir_template(agent_id: String, template: String) -> Result<(), String> {
    core_remove_agent_dir_template(&open_paths()?, &home_dir()?, &agent_id, &template)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn unregister_agent(agent_id: String) -> Result<(), String> {
    core_unregister_agent(&open_paths()?, &agent_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn remove_agent_slot(agent_id: String, slot_path: String) -> Result<(), String> {
    core_remove_agent_slot(&open_paths()?, &agent_id, &slot_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_agent_also_reads(agent_id: String, also_reads: Vec<String>) -> Result<(), String> {
    core_set_agent_also_reads(&open_paths()?, &agent_id, &also_reads).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_skills(name_query: String) -> Result<SkillPage, String> {
    core_scan_skills(&open_paths()?, &home_dir()?, &name_query).map_err(|e| e.to_string())
}

#[tauri::command]
fn catalog_stamp() -> Result<String, String> {
    core_catalog_stamp(&open_paths()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn find_skill_duplicates() -> Result<Vec<DuplicateGroup>, String> {
    core_find_skill_duplicates(&open_paths()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn preview_dedupe_cleanup(
    skill_names: Vec<String>,
    keep_choices: Option<Vec<DedupeKeepChoice>>,
) -> Result<DedupeCleanupPreview, String> {
    let choices = keep_choices.unwrap_or_default();
    core_preview_dedupe_cleanup(&open_paths()?, &skill_names, &choices).map_err(|e| e.to_string())
}

#[tauri::command]
fn cleanup_duplicates(
    state: State<'_, AppSyncState>,
    skill_names: Vec<String>,
    keep_choices: Option<Vec<DedupeKeepChoice>>,
) -> Result<(), String> {
    let choices = keep_choices.unwrap_or_default();
    core_cleanup_duplicates(&open_paths()?, &skill_names, &choices).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

/// Long `npx skills …` calls must not run on the UI thread — sync `cmd.output()`
/// otherwise freezes the window (Windows shows「未响应」).
async fn run_blocking_cli<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("后台任务失败：{e}"))?
}

#[tauri::command]
async fn check_skill_updates() -> Result<SkillUpdateCheck, String> {
    run_blocking_cli(|| {
        let mut cli = SystemSkillsCli;
        core_check_skill_updates(&open_paths()?, &home_dir()?, &mut cli).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
async fn upgrade_skills(skill_names: Vec<String>) -> Result<SkillUpgradeResult, String> {
    run_blocking_cli(move || {
        let mut cli = SystemSkillsCli;
        core_upgrade_skills(&open_paths()?, &mut cli, &skill_names).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
async fn repair_skill_lock(
    agent_id: String,
    slot_path: String,
    skill_names: Option<Vec<String>>,
) -> Result<SkillLockRepairResult, String> {
    run_blocking_cli(move || {
        let mut cli = SystemSkillsCli;
        let names = skill_names.unwrap_or_default();
        let slot = core_agent_slot_path(&open_paths()?, &agent_id, &slot_path)
            .map_err(|e| e.to_string())?;
        core_repair_skill_lock(&home_dir()?, &mut cli, &agent_id, &slot, &names)
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
fn merge_skill_lock_from_peer(
    agent_id: String,
    slot_path: String,
    peer_lock_path: String,
    skill_names: Option<Vec<String>>,
) -> Result<SkillLockRepairResult, String> {
    let names = skill_names.unwrap_or_default();
    let slot = core_agent_slot_path(&open_paths()?, &agent_id, &slot_path)
        .map_err(|e| e.to_string())?;
    core_merge_skill_lock_from_peer(
        &home_dir()?,
        &agent_id,
        &slot,
        Path::new(&peer_lock_path),
        &names,
    )
    .map_err(|e| e.to_string())
}

/// Re-scan and mark checked names as `upgradable` (separate from `modified` / overwrite).
#[tauri::command]
fn scan_skills_with_upgradable(
    name_query: String,
    upgradable_names: Vec<String>,
) -> Result<SkillPage, String> {
    let mut page =
        core_scan_skills(&open_paths()?, &home_dir()?, &name_query).map_err(|e| e.to_string())?;
    core_apply_upgradable(&mut page, &upgradable_names);
    Ok(page)
}

#[tauri::command]
fn import_skills(
    state: State<'_, AppSyncState>,
    slot_path: String,
    skill_names: Vec<String>,
    agent_ids: Vec<String>,
    machines: Vec<String>,
) -> Result<(), String> {
    core_import_skills(
        &open_paths()?,
        &slot_path,
        &skill_names,
        &agent_ids,
        &machines,
    )
    .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn preview_import_all_local_skills() -> Result<ImportAllLocalPreview, String> {
    core_preview_import_all_local_skills(&open_paths()?, &home_dir()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn import_all_local_skills(
    state: State<'_, AppSyncState>,
    machines: Vec<String>,
) -> Result<ImportAllLocalResult, String> {
    let result =
        core_import_all_local_skills(&open_paths()?, &home_dir()?, &machines).map_err(|e| e.to_string())?;
    if !result.imported.is_empty() {
        mark_library_saved(&state);
    }
    Ok(result)
}

#[tauri::command]
fn set_expected_install(
    state: State<'_, AppSyncState>,
    skill_name: String,
    agent_ids: Vec<String>,
    machines: Vec<String>,
) -> Result<(), String> {
    core_set_expected_install(&open_paths()?, &skill_name, &agent_ids, &machines)
        .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn set_skill_meta(
    state: State<'_, AppSyncState>,
    skill_name: String,
    scope: String,
    project: String,
    note: String,
    expires: String,
) -> Result<(), String> {
    core_set_skill_meta(
        &open_paths()?,
        &skill_name,
        &scope,
        &project,
        &note,
        &expires,
    )
    .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn set_skill_starred(
    state: State<'_, AppSyncState>,
    skill_name: String,
    starred: bool,
) -> Result<(), String> {
    core_set_skill_starred(&open_paths()?, &skill_name, starred).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn skill_dir_template_status() -> Result<SkillDirTemplateStatus, String> {
    core_skill_dir_template_status(&open_paths()?, &home_dir()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_skill_dir_templates(lines: Vec<String>) -> Result<SkillDirTemplateStatus, String> {
    core_set_skill_dir_templates(&open_paths()?, &home_dir()?, lines).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_skills_ignored(
    agent_id: String,
    skill_names: Vec<String>,
    ignored: bool,
) -> Result<(), String> {
    core_set_skills_ignored(&open_paths()?, &agent_id, &skill_names, ignored)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_mcp_ignored(
    client_id: String,
    server_names: Vec<String>,
    ignored: bool,
) -> Result<(), String> {
    core_set_mcp_ignored(&open_paths()?, &client_id, &server_names, ignored)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn install_skill(slot_path: String, skill_name: String) -> Result<(), String> {
    core_install_skill(&open_paths()?, &slot_path, &skill_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn install_skill_to_slots(skill_name: String, slot_paths: Vec<String>) -> Result<(), String> {
    core_install_skill_to_slots(&open_paths()?, &skill_name, &slot_paths).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_skill_diff_files(
    slot_path: String,
    skill_name: String,
) -> Result<Vec<String>, String> {
    core_list_skill_diff_files(&open_paths()?, &slot_path, &skill_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_skill_diff_file(
    slot_path: String,
    skill_name: String,
    relative_path: String,
) -> Result<SkillDiffSides, String> {
    core_read_skill_diff_file(&open_paths()?, &slot_path, &skill_name, &relative_path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_skill_preview(
    skill_name: String,
    slot_path: Option<String>,
) -> Result<SkillPreview, String> {
    core_read_skill_preview(
        &open_paths()?,
        &skill_name,
        slot_path.as_deref(),
    )
    .map_err(|e| e.to_string())
}

/// Open a folder (or the parent of a file) in the OS file manager.
#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let raw = PathBuf::from(path.trim());
    if raw.as_os_str().is_empty() {
        return Err("路径为空".into());
    }
    let target = if raw.is_file() {
        raw.parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "无法解析文件所在目录".to_string())?
    } else {
        raw
    };
    if !target.is_dir() {
        return Err(format!("目录不存在：{}", target.display()));
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(target.as_os_str())
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target.as_os_str())
            .spawn()
            .map_err(|e| format!("无法打开 Finder：{e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target.as_os_str())
            .spawn()
            .map_err(|e| format!("无法打开文件管理器：{e}"))?;
        Ok(())
    }
}

#[tauri::command]
fn overwrite_from_library(
    slot_path: String,
    skill_name: String,
) -> Result<(), String> {
    core_overwrite_from_library(&open_paths()?, &slot_path, &skill_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn adopt_from_slot(
    state: State<'_, AppSyncState>,
    slot_path: String,
    skill_name: String,
) -> Result<(), String> {
    core_adopt_from_slot(&open_paths()?, &slot_path, &skill_name).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn adopt_skills(
    state: State<'_, AppSyncState>,
    slot_path: String,
    skill_names: Vec<String>,
) -> Result<(), String> {
    core_adopt_skills(&open_paths()?, &slot_path, &skill_names).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn copy_skills(
    source_slot: String,
    skill_names: Vec<String>,
    target_slot: String,
) -> Result<CopySkillsResult, String> {
    core_copy_skills(&open_paths()?, &source_slot, &skill_names, &target_slot)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn copy_skills_overwrite(
    source_slot: String,
    skill_names: Vec<String>,
    target_slot: String,
) -> Result<(), String> {
    core_copy_skills_overwrite(&open_paths()?, &source_slot, &skill_names, &target_slot)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_skill_copy_diff_files(
    source_slot: String,
    target_slot: String,
    skill_name: String,
) -> Result<Vec<String>, String> {
    core_list_skill_copy_diff_files(&open_paths()?, &source_slot, &target_slot, &skill_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_skill_copy_diff_file(
    source_slot: String,
    target_slot: String,
    skill_name: String,
    relative_path: String,
) -> Result<SkillDiffSides, String> {
    core_read_skill_copy_diff_file(
        &open_paths()?,
        &source_slot,
        &target_slot,
        &skill_name,
        &relative_path,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn preview_delete_slot_skills(
    slot_path: String,
    skill_names: Vec<String>,
) -> Result<DeleteSkillsPreview, String> {
    core_preview_delete_slot_skills(&open_paths()?, &slot_path, &skill_names)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_slot_skills(
    state: State<'_, AppSyncState>,
    slot_path: String,
    skill_names: Vec<String>,
    also_delete_library: bool,
) -> Result<(), String> {
    core_delete_slot_skills(&open_paths()?, &slot_path, &skill_names, also_delete_library)
        .map_err(|e| e.to_string())?;
    if also_delete_library {
        mark_library_saved(&state);
    }
    Ok(())
}

#[tauri::command]
fn preview_delete_library_skills(
    skill_names: Vec<String>,
) -> Result<DeleteLibrarySkillsPreview, String> {
    core_preview_delete_library_skills(&open_paths()?, &skill_names).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_library_skills(
    state: State<'_, AppSyncState>,
    skill_names: Vec<String>,
) -> Result<(), String> {
    core_delete_library_skills(&open_paths()?, &skill_names).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn register_mcp_client(mut registration: McpClientRegistration) -> Result<(), String> {
    if looks_like_dir_template(&registration.config_path) {
        registration.config_path =
            resolve_unique_file_template(&home_dir()?, &registration.config_path)?;
    }
    core_register_mcp_client(&open_paths()?, registration).map_err(|e| e.to_string())
}

#[tauri::command]
fn unregister_mcp_client(client_id: String) -> Result<(), String> {
    core_unregister_mcp_client(&open_paths()?, &client_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_mcp(name_query: String) -> Result<McpPage, String> {
    let creds = SystemCredentials::new();
    core_scan_mcp_with_credentials(
        &open_paths()?,
        &home_dir()?,
        &appdata_dir()?,
        &name_query,
        Some(&creds),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_mcp_many(
    state: State<'_, AppSyncState>,
    client_id: String,
    server_names: Vec<String>,
    agent_ids: Vec<String>,
    machines: Vec<String>,
) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_import_mcp_many(
        &open_paths()?,
        &mut creds,
        &client_id,
        &server_names,
        &agent_ids,
        &machines,
    )
    .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn set_mcp_expected_install(
    state: State<'_, AppSyncState>,
    server_name: String,
    agent_ids: Vec<String>,
    machines: Vec<String>,
) -> Result<(), String> {
    core_set_mcp_expected_install(&open_paths()?, &server_name, &agent_ids, &machines)
        .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn install_mcp(client_id: String, server_name: String) -> Result<(), String> {
    let creds = SystemCredentials::new();
    core_install_mcp(&open_paths()?, &creds, &client_id, &server_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn install_mcp_many(server_name: String, client_ids: Vec<String>) -> Result<(), String> {
    let creds = SystemCredentials::new();
    core_install_mcp_many(&open_paths()?, &creds, &server_name, &client_ids)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn overwrite_mcp_from_library(client_id: String, server_name: String) -> Result<(), String> {
    let creds = SystemCredentials::new();
    core_overwrite_mcp_from_library(&open_paths()?, &creds, &client_id, &server_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn adopt_mcp_from_client(
    state: State<'_, AppSyncState>,
    client_id: String,
    server_name: String,
) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_adopt_mcp_from_client(&open_paths()?, &mut creds, &client_id, &server_name)
        .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn copy_mcp(
    source_client_id: String,
    server_names: Vec<String>,
    target_client_id: String,
) -> Result<CopyMcpResult, String> {
    let mut creds = SystemCredentials::new();
    core_copy_mcp(
        &open_paths()?,
        &mut creds,
        &source_client_id,
        &server_names,
        &target_client_id,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn copy_mcp_overwrite(
    source_client_id: String,
    server_names: Vec<String>,
    target_client_id: String,
) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_copy_mcp_overwrite(
        &open_paths()?,
        &mut creds,
        &source_client_id,
        &server_names,
        &target_client_id,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_mcp_diff(client_id: String, server_name: String) -> Result<McpDiffSides, String> {
    core_read_mcp_diff(&open_paths()?, &client_id, &server_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_mcp_copy_diff(
    source_client_id: String,
    target_client_id: String,
    server_name: String,
) -> Result<McpDiffSides, String> {
    core_read_mcp_copy_diff(
        &open_paths()?,
        &source_client_id,
        &target_client_id,
        &server_name,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn preview_delete_mcp(
    client_id: String,
    server_names: Vec<String>,
) -> Result<DeleteMcpPreview, String> {
    core_preview_delete_mcp(&open_paths()?, &client_id, &server_names).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_mcp_from_client(
    state: State<'_, AppSyncState>,
    client_id: String,
    server_names: Vec<String>,
    also_delete_library: bool,
) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_delete_mcp_from_client_with_credentials(
        &open_paths()?,
        &mut creds,
        &client_id,
        &server_names,
        also_delete_library,
    )
    .map_err(|e| e.to_string())?;
    if also_delete_library {
        mark_library_saved(&state);
    }
    Ok(())
}

#[tauri::command]
fn preview_delete_mcp_from_library(
    server_names: Vec<String>,
) -> Result<DeleteLibraryMcpPreview, String> {
    core_preview_delete_mcp_from_library(&open_paths()?, &server_names).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_mcp_from_library(
    state: State<'_, AppSyncState>,
    server_names: Vec<String>,
) -> Result<(), String> {
    let mut creds = SystemCredentials::new();
    core_delete_mcp_from_library_with_credentials(&open_paths()?, &mut creds, &server_names)
        .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
}

#[tauri::command]
fn read_sync_settings() -> Result<SyncSettingsView, String> {
    let creds = SystemCredentials::new();
    core_read_sync_settings(&open_paths()?, &creds).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_sync_mode(mode: SyncMode) -> Result<SyncSettingsView, String> {
    core_set_sync_mode(&open_paths()?, mode).map_err(|e| e.to_string())
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct WebDavSettingsInput {
    url: String,
    username: String,
    tier: WebDavTier,
    /// Empty means leave the stored password unchanged.
    #[serde(default)]
    password: String,
}

#[tauri::command]
fn save_webdav_settings(input: WebDavSettingsInput) -> Result<SyncSettingsView, String> {
    let mut creds = SystemCredentials::new();
    let new_password = if input.password.is_empty() {
        None
    } else {
        Some(input.password)
    };
    core_save_webdav_settings(
        &open_paths()?,
        input.url,
        input.username,
        input.tier,
        new_password,
        &mut creds,
    )
    .map_err(|e| e.to_string())
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ManualSyncResult {
    status_label: String,
    message: Option<String>,
}

fn validate_http_url(url: &str) -> Result<&str, String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只打开 http 或 https 链接".into());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("链接不合法".into());
    }
    Ok(url)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let url = validate_http_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        Ok(())
    }
}

fn validate_git_remote_url(url: &str) -> Result<&str, String> {
    let url = url.trim();
    if url.is_empty() {
        return Err("请填写远端地址".into());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) || url.starts_with('-') {
        return Err("远端地址不合法".into());
    }
    let ok = url.starts_with("https://")
        || url.starts_with("http://")
        || url.starts_with("ssh://")
        || url.starts_with("git@");
    if !ok {
        return Err("远端地址只支持 https、http、ssh 或 git@".into());
    }
    Ok(url)
}

#[tauri::command]
fn read_git_remote() -> Result<String, String> {
    let library = core_library_path(&open_paths()?).map_err(|e| e.to_string())?;
    SystemGit::read_origin(&library)
}

#[tauri::command]
fn set_git_remote(url: String) -> Result<(), String> {
    let url = validate_git_remote_url(&url)?;
    let library = core_library_path(&open_paths()?).map_err(|e| e.to_string())?;
    SystemGit::set_origin(&library, url)
}

/// Manual sync uses the same reconcile as opening the app. Off never touches the network.
#[tauri::command]
fn sync_now(state: State<'_, AppSyncState>) -> Result<ManualSyncResult, String> {
    let paths = open_paths()?;
    let creds = SystemCredentials::new();
    let settings = core_read_sync_settings(&paths, &creds).map_err(|e| e.to_string())?;
    match settings.mode {
        SyncMode::Off => Ok(ManualSyncResult {
            status_label: settings.status_label,
            message: None,
        }),
        SyncMode::Git => {
            let _sync = state.sync.lock().map_err(|e| e.to_string())?;
            let mut git = SystemGit::new();
            let outcome = core_reconcile_git_on_open(&paths, &mut git, &local_time_label())
                .map_err(|e| e.to_string())?;
            Ok(ManualSyncResult {
                status_label: outcome.status_label(),
                message: outcome.explanation,
            })
        }
        SyncMode::Webdav => {
            let _sync = state.sync.lock().map_err(|e| e.to_string())?;
            let mut remote = webdav_remote_for(&paths, &creds)?;
            let outcome = core_reconcile_webdav_on_open(
                &paths,
                &mut remote,
                &creds,
                SystemTime::now(),
                &local_time_label(),
            )
            .map_err(|e| e.to_string())?;
            Ok(ManualSyncResult {
                status_label: outcome.status_label(),
                message: outcome.explanation,
            })
        }
    }
}

#[tauri::command]
fn read_hotkey() -> Result<String, String> {
    core_read_hotkey(&open_paths()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_hotkey(app: AppHandle, hotkey: String) -> Result<String, String> {
    let saved = core_set_hotkey(&open_paths()?, hotkey).map_err(|e| e.to_string())?;
    reregister_global_hotkey(&app, &saved)?;
    Ok(saved)
}

/// Apply the use-case decision: show the existing window and ask the UI for the skills page.
fn focus_existing_skills(app: &AppHandle) {
    let decision = activation_focus_skills();
    if decision.focus_existing_window {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    let _ = app.emit("focus-skills", &decision);
}

fn reregister_global_hotkey(app: &AppHandle, hotkey: &str) -> Result<(), String> {
    app.global_shortcut()
        .unregister_all()
        .map_err(|e| e.to_string())?;
    if hotkey_is_recorded(hotkey) {
        app.global_shortcut()
            .register(hotkey)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "打开", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("AgentTools")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => focus_existing_skills(app),
            "quit" => {
                if let Some(window) = app.get_webview_window("main") {
                    window_state::persist(&window);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_existing_skills(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_existing_skills(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        focus_existing_skills(app);
                    }
                })
                .build(),
        )
        .manage(AppSyncState {
            sync: Mutex::new(()),
            idle: Mutex::new(SyncIdleState::default()),
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window_state::restore(&window);
            }
            window_state::enable_persist();
            setup_tray(app.handle())?;
            // Register only when the profile already has a non-empty hotkey.
            if let Ok(paths) = open_paths() {
                if let Ok(hotkey) = core_read_hotkey(&paths) {
                    let _ = reregister_global_hotkey(app.handle(), &hotkey);
                }
            }
            // Poll idle sync off the UI thread; core no-ops when Off / not due.
            let handle = app.handle().clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(5));
                try_run_due_sync(&handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::Resized(_)
                | WindowEvent::Moved(_)
                | WindowEvent::ScaleFactorChanged { .. } => {
                    if let Some(webview) = window.get_webview_window(window.label()) {
                        window_state::persist_soon(&webview);
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    // Hide to tray; only the tray 「退出」 ends the process.
                    if let Some(webview) = window.get_webview_window(window.label()) {
                        window_state::persist(&webview);
                    }
                    api.prevent_close();
                    let _ = window.hide();
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_app,
            set_library_path,
            set_machine_name,
            import_skill_zip,
            export_skill_zip,
            create_blank_skill,
            list_mcp_secret_keys,
            set_mcp_secrets,
            list_sync_conflicts,
            update_tray_status,
            register_agent,
            unregister_agent,
            remove_agent_slot,
            set_agent_also_reads,
            remove_agent_dir_template,
            scan_skills,
            catalog_stamp,
            import_skills,
            preview_import_all_local_skills,
            import_all_local_skills,
            set_expected_install,
            set_skill_meta,
            set_skill_starred,
            skill_dir_template_status,
            set_skill_dir_templates,
            set_skills_ignored,
            set_mcp_ignored,
            install_skill,
            install_skill_to_slots,
            list_skill_diff_files,
            read_skill_diff_file,
            read_skill_preview,
            reveal_path,
            overwrite_from_library,
            adopt_from_slot,
            adopt_skills,
            open_external_url,
            copy_skills,
            copy_skills_overwrite,
            list_skill_copy_diff_files,
            read_skill_copy_diff_file,
            preview_delete_slot_skills,
            delete_slot_skills,
            preview_delete_library_skills,
            delete_library_skills,
            find_skill_duplicates,
            preview_dedupe_cleanup,
            cleanup_duplicates,
            check_skill_updates,
            upgrade_skills,
            repair_skill_lock,
            merge_skill_lock_from_peer,
            scan_skills_with_upgradable,
            register_mcp_client,
            unregister_mcp_client,
            scan_mcp,
            import_mcp_many,
            set_mcp_expected_install,
            install_mcp,
            install_mcp_many,
            overwrite_mcp_from_library,
            adopt_mcp_from_client,
            copy_mcp,
            copy_mcp_overwrite,
            read_mcp_diff,
            read_mcp_copy_diff,
            preview_delete_mcp,
            delete_mcp_from_client,
            preview_delete_mcp_from_library,
            delete_mcp_from_library,
            read_sync_settings,
            set_sync_mode,
            save_webdav_settings,
            read_git_remote,
            set_git_remote,
            sync_now,
            read_hotkey,
            set_hotkey
        ])
        .run(tauri::generate_context!())
        .expect("error while running AgentTools");
}

#[cfg(test)]
mod tests {
    use super::resolve_conflict_reveal_path;
    use std::path::{Path, PathBuf};

    #[test]
    fn git_conflict_relative_path_resolves_against_library() {
        let library = PathBuf::from("D:\\lib");
        let resolved = resolve_conflict_reveal_path(&library, Path::new("skills/clash/SKILL.md"));
        assert_eq!(resolved, library.join("skills/clash/SKILL.md"));
        assert!(resolved.is_absolute() || resolved.starts_with(&library));
    }
}
