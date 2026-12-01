mod credentials;
mod git_backend;
mod webdav_backend;

use agenttools_core::{
    activation_focus_prompts, adopt_from_slot as core_adopt_from_slot,
    copy_prompt as core_copy_prompt, copy_rule as core_copy_rule,
    copy_skills as core_copy_skills, copy_skills_overwrite as core_copy_skills_overwrite,
    delete_slot_skills as core_delete_slot_skills, hotkey_is_recorded,
    import_skill as core_import_skill, install_skill as core_install_skill,
    list_prompts as core_list_prompts, list_rules as core_list_rules,
    list_skill_copy_diff_files as core_list_skill_copy_diff_files,
    list_skill_diff_files as core_list_skill_diff_files,
    migrate_skills as core_migrate_skills, move_prompt_to_rule as core_move_prompt_to_rule,
    note_library_saved as core_note_library_saved, open_app as core_open_app,
    overwrite_from_library as core_overwrite_from_library, preset_offers as core_preset_offers,
    preview_delete_slot_skills as core_preview_delete_slot_skills,
    read_hotkey as core_read_hotkey, read_prompt as core_read_prompt,
    read_rule as core_read_rule, read_skill_copy_diff_file as core_read_skill_copy_diff_file,
    read_skill_diff_file as core_read_skill_diff_file,
    read_sync_settings_with_credentials as core_read_sync_settings,
    reconcile_git_on_open as core_reconcile_git_on_open,
    reconcile_webdav_on_open as core_reconcile_webdav_on_open,
    register_agent as core_register_agent, run_due_sync as core_run_due_sync,
    save_prompt as core_save_prompt, save_rule as core_save_rule,
    save_webdav_settings as core_save_webdav_settings, scan_skills as core_scan_skills,
    search_rules as core_search_rules, set_expected_install as core_set_expected_install,
    set_hotkey as core_set_hotkey, set_sync_mode as core_set_sync_mode, webdav_credential_key,
    AgentRegistration, CopySkillsResult, CredentialStore, DeleteSkillsPreview, MachineProfile,
    OpenPaths, OpenedApp, PresetOffer, PromptDocument, PromptDraft, PromptList, PromptSummary,
    RuleDocument, RuleDraft, RuleSummary, SkillDiffSides, SkillPage, SyncIdleState, SyncMode,
    SyncSettingsView, TextClipboard, WebDavTier,
};
use credentials::SystemCredentials;
use git_backend::SystemGit;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::SystemTime;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use webdav_backend::HttpWebDav;

struct AppSyncState {
    idle: Mutex<SyncIdleState>,
}

