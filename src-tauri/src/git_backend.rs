//! Real Git adapter for the shell. Calls the machine `git` binary and relies on
//! the system credential helper. Never writes `user.name` / `user.email`.

use agenttools_core::{GitBackend, PullOutcome};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Hide the console window that Windows otherwise opens for each `git.exe`.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const GIT_TIMEOUT: Duration = Duration::from_secs(60);

pub struct SystemGit {
    config_write_requested: bool,
}

impl SystemGit {
    pub fn new() -> Self {
        Self {
            config_write_requested: false,
        }
    }

    /// Run `git` with no terminal prompt, a ~60s timeout, and no askpass interaction.
    fn run_git(library: Option<&Path>, args: &[&str]) -> Result<Output, String> {
        let mut cmd = Command::new("git");
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "never");
        if let Some(dir) = library {
            cmd.args(["-C"]).arg(dir);
        }
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to run git: {e}"))?;

        let deadline = Instant::now() + GIT_TIMEOUT;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => {
                    return child
                        .wait_with_output()
                        .map_err(|e| format!("failed to run git: {e}"));
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err("git command timed out".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => return Err(format!("failed to run git: {e}")),
            }
        }
    }

    fn git(library: &Path, args: &[&str]) -> Result<Output, String> {
        Self::run_git(Some(library), args)
    }

    fn git_ok(library: &Path, args: &[&str]) -> Result<String, String> {
        let output = Self::git(library, args)?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            Err(format!(
                "git {} failed: {}",
                args.join(" "),
                String::from_utf8_lossy(&output.stderr).trim()
            ))
        }
    }

    fn config_get(key: &str) -> Result<Option<String>, String> {
        let output = Self::run_git(None, &["config", "--get", key])?;
        if output.status.success() {
            let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if value.is_empty() {
                Ok(None)
            } else {
                Ok(Some(value))
            }
        } else {
            Ok(None)
        }
    }

    /// Origin URL when this directory is its own repository root. Empty otherwise,
    /// including when the path only sits inside a parent work tree.
    pub fn read_origin(library: &Path) -> Result<String, String> {
        if !library.is_dir() {
            return Ok(String::new());
        }
        let git = Self::new();
        if !git.is_repository(library)? {
            return Ok(String::new());
        }
        let output = Self::git(library, &["remote", "get-url", "origin"])?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            Ok(String::new())
        }
    }

    /// Point this library's own `origin` at `url`.
    /// Initializes only when the directory is not inside any repository.
    /// Refuses when it sits inside a parent work tree, so the parent `origin` is left alone.
    pub fn set_origin(library: &Path, url: &str) -> Result<(), String> {
        if !library.is_dir() {
            std::fs::create_dir_all(library).map_err(|e| format!("无法创建库目录：{e}"))?;
        }
        let mut git = Self::new();
        match git.work_tree_root(library)? {
            Some(root) if !same_directory(&root, library) => {
                return Err(format!(
                    "库目录位于另一个 Git 仓库内（{}），不能把远端绑到那个仓库。请先在设置里把库改到该仓库外面的文件夹。",
                    root.display()
                ));
            }
            None => git.init_repository(library)?,
            Some(_) => {}
        }
        let current = Self::git(library, &["remote", "get-url", "origin"])?;
        if current.status.success() {
            Self::git_ok(library, &["remote", "set-url", "origin", url]).map(|_| ())
        } else {
            Self::git_ok(library, &["remote", "add", "origin", url]).map(|_| ())
        }
    }

    fn remotes_empty(library: &Path) -> Result<bool, String> {
        let remotes = Self::git(library, &["remote"])?;
        Ok(!remotes.status.success()
            || String::from_utf8_lossy(&remotes.stdout).trim().is_empty())
    }
}

impl Default for SystemGit {
    fn default() -> Self {
        Self::new()
    }
}

impl GitBackend for SystemGit {
    fn is_repository(&self, library: &Path) -> Result<bool, String> {
        match self.work_tree_root(library)? {
            Some(root) => Ok(same_directory(&root, library)),
            None => Ok(false),
        }
    }

    fn work_tree_root(&self, library: &Path) -> Result<Option<PathBuf>, String> {
        let output = Self::git(library, &["rev-parse", "--show-toplevel"])?;
        if !output.status.success() {
            return Ok(None);
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            Ok(None)
        } else {
            Ok(Some(PathBuf::from(text)))
        }
    }

    fn has_origin(&self, library: &Path) -> Result<bool, String> {
        Ok(!Self::remotes_empty(library)?)
    }

