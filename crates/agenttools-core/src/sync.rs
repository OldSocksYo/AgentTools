//! Sync mode, header status, idle delay, Git open/idle reconcile, and WebDAV wiring.
//! Git operations sit behind [`GitBackend`]; WebDAV behind [`crate::webdav::WebDavRemote`].
//! Tests inject fakes — never a real `git` binary or live WebDAV server.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::open::{load_profile, prepare, save_profile, OpenError, OpenPaths};
use crate::profile::{MachineProfile, SyncMode, WebDavTier};
use crate::webdav::{self, CredentialStore, WebDavRemote};

/// Wait after a library save before an idle sync may run.
pub const SYNC_IDLE_DELAY: Duration = Duration::from_secs(30);

/// Header-facing sync status for this machine only.
/// 「有改动」 is intentionally absent — it must never appear in the top bar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncStatus {
    /// 不同步
    Off,
    /// 已对齐
    Aligned,
    /// 待传 N — unpushed commits on this machine
    Pending(u32),
    /// 冲突 — ordinary file conflicts remain; pushes paused
    Conflict,
    /// Selected Git/WebDAV but unreachable / not connected yet.
    Offline,
    /// 因限流暂停 — WebDAV hit 90% of the tier budget or HTTP 503
    RateLimited,
}

impl SyncStatus {
    pub fn label(&self) -> String {
        match self {
            Self::Off => "不同步".to_string(),
            Self::Aligned => "已对齐".to_string(),
            Self::Pending(n) => format!("待传 {}", n),
            Self::Conflict => "冲突".to_string(),
            Self::Offline => "离线".to_string(),
            Self::RateLimited => "因限流暂停".to_string(),
        }
    }
}

/// Map the profile's mode to the status before a Git reconcile runs.
pub fn status_for_profile(profile: &MachineProfile) -> SyncStatus {
    match profile.sync_mode {
        SyncMode::Off => SyncStatus::Off,
        SyncMode::Git | SyncMode::Webdav => SyncStatus::Offline,
    }
}

/// Status string for the top bar (use-case return; the window must not invent it).
#[cfg(test)]
fn sync_status(paths: &OpenPaths) -> Result<String, OpenError> {
    let _ = prepare(paths)?;
    let profile = load_profile(&paths.config_dir)?;
    Ok(status_for_profile(&profile).label())
}

/// Current mode plus the label to show after a change.
/// `webdav_password` is always empty when returned to the UI — never echo secrets.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettingsView {
    pub mode: SyncMode,
    pub status_label: String,
    #[serde(default)]
    pub webdav_url: String,
    #[serde(default)]
    pub webdav_username: String,
    #[serde(default)]
    pub webdav_tier: WebDavTier,
    /// Always empty on read. Clients may submit a new password only via save.
    #[serde(default)]
    pub webdav_password: String,
}

fn settings_view(profile: &MachineProfile, status_label: String) -> SyncSettingsView {
    SyncSettingsView {
        mode: profile.sync_mode,
        status_label,
        webdav_url: profile.webdav_url.clone(),
        webdav_username: profile.webdav_username.clone(),
        webdav_tier: profile.webdav_tier,
        webdav_password: String::new(),
    }
}

/// Read sync settings; can upgrade WebDAV status when conflict copies exist.
pub fn read_sync_settings_with_credentials(
    paths: &OpenPaths,
    _credentials: &dyn CredentialStore,
) -> Result<SyncSettingsView, OpenError> {
    let _ = prepare(paths)?;
    let profile = load_profile(&paths.config_dir)?;
    let mut status = status_for_profile(&profile);
    if profile.sync_mode == SyncMode::Webdav {
        let library = PathBuf::from(&profile.library_path);
        if library.is_dir() {
            status = webdav_status_considering_conflicts(&library, status)?;
        }
    }
    Ok(settings_view(&profile, status.label()))
}

fn webdav_status_considering_conflicts(
    library: &Path,
    otherwise: SyncStatus,
) -> Result<SyncStatus, OpenError> {
    if webdav::library_has_conflict_copies(library)? {
        Ok(SyncStatus::Conflict)
    } else {
        Ok(otherwise)
    }
}

/// Persist exactly one sync mode and return the new top-bar label.
pub fn set_sync_mode(paths: &OpenPaths, mode: SyncMode) -> Result<SyncSettingsView, OpenError> {
    let _ = prepare(paths)?;
    let mut profile = load_profile(&paths.config_dir)?;
    profile.sync_mode = mode;
    save_profile(&paths.config_dir, &profile)?;
    Ok(settings_view(
        &profile,
        status_for_profile(&profile).label(),
    ))
}

/// Remembers when the next idle sync becomes due after a library save.
#[derive(Debug, Default, Clone)]
pub struct SyncIdleState {
    due_at: Option<SystemTime>,
}

impl SyncIdleState {
    pub fn due_at(&self) -> Option<SystemTime> {
        self.due_at
    }
}

