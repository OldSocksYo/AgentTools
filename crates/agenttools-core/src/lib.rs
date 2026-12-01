//! Use-case surface the window calls. The shell only fills real paths and
//! invokes these functions; it does not scan, hash, or sync on its own.
//!
//! Library layout (subdirs may be absent until a use case writes them):
//! - `{library}/prompts/` — prompt Markdown
//! - `{library}/rules/` — rules
//! - `{library}/skills/` — skill bodies
//! - `{library}/prompt-counts.toml` — copy counts at library root

mod agent;
mod counts;
mod hotkey;
mod open;
mod profile;
mod prompt;
mod rule;
mod search_index;
mod skill;
mod sync;
mod webdav;

pub use agent::{
    preset_offers, register_agent, scan_skills, AgentRegistration, AgentScan, PresetOffer,
    SkillEntry, SkillGroup, SkillPage, SlotScan,
};
pub use skill::{
    adopt_from_slot, copy_skills, copy_skills_overwrite, delete_slot_skills, import_skill,
    install_skill, list_skill_copy_diff_files, list_skill_diff_files, migrate_skills,
    overwrite_from_library, preview_delete_slot_skills, read_skill_copy_diff_file,
    read_skill_diff_file, set_expected_install, CopySkillsResult, DeleteSkillsPreview,
    ExpectedSkill, SkillDiffSides,
};
pub use hotkey::{
    activation_focus_prompts, hotkey_is_recorded, read_hotkey, set_hotkey, FocusExistingPrompts,
};
pub use open::{open_app, OpenError, OpenPaths, OpenedApp, PromptSummary};
pub use profile::{MachineProfile, RegisteredAgent, RegisteredSlot, SyncMode, WebDavTier};
pub use prompt::{
    copy_prompt, list_prompts, read_prompt, save_prompt, PromptDocument, PromptDraft, PromptList,
    TextClipboard,
};
pub use rule::{
    copy_rule, list_rules, move_prompt_to_rule, read_rule, save_rule, search_rules, RuleDocument,
    RuleDraft, RuleSummary,
};
pub use sync::{
    note_library_saved, read_sync_settings, read_sync_settings_with_credentials,
    reconcile_git_on_open, reconcile_webdav_on_open, run_due_sync, run_git_idle_sync,
    set_sync_mode, sync_status, CountsTriple, GitBackend, GitSyncOutcome, PullOutcome,
    SyncIdleState, SyncSettingsView, SyncStatus, SYNC_IDLE_DELAY,
};
pub use webdav::{
    conflict_copy_path, is_conflict_copy_name, library_has_conflict_copies,
    save_webdav_settings, webdav_credential_key, CredentialStore, FakeWebDav, ListPage,
    MemoryCredentials, RemoteBytes, RemoteEntry, WebDavRemote, WebDavRemoteError,
    WEBDAV_PAGE_SIZE,
};