fn local_time_label() -> String {
    chrono::Local::now()
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

fn open_paths() -> Result<OpenPaths, String> {
    let config_dir = dirs::config_dir()
        .ok_or_else(|| "could not resolve config directory".to_string())?
        .join("AgentTools");

    let program_dir = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or_else(|| "executable has no parent directory".to_string())?
        .to_path_buf();

    Ok(OpenPaths {
        config_dir,
        program_dir,
    })
}

fn home_dir() -> Result<PathBuf, String> {
    dirs::home_dir().ok_or_else(|| "could not resolve home directory".to_string())
}

fn mark_library_saved(state: &AppSyncState) {
    if let Ok(mut idle) = state.idle.lock() {
        core_note_library_saved(&mut idle, SystemTime::now());
    }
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
fn open_app() -> Result<OpenedApp, String> {
    let paths = open_paths()?;
    let mut opened = core_open_app(&paths).map_err(|e| e.to_string())?;
    let creds = SystemCredentials::new();
    let settings = core_read_sync_settings(&paths, &creds).map_err(|e| e.to_string())?;
    if settings.mode == SyncMode::Git {
        let mut git = SystemGit::new();
        let outcome = core_reconcile_git_on_open(&paths, &mut git, &local_time_label())
            .map_err(|e| e.to_string())?;
        opened.sync_status = outcome.status_label();
        opened.sync_message = outcome.explanation;
    } else if settings.mode == SyncMode::Webdav {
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
fn save_prompt(state: State<'_, AppSyncState>, draft: PromptDraft) -> Result<PromptSummary, String> {
    let saved = core_save_prompt(&open_paths()?, draft).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(saved)
}

#[tauri::command]
fn read_prompt(file_name: String) -> Result<PromptDocument, String> {
    core_read_prompt(&open_paths()?, file_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_prompts(category: String, query: String) -> Result<PromptList, String> {
    core_list_prompts(&open_paths()?, &category, &query).map_err(|e| e.to_string())
}

struct SystemClipboard;

impl TextClipboard for SystemClipboard {
    fn set_text(&mut self, text: &str) -> Result<(), String> {
        let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
        clipboard.set_text(text.to_string()).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn copy_prompt(file_name: String) -> Result<String, String> {
    let mut clipboard = SystemClipboard;
    core_copy_prompt(&open_paths()?, &file_name, &mut clipboard).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_preset_offers() -> Result<Vec<PresetOffer>, String> {
    Ok(core_preset_offers(&home_dir()?))
}

#[tauri::command]
fn register_agent(registration: AgentRegistration) -> Result<(), String> {
    core_register_agent(&open_paths()?, registration).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_skills(name_query: String) -> Result<SkillPage, String> {
    core_scan_skills(&open_paths()?, &home_dir()?, &name_query).map_err(|e| e.to_string())
}

#[tauri::command]
fn import_skill(
    state: State<'_, AppSyncState>,
    slot_path: String,
    skill_name: String,
    agent_ids: Vec<String>,
) -> Result<(), String> {
    core_import_skill(&open_paths()?, &slot_path, &skill_name, &agent_ids)
        .map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(())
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
fn install_skill(slot_path: String, skill_name: String) -> Result<(), String> {
    core_install_skill(&open_paths()?, &slot_path, &skill_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_skill_diff_files(slot_path: String, skill_name: String) -> Result<Vec<String>, String> {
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
fn overwrite_from_library(slot_path: String, skill_name: String) -> Result<(), String> {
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
fn migrate_skills(
    source_slot: String,
    skill_names: Vec<String>,
    target_slot: String,
) -> Result<CopySkillsResult, String> {
    core_migrate_skills(&open_paths()?, &source_slot, &skill_names, &target_slot)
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
fn list_rules() -> Result<Vec<RuleSummary>, String> {
    core_list_rules(&open_paths()?).map_err(|e| e.to_string())
}

#[tauri::command]
fn search_rules(query: String) -> Result<Vec<RuleSummary>, String> {
    core_search_rules(&open_paths()?, &query).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_rule(state: State<'_, AppSyncState>, draft: RuleDraft) -> Result<RuleSummary, String> {
    let saved = core_save_rule(&open_paths()?, draft).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(saved)
}

#[tauri::command]
fn read_rule(file_name: String) -> Result<RuleDocument, String> {
    core_read_rule(&open_paths()?, file_name).map_err(|e| e.to_string())
}

#[tauri::command]
fn copy_rule(file_name: String) -> Result<String, String> {
    let mut clipboard = SystemClipboard;
    core_copy_rule(&open_paths()?, &file_name, &mut clipboard).map_err(|e| e.to_string())
}

#[tauri::command]
fn move_prompt_to_rule(
    state: State<'_, AppSyncState>,
    file_name: String,
) -> Result<RuleSummary, String> {
    let saved = core_move_prompt_to_rule(&open_paths()?, file_name).map_err(|e| e.to_string())?;
    mark_library_saved(&state);
    Ok(saved)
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

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ManualSyncResult {
    status_label: String,
    message: Option<String>,
}

/// Manual sync uses the same reconcile as opening the app. Off never touches the network.
#[tauri::command]
fn sync_now() -> Result<ManualSyncResult, String> {
    let paths = open_paths()?;
    let creds = SystemCredentials::new();
    let settings = core_read_sync_settings(&paths, &creds).map_err(|e| e.to_string())?;
    match settings.mode {
        SyncMode::Off => Ok(ManualSyncResult {
            status_label: settings.status_label,
            message: None,
        }),
        SyncMode::Git => {
            let mut git = SystemGit::new();
            let outcome = core_reconcile_git_on_open(&paths, &mut git, &local_time_label())
                .map_err(|e| e.to_string())?;
            Ok(ManualSyncResult {
                status_label: outcome.status_label(),
                message: outcome.explanation,
            })
        }
        SyncMode::Webdav => {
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
fn run_due_sync(state: State<'_, AppSyncState>) -> Result<String, String> {
    let mut idle = state.idle.lock().map_err(|e| e.to_string())?;
    let mut git = SystemGit::new();
    let paths = open_paths()?;
    let creds = SystemCredentials::new();
    let mut remote = webdav_remote_for(&paths, &creds).unwrap_or_else(|_| {
        HttpWebDav::new(String::new(), String::new(), String::new())
    });
    let outcome = core_run_due_sync(
        &paths,
        &mut idle,
        SystemTime::now(),
        &local_time_label(),
        &mut git,
        &mut remote,
        &creds,
    )
    .map_err(|e| e.to_string())?;
    if let Some(msg) = outcome.explanation {
        return Err(msg);
    }
    Ok(outcome.status_label())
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

/// Apply the use-case decision: show the existing window and ask the UI for the prompts page.
fn focus_existing_prompts(app: &AppHandle) {
    let decision = activation_focus_prompts();
    if decision.focus_existing_window {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    let _ = app.emit("focus-prompts", &decision);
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

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("AgentTools")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => focus_existing_prompts(app),
            "quit" => {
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
                focus_existing_prompts(tray.app_handle());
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
            focus_existing_prompts(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        focus_existing_prompts(app);
                    }
                })
                .build(),
        )
        .manage(AppSyncState {
            idle: Mutex::new(SyncIdleState::default()),
        })
        .setup(|app| {
            setup_tray(app.handle())?;
            // Register only when the profile already has a non-empty hotkey.
            if let Ok(paths) = open_paths() {
                if let Ok(hotkey) = core_read_hotkey(&paths) {
                    let _ = reregister_global_hotkey(app.handle(), &hotkey);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Hide to tray; only the tray 「退出」 ends the process.
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_app,
            save_prompt,
            read_prompt,
            list_prompts,
            copy_prompt,
            list_preset_offers,
            register_agent,
            scan_skills,
            import_skill,
            set_expected_install,
            install_skill,
            list_skill_diff_files,
            read_skill_diff_file,
            overwrite_from_library,
            adopt_from_slot,
            copy_skills,
            copy_skills_overwrite,
            migrate_skills,
            list_skill_copy_diff_files,
            read_skill_copy_diff_file,
            preview_delete_slot_skills,
            delete_slot_skills,
            list_rules,
            search_rules,
            save_rule,
            read_rule,
            copy_rule,
            move_prompt_to_rule,
            read_sync_settings,
            set_sync_mode,
            save_webdav_settings,
            sync_now,
            run_due_sync,
            read_hotkey,
            set_hotkey
        ])
        .run(tauri::generate_context!())
        .expect("error while running AgentTools");
}