/// Record that the library was saved; sync becomes due about 30 seconds later.
pub fn note_library_saved(state: &mut SyncIdleState, now: SystemTime) {
    state.due_at = Some(now + SYNC_IDLE_DELAY);
}

/// Result of a pull through [`GitBackend`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PullOutcome {
    /// Fast-forward or clean merge.
    Clean,
    /// Ordinary file conflicts left in the working tree.
    Conflict { paths: Vec<PathBuf> },
    /// Remote unreachable.
    Offline,
}

/// Git operations behind a trait so tests never call a real `git` binary.
/// The shell's real adapter uses the machine git and system credential helper.
/// Implementations must never write `user.name` / `user.email`.
pub trait GitBackend {
    fn is_repository(&self, library: &Path) -> Result<bool, String>;
    /// Top-level of the work tree that contains `library`, if any.
    /// `Some(library)` means this directory is its own repository root.
    /// `Some(other)` means it only sits inside a parent repository.
    /// `None` means it is not inside a repository.
    ///
    /// Default treats `is_repository` as "this directory is the root".
    fn work_tree_root(&self, library: &Path) -> Result<Option<PathBuf>, String> {
        if self.is_repository(library)? {
            Ok(Some(library.to_path_buf()))
        } else {
            Ok(None)
        }
    }
    /// Whether this library repository has a remote. Default is yes so fakes
    /// that only model a configured repo keep the previous sync path.
    fn has_origin(&self, _library: &Path) -> Result<bool, String> {
        Ok(true)
    }
    fn init_repository(&mut self, library: &Path) -> Result<(), String>;
    /// Read-only check. Must not invent or write committer identity.
    fn has_committer_identity(&self) -> Result<bool, String>;
    /// True if any attempt was made to write user.name / user.email (tests assert false).
    fn config_write_requested(&self) -> bool;
    fn has_uncommitted_changes(&self, library: &Path) -> Result<bool, String>;
    fn commit_all(&mut self, library: &Path, message: &str) -> Result<(), String>;
    fn pull(&mut self, library: &Path) -> Result<PullOutcome, String>;
    fn commits_ahead(&self, library: &Path) -> Result<u32, String>;
    fn push(&mut self, library: &Path) -> Result<(), String>;
    fn has_conflicts(&self, library: &Path) -> Result<bool, String>;
    fn conflict_paths(&self, library: &Path) -> Result<Vec<PathBuf>, String>;
    fn is_online(&self, library: &Path) -> Result<bool, String>;
}

/// Outcome of open reconcile or idle Git sync for this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitSyncOutcome {
    pub status: SyncStatus,
    /// User-facing reason when sync stops (missing identity, push failure, no remote/upstream).
    pub explanation: Option<String>,
    /// Ordinary conflict paths left in the library (openable in the editor).
    pub conflict_paths: Vec<PathBuf>,
}

impl GitSyncOutcome {
    pub fn status_label(&self) -> String {
        self.status.label()
    }
}

fn agenttools_commit_message(local_time_label: &str) -> String {
    format!("AgentTools {}", local_time_label)
}

/// Make sure Git commands will target `library` itself.
///
/// A directory inside another work tree is not initialized and is not committed.
/// A directory outside any repository is `git init`'d. No remote means stop
/// before `add` / `commit` / `pull` / `push`.
fn library_repo_gate(
    library: &Path,
    git: &mut dyn GitBackend,
) -> Result<Option<GitSyncOutcome>, OpenError> {
    match git.work_tree_root(library).map_err(OpenError::Git)? {
        None => {
            git.init_repository(library).map_err(OpenError::Git)?;
        }
        Some(root) if same_dir(&root, library) => {}
        Some(root) => {
            return Ok(Some(GitSyncOutcome {
                status: SyncStatus::Offline,
                explanation: Some(format!(
                    "库目录位于另一个 Git 仓库内（{}）。同步已停止，没有改动那个仓库。请在设置里把库改到该仓库外面的文件夹。",
                    root.display()
                )),
                conflict_paths: Vec::new(),
            }));
        }
    }
    if !git.has_origin(library).map_err(OpenError::Git)? {
        return Ok(Some(GitSyncOutcome {
            status: SyncStatus::Offline,
            explanation: Some(
                "Git 同步需要先在设置里填写远端 URL。未配置前不会提交或推送。".to_string(),
            ),
            conflict_paths: Vec::new(),
        }));
    }
    Ok(None)
}

fn same_dir(a: &Path, b: &Path) -> bool {
    fn norm(path: &Path) -> String {
        path.to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    }
    norm(a) == norm(b)
}

fn missing_identity_message() -> String {
    "未配置 Git 提交者身份（user.name / user.email）。请在本机自行设置后再同步；AgentTools 不会改写 git config。".to_string()
}

fn is_remote_config_error(err: &str) -> bool {
    err.contains("未配置远端") || err.contains("没有 upstream")
}

