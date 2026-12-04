//! Portable layout: keep machine profile next to the exe, not under %APPDATA%.

use std::fs;
use std::path::{Path, PathBuf};

const LEGACY_CONFIG_FILES: &[&str] = &[
    "profile.toml",
    "webdav-baseline.toml",
    "webdav-queue.toml",
    "webdav-requests.toml",
];

/// Resolve the directory that holds the running `agenttools.exe`.
pub fn program_dir() -> Result<PathBuf, String> {
    std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or_else(|| "executable has no parent directory".to_string())
        .map(|p| p.to_path_buf())
}

/// Portable config lives in `<exe_dir>/config`.
///
/// If that folder has no profile yet but `%APPDATA%\AgentTools\profile.toml` exists,
/// copy the legacy files once so an upgrade to portable does not lose registrations.
pub fn resolve_config_dir(program_dir: &Path) -> Result<PathBuf, String> {
    let portable = program_dir.join("config");
    if portable.join("profile.toml").is_file() {
        return Ok(portable);
    }

    if let Some(legacy) = dirs::config_dir().map(|d| d.join("AgentTools")) {
        if legacy.join("profile.toml").is_file() {
            migrate_legacy_config(&legacy, &portable)?;
        }
    }

    Ok(portable)
}

fn migrate_legacy_config(legacy: &Path, portable: &Path) -> Result<(), String> {
    fs::create_dir_all(portable).map_err(|e| e.to_string())?;
    for name in LEGACY_CONFIG_FILES {
        let from = legacy.join(name);
        if !from.is_file() {
            continue;
        }
        let to = portable.join(name);
        if to.exists() {
            continue;
        }
        fs::copy(&from, &to).map_err(|e| format!("migrate {name}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn resolve_prefers_existing_portable_profile() {
        let root = tempfile::tempdir().unwrap();
        let program = root.path().join("app");
        let portable = program.join("config");
        fs::create_dir_all(&portable).unwrap();
        fs::write(portable.join("profile.toml"), "machine_name = \"p\"\n").unwrap();

        let legacy_root = tempfile::tempdir().unwrap();
        // Even if legacy exists, portable wins when present.
        let _ = legacy_root;

        assert_eq!(resolve_config_dir(&program).unwrap(), portable);
    }

    #[test]
    fn migrate_copies_legacy_profile_once() {
        let root = tempfile::tempdir().unwrap();
        let program = root.path().join("app");
        fs::create_dir_all(&program).unwrap();
        let portable = program.join("config");

        let legacy = root.path().join("legacy");
        fs::create_dir_all(&legacy).unwrap();
        let mut f = fs::File::create(legacy.join("profile.toml")).unwrap();
        writeln!(f, "machine_name = \"old\"").unwrap();
        fs::write(legacy.join("webdav-baseline.toml"), "x = 1\n").unwrap();

        // Simulate resolve without relying on real APPDATA: call migrate directly.
        migrate_legacy_config(&legacy, &portable).unwrap();
        assert!(portable.join("profile.toml").is_file());
        assert!(portable.join("webdav-baseline.toml").is_file());

        // Second migrate must not overwrite.
        fs::write(legacy.join("profile.toml"), "machine_name = \"newer\"\n").unwrap();
        migrate_legacy_config(&legacy, &portable).unwrap();
        let text = fs::read_to_string(portable.join("profile.toml")).unwrap();
        assert!(text.contains("old"));
    }
}
