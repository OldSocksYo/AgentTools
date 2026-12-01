use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use thiserror::Error;

use crate::profile::{MachineProfile, SyncMode};
use crate::sync::SyncStatus;

/// Paths injected by tests or filled by the Tauri adapter for production.
pub struct OpenPaths {
    /// Test: temp dir. Production: `dirs::config_dir()/AgentTools`.
    pub config_dir: PathBuf,
    /// Test: temp dir. Production: parent of `current_exe`.
    pub program_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptSummary {
    pub file_name: String,
    pub title: String,
    pub category: String,
    pub tags: Vec<String>,
    pub copy_count: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedApp {
    pub window_title: String,
    pub page: String,
    pub machine_name: String,
    pub library_path: String,
    pub prompts: Vec<PromptSummary>,
    /// Top-bar sync label from the use case (e.g. 「不同步」). Window must not invent it.
    pub sync_status: String,
    /// Optional sync notice (e.g. missing Git committer identity). Not a top-bar label.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_message: Option<String>,
}

#[derive(Debug, Error)]
pub enum OpenError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("profile parse error: {0}")]
    ProfileParse(String),
    #[error("profile write error: {0}")]
    ProfileWrite(String),
    #[error("invalid prompt file name")]
    InvalidFileName,
    #[error("prompt not found")]
    NotFound,
    #[error("clipboard error: {0}")]
    Clipboard(String),
    #[error("prompt counts error: {0}")]
    Counts(String),
    #[error("search index error: {0}")]
    Index(String),
    #[error("skill error: {0}")]
    Skill(String),
    #[error("sync network error: {0}")]
    SyncNetwork(String),
    #[error("{0}")]
    GitIdentity(String),
    #[error("git sync error: {0}")]
    Git(String),
}

pub(crate) struct Prepared {
    pub machine_name: String,
    pub library_path: String,
    pub sync_mode: SyncMode,
}

/// Ensure config, profile, and the library directory exist. Does not list or scan.
pub(crate) fn prepare(paths: &OpenPaths) -> Result<Prepared, OpenError> {
    fs::create_dir_all(&paths.config_dir)?;

    let profile_path = paths.config_dir.join("profile.toml");
    let (mut profile, profile_existed) = read_or_default_profile(&profile_path)?;

    let mut dirty = false;

    if profile.library_path.trim().is_empty() {
        let library = paths.program_dir.join("data");
        fs::create_dir_all(&library)?;
        let absolute = canonicalize_or_absolute(&library)?;
        profile.library_path = absolute.to_string_lossy().into_owned();
        dirty = true;
    } else {
        let library = PathBuf::from(&profile.library_path);
        if !library.exists() {
            fs::create_dir_all(&library)?;
        }
    }

    if profile.machine_name.trim().is_empty() {
        profile.machine_name = detect_machine_name();
        dirty = true;
    }

    // Only write when creating the file or filling missing fields — never rewrite a
    // complete profile (future keys would be stripped by this older struct).
    if dirty || !profile_existed {
        write_profile(&profile_path, &profile)?;
    }

    Ok(Prepared {
        machine_name: profile.machine_name,
        library_path: profile.library_path,
        sync_mode: profile.sync_mode,
    })
}

/// Idempotent open: ensure config + library dirs, fill missing profile fields, list prompts.
pub fn open_app(paths: &OpenPaths) -> Result<OpenedApp, OpenError> {
    let prepared = prepare(paths)?;
    let prompts = load_prompt_summaries(Path::new(&prepared.library_path))?;
    let sync_status = match prepared.sync_mode {
        SyncMode::Off => SyncStatus::Off,
        SyncMode::Git | SyncMode::Webdav => SyncStatus::Offline,
    }
    .label();

    Ok(OpenedApp {
        window_title: "AgentTools".to_string(),
        page: "prompts".to_string(),
        machine_name: prepared.machine_name,
        library_path: prepared.library_path,
        prompts,
        sync_status,
        sync_message: None,
    })
}

pub(crate) fn read_or_default_profile(path: &Path) -> Result<(MachineProfile, bool), OpenError> {
    if !path.exists() {
        return Ok((MachineProfile::default(), false));
    }
    let text = fs::read_to_string(path)?;
    let profile: MachineProfile =
        toml::from_str(&text).map_err(|e| OpenError::ProfileParse(e.to_string()))?;
    Ok((profile, true))
}

pub(crate) fn write_profile(path: &Path, profile: &MachineProfile) -> Result<(), OpenError> {
    let text =
        toml::to_string_pretty(profile).map_err(|e| OpenError::ProfileWrite(e.to_string()))?;
    fs::write(path, text)?;
    Ok(())
}

pub(crate) fn load_profile(config_dir: &Path) -> Result<MachineProfile, OpenError> {
    let (profile, _) = read_or_default_profile(&config_dir.join("profile.toml"))?;
    Ok(profile)
}