fn remote_config_outcome(err: String) -> GitSyncOutcome {
    GitSyncOutcome {
        status: SyncStatus::Offline,
        explanation: Some(err),
        conflict_paths: Vec::new(),
    }
}

fn status_after_push_attempt(
    library: &Path,
    git: &dyn GitBackend,
) -> Result<GitSyncOutcome, OpenError> {
    match git.is_online(library) {
        Err(e) if is_remote_config_error(&e) => return Ok(remote_config_outcome(e)),
        Err(e) => return Err(OpenError::Git(e)),
        Ok(false) => {
            return Ok(GitSyncOutcome {
                status: SyncStatus::Offline,
                explanation: None,
                conflict_paths: Vec::new(),
            });
        }
        Ok(true) => {}
    }
    let ahead = match git.commits_ahead(library) {
        Err(e) if is_remote_config_error(&e) => return Ok(remote_config_outcome(e)),
        Err(e) => return Err(OpenError::Git(e)),
        Ok(n) => n,
    };
    Ok(GitSyncOutcome {
        status: if ahead == 0 {
            SyncStatus::Aligned
        } else {
            SyncStatus::Pending(ahead)
        },
        explanation: None,
        conflict_paths: Vec::new(),
    })
}

/// Push when ahead. Failed pushes keep Offline with an explanation the UI surfaces
/// (never quiet offline with `explanation: None`).
fn push_while_ahead(
    library: &Path,
    git: &mut dyn GitBackend,
) -> Result<Option<GitSyncOutcome>, OpenError> {
    let ahead = match git.commits_ahead(library) {
        Err(e) if is_remote_config_error(&e) => return Ok(Some(remote_config_outcome(e))),
        Err(e) => return Err(OpenError::Git(e)),
        Ok(n) => n,
    };
    if ahead == 0 {
        return Ok(None);
    }
    match git.is_online(library) {
        Err(e) if is_remote_config_error(&e) => return Ok(Some(remote_config_outcome(e))),
        Err(e) => return Err(OpenError::Git(e)),
        Ok(false) => {
            return Ok(Some(GitSyncOutcome {
                status: SyncStatus::Offline,
                explanation: None,
                conflict_paths: Vec::new(),
            }));
        }
        Ok(true) => {}
    }
    match git.push(library) {
        Ok(()) => Ok(None),
        Err(e) => Ok(Some(GitSyncOutcome {
            status: SyncStatus::Offline,
            explanation: Some(e),
            conflict_paths: Vec::new(),
        })),
    }
}

/// Shared pull → conflict gate used by open reconcile and idle sync.
/// `Some` means stop with that outcome; `None` means continue.
fn pull_and_collect_conflicts(
    library: &Path,
    git: &mut dyn GitBackend,
) -> Result<Option<GitSyncOutcome>, OpenError> {
    let pull = git.pull(library).map_err(OpenError::Git)?;
    if matches!(pull, PullOutcome::Offline) {
        return Ok(Some(GitSyncOutcome {
            status: SyncStatus::Offline,
            explanation: None,
            conflict_paths: Vec::new(),
        }));
    }

    let conflict_paths = match pull {
        PullOutcome::Conflict { paths } => paths,
        PullOutcome::Clean | PullOutcome::Offline => {
            if git.has_conflicts(library).map_err(OpenError::Git)? {
                git.conflict_paths(library).map_err(OpenError::Git)?
            } else {
                Vec::new()
            }
        }
    };

    if !conflict_paths.is_empty() {
        return Ok(Some(GitSyncOutcome {
            status: SyncStatus::Conflict,
            explanation: None,
            conflict_paths,
        }));
    }
    Ok(None)
}

/// Open reconcile for Git mode: init if needed, commit → pull → push if ahead.
/// Stops with an explanation when committer identity is missing (never writes git config).
pub fn reconcile_git_on_open(
    paths: &OpenPaths,
    git: &mut dyn GitBackend,
    local_time_label: &str,
) -> Result<GitSyncOutcome, OpenError> {
    let prepared = prepare(paths)?;
    if prepared.sync_mode != SyncMode::Git {
        return Ok(GitSyncOutcome {
            status: status_for_profile(&load_profile(&paths.config_dir)?),
            explanation: None,
            conflict_paths: Vec::new(),
        });
    }
    let library = PathBuf::from(&prepared.library_path);
    run_open_reconcile(&library, git, local_time_label)
}

