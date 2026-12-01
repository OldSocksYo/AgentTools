//! Real Git adapter for the shell. Calls the machine `git` binary and relies on
//! the system credential helper. Never writes `user.name` / `user.email`.

use agenttools_core::{CountsTriple, GitBackend, PullOutcome};
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct SystemGit {
    config_write_requested: bool,
}

impl SystemGit {
    pub fn new() -> Self {
        Self {
            config_write_requested: false,
        }
    }

    fn git(library: &Path, args: &[&str]) -> Result<std::process::Output, String> {
        Command::new("git")
            .args(["-C"])
            .arg(library)
            .args(args)
            .output()
            .map_err(|e| format!("failed to run git: {e}"))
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
        let output = Command::new("git")
            .args(["config", "--get", key])
            .output()
            .map_err(|e| format!("failed to run git config: {e}"))?;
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

    fn show_file(library: &Path, rev_path: &str) -> Result<Option<String>, String> {
        let output = Self::git(library, &["show", rev_path])?;
        if output.status.success() {
            Ok(Some(
                String::from_utf8_lossy(&output.stdout).to_string(),
            ))
        } else {
            Ok(None)
        }
    }
}

impl Default for SystemGit {
    fn default() -> Self {
        Self::new()
    }
}

impl GitBackend for SystemGit {
    fn is_repository(&self, library: &Path) -> Result<bool, String> {
        let output = Self::git(library, &["rev-parse", "--is-inside-work-tree"])?;
        Ok(output.status.success()
            && String::from_utf8_lossy(&output.stdout).trim() == "true")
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
        let remotes = Self::git(library, &["remote"])?;
        if !remotes.status.success()
            || String::from_utf8_lossy(&remotes.stdout).trim().is_empty()
        {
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
        let output = Self::git(library, &["rev-list", "--count", "@{upstream}..HEAD"])?;
        if !output.status.success() {
            // No upstream configured — count local commits that exist as unpushed intent.
            // Without a remote, treat as 0 pending remote sends.
            return Ok(0);
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(text.parse::<u32>().unwrap_or(0))
    }

    fn push(&mut self, library: &Path) -> Result<(), String> {
        let remotes = Self::git(library, &["remote"])?;
        if !remotes.status.success()
            || String::from_utf8_lossy(&remotes.stdout).trim().is_empty()
        {
            return Err("no remote configured".to_string());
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

    fn diverged_prompt_counts(&self, library: &Path) -> Result<Option<CountsTriple>, String> {
        // Prefer merge stages when a merge is in progress.
        let stage1 = Self::show_file(library, ":1:prompt-counts.toml")?;
        let stage2 = Self::show_file(library, ":2:prompt-counts.toml")?;
        let stage3 = Self::show_file(library, ":3:prompt-counts.toml")?;
        if let (Some(base), Some(local), Some(remote)) = (stage1, stage2, stage3) {
            return Ok(Some(CountsTriple {
                local,
                remote,
                base,
            }));
        }

        // Otherwise compare HEAD vs upstream against merge-base when both differ.
        let upstream = Self::git_ok(library, &["rev-parse", "--abbrev-ref", "@{upstream}"]);
        let Ok(upstream) = upstream else {
            return Ok(None);
        };
        let merge_base = Self::git_ok(library, &["merge-base", "HEAD", &upstream])?;
        let local = Self::show_file(library, "HEAD:prompt-counts.toml")?
            .unwrap_or_default();
        let remote = Self::show_file(library, &format!("{upstream}:prompt-counts.toml"))?
            .unwrap_or_default();
        let base = Self::show_file(library, &format!("{merge_base}:prompt-counts.toml"))?
            .unwrap_or_default();
        if local == remote {
            return Ok(None);
        }
        if local == base || remote == base {
            // Only one side changed — git content already has the right tip; no additive merge needed.
            return Ok(None);
        }
        Ok(Some(CountsTriple {
            local,
            remote,
            base,
        }))
    }

    fn mark_counts_resolved(&mut self, library: &Path) -> Result<(), String> {
        Self::git_ok(library, &["add", "--", "prompt-counts.toml"]).map(|_| ())
    }

    fn is_online(&self, library: &Path) -> Result<bool, String> {
        let remotes = Self::git(library, &["remote"])?;
        if !remotes.status.success()
            || String::from_utf8_lossy(&remotes.stdout).trim().is_empty()
        {
            // No remote: local-only library is not "offline" for push purposes,
            // but there is nothing to reach — treat as online so status can be 已对齐.
            return Ok(true);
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