pub(crate) fn save_profile(config_dir: &Path, profile: &MachineProfile) -> Result<(), OpenError> {
    fs::create_dir_all(config_dir)?;
    write_profile(&config_dir.join("profile.toml"), profile)
}

fn detect_machine_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "localhost".to_string())
}

pub(crate) fn canonicalize_or_absolute(path: &Path) -> Result<PathBuf, OpenError> {
    match fs::canonicalize(path) {
        Ok(p) => Ok(strip_windows_verbatim(p)),
        Err(_) => Ok(if path.is_absolute() {
            path.to_path_buf()
        } else {
            std::env::current_dir()?.join(path)
        }),
    }
}

/// `fs::canonicalize` on Windows may prefix `\\?\`; keep a normal absolute path string.
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path
    }
}

pub(crate) fn load_prompt_summaries(library: &Path) -> Result<Vec<PromptSummary>, OpenError> {
    let prompts_dir = library.join("prompts");
    if !prompts_dir.is_dir() {
        return Ok(Vec::new());
    }

    let counts = crate::counts::load_counts(library)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&prompts_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.to_ascii_lowercase().ends_with(".md") {
            continue;
        }
        let raw = fs::read_to_string(&path)?;
        let mut summary = crate::prompt::parse_prompt_text(name, &raw).summary();
        summary.copy_count = crate::counts::count_for(&counts, name);
        entries.push(summary);
    }

    // Highest copy count first; same count → title ascending. Missing key is 0.
    entries.sort_by(|a, b| {
        b.copy_count
            .cmp(&a.copy_count)
            .then_with(|| a.title.cmp(&b.title))
    });
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn expected_machine_name() -> String {
        std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "localhost".to_string())
    }

    fn assert_no_network_or_git_or_counts(library: &Path, program_dir: &Path) {
        assert!(!library.join("prompt-counts.toml").exists());
        assert!(!library.join(".git").exists());
        assert!(!program_dir.join(".git").exists());
        // No network assertion beyond "we did not open sockets" — this use case is local-only.
        let _ = program_dir;
    }

    #[test]
    fn first_open_creates_default_library_and_profile() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };

        let opened = open_app(&paths).unwrap();

        let expected_library = program.path().join("data");
        assert!(expected_library.is_dir());
        let expected_abs = canonicalize_or_absolute(&expected_library).unwrap();
        assert_eq!(opened.library_path, expected_abs.to_string_lossy());
        assert_eq!(opened.machine_name, expected_machine_name());
        assert!(opened.prompts.is_empty());
        assert_eq!(opened.page, "prompts");
        assert_eq!(opened.window_title, "AgentTools");

        let profile_text = fs::read_to_string(config.path().join("profile.toml")).unwrap();
        let profile: MachineProfile = toml::from_str(&profile_text).unwrap();
        assert_eq!(profile.library_path, opened.library_path);
        assert_eq!(profile.machine_name, opened.machine_name);

        // Profile lives in config_dir, never inside the library.
        assert!(!expected_library.join("profile.toml").exists());
        assert_no_network_or_git_or_counts(&expected_library, program.path());
    }

    #[test]
    fn second_open_keeps_same_library_and_machine() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };

        let first = open_app(&paths).unwrap();
        let second = open_app(&paths).unwrap();

        assert_eq!(second.machine_name, first.machine_name);
        assert_eq!(second.library_path, first.library_path);
        assert!(program.path().join("data").is_dir());

        // Still exactly one default library dir; no second sibling library.
        let children: Vec<_> = fs::read_dir(program.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(children.len(), 1);
        assert_eq!(children[0], "data");
        assert_no_network_or_git_or_counts(Path::new(&first.library_path), program.path());
    }

    #[test]
    fn existing_profile_library_and_custom_name_are_respected() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let custom_library = tempfile::tempdir().unwrap();

        let profile = MachineProfile {
            machine_name: "custom-box".to_string(),
            library_path: custom_library.path().to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        write_profile(&config.path().join("profile.toml"), &profile).unwrap();

        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        let opened = open_app(&paths).unwrap();

        assert_eq!(opened.machine_name, "custom-box");
        assert_eq!(opened.library_path, profile.library_path);
        assert!(!program.path().join("data").exists());
        assert!(opened.prompts.is_empty());
        assert_no_network_or_git_or_counts(custom_library.path(), program.path());
    }

    #[test]
    fn lists_md_filename_when_present() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        let opened = open_app(&paths).unwrap();
        let prompts_dir = PathBuf::from(&opened.library_path).join("prompts");
        fs::create_dir_all(&prompts_dir).unwrap();
        fs::write(prompts_dir.join("hello.md"), "body\n").unwrap();

        let again = open_app(&paths).unwrap();
        assert_eq!(again.prompts.len(), 1);
        assert_eq!(again.prompts[0].file_name, "hello.md");
        assert_eq!(again.prompts[0].title, "hello");
        assert_eq!(again.prompts[0].category, "");
        assert!(again.prompts[0].tags.is_empty());
    }
}