fn run_open_reconcile(
    library: &Path,
    git: &mut dyn GitBackend,
    local_time_label: &str,
) -> Result<GitSyncOutcome, OpenError> {
    if let Some(stopped) = library_repo_gate(library, git)? {
        return Ok(stopped);
    }

    if !git.has_committer_identity().map_err(OpenError::Git)? {
        debug_assert!(
            !git.config_write_requested(),
            "GitBackend must not write committer identity"
        );
        return Ok(GitSyncOutcome {
            status: SyncStatus::Offline,
            explanation: Some(missing_identity_message()),
            conflict_paths: Vec::new(),
        });
    }

    let message = agenttools_commit_message(local_time_label);
    if git
        .has_uncommitted_changes(library)
        .map_err(OpenError::Git)?
    {
        git.commit_all(library, &message).map_err(OpenError::Git)?;
    }

    if let Some(stopped) = pull_and_collect_conflicts(library, git)? {
        return Ok(stopped);
    }

    // Finishing a merge commit may leave the tree dirty.
    if git
        .has_uncommitted_changes(library)
        .map_err(OpenError::Git)?
    {
        git.commit_all(library, &message).map_err(OpenError::Git)?;
    }

    if let Some(stopped) = push_while_ahead(library, git)? {
        return Ok(stopped);
    }

    status_after_push_attempt(library, git)
}

/// Idle Git sync after the ~30s delay: commit → pull → push (same pull path as open).
/// Does not push while ordinary conflicts remain.
pub fn run_git_idle_sync(
    paths: &OpenPaths,
    git: &mut dyn GitBackend,
    local_time_label: &str,
) -> Result<GitSyncOutcome, OpenError> {
    let prepared = prepare(paths)?;
    let library = PathBuf::from(&prepared.library_path);

    if let Some(stopped) = library_repo_gate(&library, git)? {
        return Ok(stopped);
    }

    if !git.has_committer_identity().map_err(OpenError::Git)? {
        return Ok(GitSyncOutcome {
            status: SyncStatus::Offline,
            explanation: Some(missing_identity_message()),
            conflict_paths: Vec::new(),
        });
    }

    if git.has_conflicts(library.as_path()).map_err(OpenError::Git)? {
        let paths = git
            .conflict_paths(library.as_path())
            .map_err(OpenError::Git)?;
        return Ok(GitSyncOutcome {
            status: SyncStatus::Conflict,
            explanation: None,
            conflict_paths: paths,
        });
    }

    let message = agenttools_commit_message(local_time_label);
    if git
        .has_uncommitted_changes(library.as_path())
        .map_err(OpenError::Git)?
    {
        git.commit_all(library.as_path(), &message)
            .map_err(OpenError::Git)?;
    }

    if let Some(stopped) = pull_and_collect_conflicts(library.as_path(), git)? {
        return Ok(stopped);
    }

    // Finishing a merge commit may leave the tree dirty.
    if git
        .has_uncommitted_changes(library.as_path())
        .map_err(OpenError::Git)?
    {
        git.commit_all(library.as_path(), &message)
            .map_err(OpenError::Git)?;
    }

    if let Some(stopped) = push_while_ahead(library.as_path(), git)? {
        return Ok(stopped);
    }

    status_after_push_attempt(library.as_path(), git)
}

/// If the idle delay has elapsed, attempt sync.
/// Off clears the due time and never contacts the network.
/// Git runs commit + pull + push through `git`. WebDAV runs through the injected remote.
pub fn run_due_sync(
    paths: &OpenPaths,
    state: &mut SyncIdleState,
    now: SystemTime,
    local_time_label: &str,
    git: &mut dyn GitBackend,
    webdav: &mut dyn WebDavRemote,
    credentials: &dyn CredentialStore,
) -> Result<GitSyncOutcome, OpenError> {
    let Some(due_at) = state.due_at else {
        let profile = load_profile(&paths.config_dir)?;
        return Ok(GitSyncOutcome {
            status: status_for_profile(&profile),
            explanation: None,
            conflict_paths: Vec::new(),
        });
    };
    if now < due_at {
        let profile = load_profile(&paths.config_dir)?;
        return Ok(GitSyncOutcome {
            status: status_for_profile(&profile),
            explanation: None,
            conflict_paths: Vec::new(),
        });
    }
    state.due_at = None;

    let profile = load_profile(&paths.config_dir)?;
    match profile.sync_mode {
        SyncMode::Off => Ok(GitSyncOutcome {
            status: SyncStatus::Off,
            explanation: None,
            conflict_paths: Vec::new(),
        }),
        SyncMode::Webdav => {
            webdav::run_webdav_sync(paths, webdav, credentials, now, local_time_label)
        }
        SyncMode::Git => run_git_idle_sync(paths, git, local_time_label),
    }
}

