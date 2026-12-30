//! Use-case surface the window calls. The shell only fills real paths and
//! invokes these functions; it does not scan, hash, or sync on its own.
//!
//! Library layout (subdirs may be absent until a use case writes them):
//! - `{library}/skills/` — skill bodies
//! - `{library}/mcp/` — MCP server bodies (one JSON file per server)

mod agent;
mod dedupe;
mod hotkey;
mod mcp;
mod open;
mod profile;
mod skill;
mod skill_dir;
mod skills_cli;
mod sync;
mod webdav;

pub use agent::{
    add_agent_dir_template, agent_slot_path, apply_upgradable, attach_discovered_skill_slots,
    available_preset_offers, preset_offers, register_agent, remove_agent_dir_template,
    resolved_also_reads, scan_skills,
    set_agent_also_reads, set_skill_dir_templates, skill_dir_template_status, remove_agent_slot,
    seed_existing_agent_presets, unregister_agent, AgentRegistration, AgentScan, DirTemplateScan,
    LibrarySkillRow, PresetOffer, SkillDirTemplateStatus, SkillEntry, SkillGroup, SkillPage, SlotScan,
};
pub use dedupe::{
    cleanup_duplicates, find_skill_duplicates, preview_dedupe_cleanup, DedupeCleanupPreview,
    DedupeKeepChoice, DedupeRemoval, DuplicateGroup, DuplicateLocation,
};
pub use skill::{
    adopt_from_slot, adopt_skills, copy_skills, copy_skills_overwrite, create_blank_skill,
    delete_library_skills, delete_slot_skills, import_all_local_skills, import_skill,
    import_skill_folder, import_skills, install_skill,
    install_skill_to_slots, list_skill_copy_diff_files, list_skill_diff_files,
    load_expected_install, load_skill_meta, migrate_skills, overwrite_from_library,
    preview_delete_library_skills, preview_delete_slot_skills, preview_import_all_local_skills,
    read_skill_copy_diff_file, read_skill_diff_file, read_skill_preview,
    reconcile_expected_to_installed_agents, set_expected_install, set_skill_meta,
    set_skill_starred, set_skills_ignored, skill_meta_for,
    CopySkillsResult, DeleteLibrarySkillsPreview, DeleteSkillsPreview, ExpectedSkill,
    ImportAllLocalItem, ImportAllLocalPreview, ImportAllLocalResult, SkillDiffSides, SkillMeta,
    SkillPreview, SKILL_SCOPE_GLOBAL, SKILL_SCOPE_PROJECT, SKILL_SCOPE_TEMP,
};
pub use skills_cli::{
    apply_library_lock_entry, capture_skill_lock_to_library, check_skill_updates,
    library_lock_entries_path, load_library_lock_entry, lock_file_for_slot, lock_file_for_slot_path,
    merge_skill_lock_from_peer, plan_skill_lock_repair, repair_skill_lock,
    sync_library_lock_entries_from_locks, upgrade_skills, upsert_lock_entries, SkillLockRepairPlan,
    SkillLockRepairResult, SkillUpdateCheck, SkillUpgradeResult, SkillsCli, SkillsCliOutput,
    SystemSkillsCli, LIBRARY_LOCK_ENTRIES_FILE,
};
pub use hotkey::{
    activation_focus_skills, hotkey_is_recorded, read_hotkey, set_hotkey, FocusExistingSkills,
};
pub use mcp::{
    adopt_mcp_from_client, copy_mcp, copy_mcp_overwrite, delete_mcp_from_client,
    delete_mcp_from_client_with_credentials, delete_mcp_from_library,
    delete_mcp_from_library_with_credentials, import_mcp, import_mcp_many, install_mcp,
    install_mcp_many, mcp_preset_offers, mcp_secret_account_key, migrate_mcp,
    overwrite_mcp_from_library, preview_delete_mcp, preview_delete_mcp_from_library, read_mcp_copy_diff,
    read_mcp_diff,
    list_mcp_secret_keys, register_mcp_client, scan_mcp, scan_mcp_with_credentials,
    set_mcp_expected_install, set_mcp_ignored, set_mcp_secrets,
    unregister_mcp_client, CopyMcpResult,
    DeleteLibraryMcpPreview, DeleteMcpPreview, McpClientRegistration, McpClientScan, McpDiffSides,
    McpEntry, McpGroup, McpPage, McpPresetOffer, McpServerBody,
};
pub use open::{
    catalog_stamp, library_path, library_place, open_app, set_library_path, set_machine_name,
    OpenError, OpenPaths, OpenedApp, OpenedLibraryPlace,
};
pub use profile::{
    IgnoredMcp, IgnoredSkill, MachineProfile, RegisteredAgent, RegisteredMcpClient, RegisteredSlot,
    SyncMode, WebDavTier,
};
pub use skill_dir::{
    looks_like_dir_template, resolve_dir_template, resolve_file_template,
    resolve_skill_dir_templates, resolve_unique_file_template, DEFAULT_SKILL_DIR_TEMPLATE,
};
pub use sync::{
    note_library_saved, read_sync_settings_with_credentials, reconcile_git_on_open,
    reconcile_webdav_on_open, run_due_sync, run_git_idle_sync, set_sync_mode, GitBackend,
    GitSyncOutcome, PullOutcome, SyncIdleState, SyncSettingsView, SyncStatus, SYNC_IDLE_DELAY,
};
pub use webdav::{
    conflict_copy_path, is_conflict_copy_name, library_has_conflict_copies,
    list_library_conflict_paths,
    percent_decode_path, save_webdav_settings, webdav_credential_key, CredentialStore,
    FakeWebDav, ListPage, MemoryCredentials, RemoteBytes, RemoteEntry, WebDavRemote,
    WebDavRemoteError, LISTING_INCOMPLETE_MSG, WEBDAV_PAGE_SIZE,
};