    fn init_repository(&mut self, library: &Path) -> Result<(), String> {
        Self::git_ok(library, &["init"]).map(|_| ())
    }

    fn has_committer_identity(&self) -> Result<bool, String> {
        let name = Self::config_get("user.name")?;
        let email = Self::config_get("user.email")?;
        Ok(name.is_some() && email.is_some())
    }

    fn config_write_requested(&self) -> bool {
        self.config_write_requested
    }

    fn has_uncommitted_changes(&self, library: &Path) -> Result<bool, String> {
        let output = Self::git(library, &["status", "--porcelain"])?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        Ok(!String::from_utf8_lossy(&output.stdout).trim().is_empty())
    }

    fn commit_all(&mut self, library: &Path, message: &str) -> Result<(), String> {
        Self::git_ok(library, &["add", "-A"])?;
        // Only commit when there is something staged / to commit.
        let output = Self::git(library, &["commit", "-m", message])?;
        if output.status.success() {
            return Ok(());
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        if stdout.contains("nothing to commit") || stderr.contains("nothing to commit") {
            return Ok(());
        }
        Err(format!("git commit failed: {}", stderr.trim()))
    }

    fn pull(&mut self, library: &Path) -> Result<PullOutcome, String> {
        // No remote yet → treat as clean local-only repo.
        if Self::remotes_empty(library)? {
            return Ok(PullOutcome::Clean);
        }

        let output = Self::git(library, &["pull", "--no-edit"])?;
        if output.status.success() {
            return Ok(PullOutcome::Clean);
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        let combined = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            stderr
        );
        let conflicted = self.conflict_paths(library)?;
        if !conflicted.is_empty()
            || combined.contains("conflict")
            || combined.contains("Conflict")
            || combined.contains("CONFLICT")
        {
            let paths = if conflicted.is_empty() {
                self.conflict_paths(library)?
            } else {
                conflicted
            };
            return Ok(PullOutcome::Conflict { paths });
        }
        if combined.contains("Could not resolve host")
            || combined.contains("unable to access")
            || combined.contains("Could not read from remote")
            || combined.contains("Network is unreachable")
            || combined.contains("timed out")
            || combined.contains("Failed to connect")
        {
            return Ok(PullOutcome::Offline);
        }
        // Unborn upstream / no tracking branch: local-only is fine.
        if combined.contains("no tracking information")
            || combined.contains("There is no tracking information")
            || combined.contains("does not appear to be a git repository")
        {
            return Ok(PullOutcome::Clean);
        }
        Err(format!("git pull failed: {}", stderr.trim()))
    }

    fn commits_ahead(&self, library: &Path) -> Result<u32, String> {
        if Self::remotes_empty(library)? {
            return Err("未配置远端".to_string());
        }
        let output = Self::git(library, &["rev-list", "--count", "@{upstream}..HEAD"])?;
        if !output.status.success() {
            return Err("没有 upstream".to_string());
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(text.parse::<u32>().unwrap_or(0))
    }

    fn push(&mut self, library: &Path) -> Result<(), String> {
        if Self::remotes_empty(library)? {
            return Err("未配置远端".to_string());
        }
        let output = Self::git(library, &["push"])?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
        }
    }

    fn has_conflicts(&self, library: &Path) -> Result<bool, String> {
        Ok(!self.conflict_paths(library)?.is_empty())
    }

    fn conflict_paths(&self, library: &Path) -> Result<Vec<PathBuf>, String> {
        let output = Self::git(library, &["diff", "--name-only", "--diff-filter=U"])?;
        if !output.status.success() {
            return Ok(Vec::new());
        }
        let text = String::from_utf8_lossy(&output.stdout);
        Ok(text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(PathBuf::from)
            .collect())
    }

    fn is_online(&self, library: &Path) -> Result<bool, String> {
        if Self::remotes_empty(library)? {
            return Err("未配置远端".to_string());
        }
        let output = Self::git(library, &["ls-remote", "--exit-code", "--heads", "origin"])?;
        if output.status.success() {
            return Ok(true);
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("Could not resolve host")
            || stderr.contains("unable to access")
            || stderr.contains("Failed to connect")
            || stderr.contains("timed out")
            || stderr.contains("Network is unreachable")
        {
            return Ok(false);
        }
        // Auth or other remote errors still mean the network path was attempted.
        Ok(true)
    }
}

fn same_directory(a: &Path, b: &Path) -> bool {
    fn norm(path: &Path) -> String {
        path.to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    }
    norm(a) == norm(b)
}