/// Open-time WebDAV reconcile (same seam as idle).
pub fn reconcile_webdav_on_open(
    paths: &OpenPaths,
    remote: &mut dyn WebDavRemote,
    credentials: &dyn CredentialStore,
    now: SystemTime,
    local_time_label: &str,
) -> Result<GitSyncOutcome, OpenError> {
    webdav::run_webdav_sync(paths, remote, credentials, now, local_time_label)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open::OpenPaths;
    use crate::profile::SyncMode;
    use crate::webdav::{FakeWebDav, MemoryCredentials};
    use std::collections::VecDeque;
    use std::fs;
    use std::sync::{Arc, Mutex};

    /// In-memory fake remote used by all Git sync tests. Never shells out to `git`.
    #[derive(Debug, Clone)]
    struct FakeGit {
        inner: Arc<Mutex<FakeGitInner>>,
    }

    #[derive(Debug)]
    struct FakeGitInner {
        is_repo: bool,
        has_identity: bool,
        config_write_requested: bool,
        dirty: bool,
        ahead: u32,
        online: bool,
        conflict_paths: Vec<PathBuf>,
        /// When set, the library sits inside this other work tree and is not its own repo.
        foreign_root: Option<PathBuf>,
        has_origin: bool,
        init_count: usize,
        commits: Vec<String>,
        pull_count: usize,
        push_count: usize,
        ops: Vec<&'static str>,
        /// When pull runs, optionally enqueue a conflict outcome.
        pull_outcomes: VecDeque<PullOutcome>,
    }

    impl FakeGit {
        fn new() -> Self {
            Self {
                inner: Arc::new(Mutex::new(FakeGitInner {
                    is_repo: true,
                    has_identity: true,
                    config_write_requested: false,
                    dirty: false,
                    ahead: 0,
                    online: true,
                    conflict_paths: Vec::new(),
                    foreign_root: None,
                    has_origin: true,
                    init_count: 0,
                    commits: Vec::new(),
                    pull_count: 0,
                    push_count: 0,
                    ops: Vec::new(),
                    pull_outcomes: VecDeque::new(),
                })),
            }
        }

        fn with(self, f: impl FnOnce(&mut FakeGitInner)) -> Self {
            f(&mut self.lock());
            self
        }

        fn lock(&self) -> std::sync::MutexGuard<'_, FakeGitInner> {
            self.inner.lock().unwrap()
        }
    }

    impl GitBackend for FakeGit {
        fn is_repository(&self, _library: &Path) -> Result<bool, String> {
            Ok(self.lock().is_repo)
        }

        fn work_tree_root(&self, library: &Path) -> Result<Option<PathBuf>, String> {
            let g = self.lock();
            if let Some(root) = &g.foreign_root {
                return Ok(Some(root.clone()));
            }
            if g.is_repo {
                Ok(Some(library.to_path_buf()))
            } else {
                Ok(None)
            }
        }

        fn has_origin(&self, _library: &Path) -> Result<bool, String> {
            Ok(self.lock().has_origin)
        }

        fn init_repository(&mut self, _library: &Path) -> Result<(), String> {
            let mut g = self.lock();
            g.is_repo = true;
            g.init_count += 1;
            g.ops.push("init");
            Ok(())
        }

        fn has_committer_identity(&self) -> Result<bool, String> {
            Ok(self.lock().has_identity)
        }

        fn config_write_requested(&self) -> bool {
            self.lock().config_write_requested
        }

        fn has_uncommitted_changes(&self, _library: &Path) -> Result<bool, String> {
            Ok(self.lock().dirty)
        }

        fn commit_all(&mut self, _library: &Path, message: &str) -> Result<(), String> {
            let mut g = self.lock();
            g.commits.push(message.to_string());
            g.dirty = false;
            g.ahead = g.ahead.saturating_add(1);
            g.ops.push("commit");
            Ok(())
        }

        fn pull(&mut self, library: &Path) -> Result<PullOutcome, String> {
            let mut g = self.lock();
            g.pull_count += 1;
            g.ops.push("pull");
            if !g.online {
                return Ok(PullOutcome::Offline);
            }
            if let Some(outcome) = g.pull_outcomes.pop_front() {
                if let PullOutcome::Conflict { ref paths } = outcome {
                    g.conflict_paths = paths.clone();
                    for path in paths {
                        let abs = if path.is_absolute() {
                            path.clone()
                        } else {
                            library.join(path)
                        };
                        if let Some(parent) = abs.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        let _ = fs::write(
                            &abs,
                            "<<<<<<<\nlocal\n=======\nremote\n>>>>>>>\n",
                        );
                    }
                }
                return Ok(outcome);
            }
            Ok(PullOutcome::Clean)
        }

        fn commits_ahead(&self, _library: &Path) -> Result<u32, String> {
            Ok(self.lock().ahead)
        }

        fn push(&mut self, _library: &Path) -> Result<(), String> {
            let mut g = self.lock();
            if !g.online {
                return Err("offline".to_string());
            }
            if !g.conflict_paths.is_empty() {
                return Err("conflicts".to_string());
            }
            g.push_count += 1;
            g.ahead = 0;
            g.ops.push("push");
            Ok(())
        }

        fn has_conflicts(&self, _library: &Path) -> Result<bool, String> {
            Ok(!self.lock().conflict_paths.is_empty())
        }

        fn conflict_paths(&self, _library: &Path) -> Result<Vec<PathBuf>, String> {
            Ok(self.lock().conflict_paths.clone())
        }

        fn is_online(&self, _library: &Path) -> Result<bool, String> {
            Ok(self.lock().online)
        }
    }

    fn temp_paths() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        (config, program, paths)
    }

    fn library_of(paths: &OpenPaths) -> PathBuf {
        let opened = crate::open_app(paths).unwrap();
        PathBuf::from(opened.library_path)
    }

    #[test]
    fn default_and_off_status_is_bu_tong_bu() {
        let (_c, _p, paths) = temp_paths();
        let opened = crate::open_app(&paths).unwrap();
        assert_eq!(opened.sync_status, "不同步");
        assert_eq!(sync_status(&paths).unwrap(), "不同步");

        let view = set_sync_mode(&paths, SyncMode::Off).unwrap();
        assert_eq!(view.mode, SyncMode::Off);
        assert_eq!(view.status_label, "不同步");
        assert_eq!(sync_status(&paths).unwrap(), "不同步");
    }

    #[test]
    fn off_mode_does_not_touch_git_after_idle_delay() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Off).unwrap();

        let mut state = SyncIdleState::default();
        let saved_at = SystemTime::UNIX_EPOCH;
        note_library_saved(&mut state, saved_at);
        assert_eq!(state.due_at(), Some(saved_at + SYNC_IDLE_DELAY));

        let mut git = FakeGit::new().with(|g| g.dirty = true);
        let mut webdav = FakeWebDav::new();
        let creds = MemoryCredentials::new();
        let after_delay = saved_at + SYNC_IDLE_DELAY + Duration::from_secs(1);
        let outcome = run_due_sync(
            &paths,
            &mut state,
            after_delay,
            "2026-11-28 12:00:00",
            &mut git,
            &mut webdav,
            &creds,
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Off);
        assert_eq!(git.lock().commits.len(), 0);
        assert_eq!(git.lock().push_count, 0);
        assert!(webdav.ops.is_empty());
        assert!(state.due_at().is_none());
    }

    #[test]
    fn git_status_before_reconcile_is_offline_not_you_gai_dong() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        let view = set_sync_mode(&paths, SyncMode::Git).unwrap();
        assert_eq!(view.mode, SyncMode::Git);
        assert_ne!(view.status_label, "不同步");
        assert_ne!(view.status_label, "有改动");
        assert_eq!(view.status_label, "离线");
        assert_eq!(sync_status(&paths).unwrap(), "离线");
    }

    #[test]
    fn profile_holds_exactly_one_mode() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Webdav).unwrap();
        let profile = load_profile(&paths.config_dir).unwrap();
        assert_eq!(profile.sync_mode, SyncMode::Webdav);
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let profile = load_profile(&paths.config_dir).unwrap();
        assert_eq!(profile.sync_mode, SyncMode::Git);
        assert_ne!(profile.sync_mode, SyncMode::Webdav);
        assert_ne!(profile.sync_mode, SyncMode::Off);
    }

    #[test]
    fn missing_sync_mode_key_defaults_to_off() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(config.path()).unwrap();
        std::fs::write(
            config.path().join("profile.toml"),
            "machine_name = \"box\"\nlibrary_path = \"C:/lib\"\n",
        )
        .unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let profile = load_profile(&paths.config_dir).unwrap();
        assert_eq!(profile.sync_mode, SyncMode::Off);
        assert_eq!(status_for_profile(&profile).label(), "不同步");
    }

    #[test]
    fn init_when_not_a_repository() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let mut git = FakeGit::new().with(|g| {
            g.is_repo = false;
            g.dirty = false;
            g.ahead = 0;
        });
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-11-28 12:00:00").unwrap();
        assert_eq!(git.lock().init_count, 1);
        assert!(git.lock().is_repo);
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(outcome.explanation.is_none());
    }

    #[test]
    fn missing_identity_explains_and_never_writes_config() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let mut git = FakeGit::new().with(|g| {
            g.has_identity = false;
            g.dirty = true;
        });
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-11-28 12:00:00").unwrap();
        assert!(outcome.explanation.as_ref().unwrap().contains("user.name"));
        assert!(!git.config_write_requested());
        assert_eq!(git.lock().commits.len(), 0);
        assert_eq!(git.lock().pull_count, 0);
        assert_eq!(git.lock().push_count, 0);
        assert_eq!(outcome.status, SyncStatus::Offline);
    }

    #[test]
    fn open_reconcile_commits_then_pulls_then_pushes() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let mut git = FakeGit::new().with(|g| {
            g.dirty = true;
            g.ahead = 0;
        });
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-11-28 15:30:00").unwrap();
        let g = git.lock();
        assert_eq!(g.ops, ["commit", "pull", "push"]);
        assert!(g.commits[0].starts_with("AgentTools"));
        assert!(g.commits[0].contains("2026-11-28 15:30:00"));
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert_ne!(outcome.status_label(), "有改动");
    }

    #[test]
    fn idle_due_sync_commits_and_pushes() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();

        let mut state = SyncIdleState::default();
        let saved_at = SystemTime::UNIX_EPOCH;
        note_library_saved(&mut state, saved_at);

        let mut git = FakeGit::new().with(|g| {
            g.dirty = true;
            g.ahead = 0;
        });
        let mut webdav = FakeWebDav::new();
        let creds = MemoryCredentials::new();
        let _early = run_due_sync(
            &paths,
            &mut state,
            saved_at + Duration::from_secs(10),
            "2026-11-28 12:00:00",
            &mut git,
            &mut webdav,
            &creds,
        )
        .unwrap();
        assert_eq!(git.lock().commits.len(), 0);

        let outcome = run_due_sync(
            &paths,
            &mut state,
            saved_at + SYNC_IDLE_DELAY,
            "2026-11-28 12:01:00",
            &mut git,
            &mut webdav,
            &creds,
        )
        .unwrap();
        let g = git.lock();
        assert_eq!(g.ops, ["commit", "pull", "push"]);
        assert_eq!(g.commits.len(), 1);
        assert!(g.commits[0].starts_with("AgentTools"));
        assert_eq!(g.pull_count, 1);
        assert_eq!(g.push_count, 1);
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(state.due_at().is_none());
    }

    #[test]
    fn push_failure_is_not_silent_offline() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();

        struct PushFailGit {
            base: FakeGit,
        }
        impl GitBackend for PushFailGit {
            fn is_repository(&self, library: &Path) -> Result<bool, String> {
                self.base.is_repository(library)
            }
            fn init_repository(&mut self, library: &Path) -> Result<(), String> {
                self.base.init_repository(library)
            }
            fn has_committer_identity(&self) -> Result<bool, String> {
                self.base.has_committer_identity()
            }
            fn config_write_requested(&self) -> bool {
                self.base.config_write_requested()
            }
            fn has_uncommitted_changes(&self, library: &Path) -> Result<bool, String> {
                self.base.has_uncommitted_changes(library)
            }
            fn commit_all(&mut self, library: &Path, message: &str) -> Result<(), String> {
                self.base.commit_all(library, message)
            }
            fn pull(&mut self, library: &Path) -> Result<PullOutcome, String> {
                self.base.pull(library)
            }
            fn commits_ahead(&self, _library: &Path) -> Result<u32, String> {
                Ok(1)
            }
            fn push(&mut self, _library: &Path) -> Result<(), String> {
                Err("! [rejected] non-fast-forward".to_string())
            }
            fn has_conflicts(&self, library: &Path) -> Result<bool, String> {
                self.base.has_conflicts(library)
            }
            fn conflict_paths(&self, library: &Path) -> Result<Vec<PathBuf>, String> {
                self.base.conflict_paths(library)
            }
            fn is_online(&self, library: &Path) -> Result<bool, String> {
                self.base.is_online(library)
            }
        }

        let mut git = PushFailGit {
            base: FakeGit::new().with(|g| {
                g.dirty = false;
                g.ahead = 1;
            }),
        };
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-11-28 12:00:00").unwrap();
        assert_eq!(outcome.status, SyncStatus::Offline);
        assert!(
            outcome
                .explanation
                .as_ref()
                .unwrap()
                .contains("non-fast-forward"),
            "{:?}",
            outcome.explanation
        );

        let idle = run_git_idle_sync(&paths, &mut git, "2026-11-28 12:01:00").unwrap();
        assert_eq!(idle.status, SyncStatus::Offline);
        assert!(
            idle.explanation
                .as_ref()
                .unwrap()
                .contains("non-fast-forward"),
            "{:?}",
            idle.explanation
        );
    }

    #[test]
    fn ordinary_conflict_pauses_push_and_leaves_file() {
        let (_c, _p, paths) = temp_paths();
        let library = library_of(&paths);
        set_sync_mode(&paths, SyncMode::Git).unwrap();

        let conflict_rel = PathBuf::from("skills").join("clash").join("SKILL.md");
        let mut git = FakeGit::new().with(|g| {
            g.dirty = false;
            g.ahead = 1;
            g.pull_outcomes
                .push_back(PullOutcome::Conflict {
                    paths: vec![conflict_rel.clone()],
                });
        });

        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-11-28 12:00:00").unwrap();
        assert_eq!(outcome.status, SyncStatus::Conflict);
        assert_eq!(git.lock().push_count, 0);
        let conflict_abs = library.join(&conflict_rel);
        assert!(conflict_abs.is_file());
        assert!(outcome.conflict_paths.iter().any(|p| p == &conflict_rel
            || p.ends_with(&conflict_rel)
            || *p == conflict_abs));

        // Idle sync again must not push while conflicts remain.
        let mut state = SyncIdleState::default();
        note_library_saved(&mut state, SystemTime::UNIX_EPOCH);
        let mut webdav = FakeWebDav::new();
        let creds = MemoryCredentials::new();
        let again = run_due_sync(
            &paths,
            &mut state,
            SystemTime::UNIX_EPOCH + SYNC_IDLE_DELAY,
            "2026-11-28 12:05:00",
            &mut git,
            &mut webdav,
            &creds,
        )
        .unwrap();
        assert_eq!(again.status, SyncStatus::Conflict);
        assert_eq!(git.lock().push_count, 0);
        assert!(conflict_abs.is_file());
    }


    #[test]
    fn offline_status_and_pending_count() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();

        let mut offline = FakeGit::new().with(|g| {
            g.online = false;
            g.dirty = false;
            g.ahead = 2;
        });
        let outcome = reconcile_git_on_open(&paths, &mut offline, "2026-11-28 12:00:00").unwrap();
        assert_eq!(outcome.status, SyncStatus::Offline);
        assert_eq!(outcome.status_label(), "离线");
        assert_ne!(outcome.status_label(), "有改动");

        // Direct status label for pending-send count (this machine only).
        assert_eq!(SyncStatus::Pending(3).label(), "待传 3");
        assert_ne!(SyncStatus::Pending(3).label(), "有改动");

        struct PendingFake {
            base: FakeGit,
            leave_ahead: u32,
        }
        impl GitBackend for PendingFake {
            fn is_repository(&self, library: &Path) -> Result<bool, String> {
                self.base.is_repository(library)
            }
            fn init_repository(&mut self, library: &Path) -> Result<(), String> {
                self.base.init_repository(library)
            }
            fn has_committer_identity(&self) -> Result<bool, String> {
                self.base.has_committer_identity()
            }
            fn config_write_requested(&self) -> bool {
                self.base.config_write_requested()
            }
            fn has_uncommitted_changes(&self, library: &Path) -> Result<bool, String> {
                self.base.has_uncommitted_changes(library)
            }
            fn commit_all(&mut self, library: &Path, message: &str) -> Result<(), String> {
                self.base.commit_all(library, message)
            }
            fn pull(&mut self, library: &Path) -> Result<PullOutcome, String> {
                self.base.pull(library)
            }
            fn commits_ahead(&self, _library: &Path) -> Result<u32, String> {
                Ok(self.leave_ahead)
            }
            fn push(&mut self, _library: &Path) -> Result<(), String> {
                // Pretend push could not upload all commits; ahead remains.
                self.base.lock().ops.push("push");
                self.base.lock().push_count += 1;
                Ok(())
            }
            fn has_conflicts(&self, library: &Path) -> Result<bool, String> {
                self.base.has_conflicts(library)
            }
            fn conflict_paths(&self, library: &Path) -> Result<Vec<PathBuf>, String> {
                self.base.conflict_paths(library)
            }
            fn is_online(&self, library: &Path) -> Result<bool, String> {
                self.base.is_online(library)
            }
        }

        let mut pending_git = PendingFake {
            base: FakeGit::new().with(|g| {
                g.dirty = false;
                g.ahead = 2;
            }),
            leave_ahead: 2,
        };
        let pending_outcome =
            reconcile_git_on_open(&paths, &mut pending_git, "2026-11-28 12:00:00").unwrap();
        assert_eq!(pending_outcome.status, SyncStatus::Pending(2));
        assert_eq!(pending_outcome.status_label(), "待传 2");
    }

    #[test]
    fn library_inside_another_repo_does_not_commit_or_init() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let mut git = FakeGit::new().with(|g| {
            g.dirty = true;
            g.foreign_root = Some(PathBuf::from(r"D:\CodeSpace\AgentTools"));
        });
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-12-06 22:00:00").unwrap();
        {
            let g = git.lock();
            assert_eq!(g.init_count, 0);
            assert!(g.commits.is_empty());
            assert_eq!(g.pull_count, 0);
            assert_eq!(g.push_count, 0);
        }
        assert_eq!(outcome.status, SyncStatus::Offline);
        assert!(outcome.explanation.unwrap().contains("另一个 Git 仓库"));

        let idle = run_git_idle_sync(&paths, &mut git, "2026-12-06 22:01:00").unwrap();
        assert_eq!(git.lock().commits.len(), 0);
        assert!(idle.explanation.unwrap().contains("另一个 Git 仓库"));
    }

    #[test]
    fn git_without_origin_does_not_commit_or_push() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        set_sync_mode(&paths, SyncMode::Git).unwrap();
        let mut git = FakeGit::new().with(|g| {
            g.dirty = true;
            g.has_origin = false;
        });
        let outcome = reconcile_git_on_open(&paths, &mut git, "2026-12-06 22:00:00").unwrap();
        let g = git.lock();
        assert!(g.commits.is_empty());
        assert_eq!(g.pull_count, 0);
        assert_eq!(g.push_count, 0);
        assert!(outcome.explanation.unwrap().contains("远端 URL"));
    }

}
