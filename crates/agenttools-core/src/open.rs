use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use thiserror::Error;

use crate::profile::{MachineProfile, SyncMode};
use crate::sync::SyncStatus;

/// Paths injected by tests or filled by the Tauri adapter for production.
pub struct OpenPaths {
    /// Machine profile (not synced). Production: `%APPDATA%/AgentTools`.
    pub config_dir: PathBuf,
    /// Directory that contains `agenttools.exe` (the program package folder).
    pub program_dir: PathBuf,
    /// Default library when profile has no path yet.
    /// Production: `<exe_dir>/data` (same folder as the exe; good for Jianguoyun sync).
    pub default_library_dir: PathBuf,
}

impl OpenPaths {
    /// Library defaults to `<program_dir>/data` (next to the exe).
    pub fn new(config_dir: PathBuf, program_dir: PathBuf) -> Self {
        let default_library_dir = program_dir.join("data");
        Self {
            config_dir,
            program_dir,
            default_library_dir,
        }
    }

    /// Production portable package: library next to the exe (synced with the package folder).
    ///
    /// ```text
    /// Jianguoyun/MyBox/AgentTools/
    ///   agenttools.exe
    ///   data/                 ← default library
    /// ```
    ///
    /// Machine profile stays in `%APPDATA%\AgentTools\` (not in this folder).
    pub fn portable_package(config_dir: PathBuf, program_dir: PathBuf) -> Self {
        Self::new(config_dir, program_dir)
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedApp {
    pub window_title: String,
    pub page: String,
    pub machine_name: String,
    pub library_path: String,
    /// Skill directories under the profile library (`skills/<name>/SKILL.md`).
    pub library_skill_count: u32,
    /// `<exe_dir>/data`, whether or not it is the profile library.
    pub portable_library_path: String,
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
    #[error("skill error: {0}")]
    Skill(String),
    #[error("mcp error: {0}")]
    Mcp(String),
    #[error("sync network error: {0}")]
    SyncNetwork(String),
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
        let library = &paths.default_library_dir;
        fs::create_dir_all(library)?;
        let absolute = canonicalize_or_absolute(library)?;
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

    scrub_retired_artifacts(Path::new(&profile.library_path), &paths.config_dir);

    Ok(Prepared {
        machine_name: profile.machine_name,
        library_path: profile.library_path,
        sync_mode: profile.sync_mode,
    })
}

/// Drop retired prompts/rules artifacts from library and local profile.
fn scrub_retired_artifacts(library: &Path, config_dir: &Path) {
    let _ = fs::remove_dir_all(library.join("prompts"));
    let _ = fs::remove_dir_all(library.join("rules"));
    let _ = fs::remove_file(library.join("prompt-counts.toml"));
    let _ = fs::remove_file(config_dir.join("search-index.sqlite"));
}

/// Rename this machine in the local profile. Expected-install machine lists are not rewritten.
pub fn set_machine_name(paths: &OpenPaths, machine_name: &str) -> Result<String, OpenError> {
    let _ = prepare(paths)?;
    let name = machine_name.trim();
    if name.is_empty() {
        return Err(OpenError::ProfileWrite("机器名不能为空".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    profile.machine_name = name.to_string();
    save_profile(&paths.config_dir, &profile)?;
    Ok(profile.machine_name)
}

/// Idempotent open: ensure config + library dirs, fill missing profile fields.
pub fn open_app(paths: &OpenPaths) -> Result<OpenedApp, OpenError> {
    let prepared = prepare(paths)?;
    let sync_status = match prepared.sync_mode {
        SyncMode::Off => SyncStatus::Off,
        SyncMode::Git | SyncMode::Webdav => SyncStatus::Offline,
    }
    .label();

    let place = library_place(paths)?;
    Ok(OpenedApp {
        window_title: "AgentTools".to_string(),
        page: "skills".to_string(),
        machine_name: prepared.machine_name,
        library_path: place.library_path,
        library_skill_count: place.library_skill_count,
        portable_library_path: place.portable_library_path,
        sync_status,
        sync_message: None,
    })
}

/// Current library and the default folder next to the executable.
/// Does not create the portable directory and does not move skill files.
pub fn library_place(paths: &OpenPaths) -> Result<OpenedLibraryPlace, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library_raw = if profile.library_path.trim().is_empty() {
        paths.default_library_dir.clone()
    } else {
        PathBuf::from(&profile.library_path)
    };
    let library_path = canonical_display(&library_raw)?;
    let portable_path = canonical_display(&paths.default_library_dir)?;
    Ok(OpenedLibraryPlace {
        library_path: library_path.clone(),
        library_skill_count: library_skill_count(Path::new(&library_path))?,
        portable_library_path: portable_path,
    })
}

/// Point the machine profile at `raw`. Creates the directory when missing.
/// Does not copy or delete the previous library.
pub fn set_library_path(paths: &OpenPaths, raw: &str) -> Result<OpenedLibraryPlace, OpenError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(OpenError::ProfileWrite("请选择库文件夹".into()));
    }
    let directory = PathBuf::from(trimmed);
    fs::create_dir_all(&directory)?;
    let absolute = canonical_display(&directory)?;
    let mut profile = load_profile(&paths.config_dir)?;
    profile.library_path = absolute;
    save_profile(&paths.config_dir, &profile)?;
    library_place(paths)
}

/// Fields the window needs to show which folder the library count comes from.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedLibraryPlace {
    pub library_path: String,
    pub library_skill_count: u32,
    pub portable_library_path: String,
}

fn library_skill_count(library: &Path) -> Result<u32, OpenError> {
    Ok(crate::skill::list_library_skill_names(library)?.len() as u32)
}

/// Cheap fingerprint of what the Skill and MCP lists are built from.
///
/// Changes when a library skill appears or disappears, an Agent or MCP client is
/// registered, or a slot / client config changes. It does not hash skill bodies.
pub fn catalog_stamp(paths: &OpenPaths) -> Result<String, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = if profile.library_path.trim().is_empty() {
        paths.default_library_dir.clone()
    } else {
        PathBuf::from(&profile.library_path)
    };
    let mut out = String::new();
    out.push_str("library ");
    out.push_str(&library.to_string_lossy());
    out.push('\n');
    stamp_skill_dirs(&mut out, &library.join("skills"));
    stamp_file(&mut out, &library.join("expected-install.toml"));
    stamp_file(&mut out, &library.join("skill-meta.toml"));
    stamp_mcp_files(&mut out, &library.join("mcp"));
    for agent in &profile.agents {
        out.push_str("agent ");
        out.push_str(&agent.id);
        out.push(' ');
        out.push_str(&agent.display_name);
        out.push('\n');
        for slot in &agent.slots {
            out.push_str("slot ");
            out.push_str(&slot.path);
            out.push(' ');
            out.push_str(if slot.writable { "rw" } else { "ro" });
            out.push('\n');
            stamp_skill_dirs(&mut out, Path::new(&slot.path));
        }
    }
    for client in &profile.mcp_clients {
        out.push_str("mcp ");
        out.push_str(&client.id);
        out.push(' ');
        out.push_str(&client.display_name);
        out.push(' ');
        out.push_str(&client.config_path);
        out.push(' ');
        out.push_str(&client.format);
        out.push('\n');
        stamp_file(&mut out, Path::new(&client.config_path));
    }
    Ok(out)
}

fn stamp_skill_dirs(out: &mut String, dir: &Path) {
    out.push_str("skills ");
    out.push_str(&dir.to_string_lossy());
    out.push('\n');
    let mut rows = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let skill_md = path.join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        let (modified, len) = file_mtime_len(&skill_md);
        let (dir_modified, _) = file_mtime_len(&path);
        rows.push(format!("{name}\t{modified}\t{len}\t{dir_modified}"));
    }
    rows.sort();
    for row in rows {
        out.push_str(&row);
        out.push('\n');
    }
}

fn stamp_mcp_files(out: &mut String, dir: &Path) {
    out.push_str("mcpdir ");
    out.push_str(&dir.to_string_lossy());
    out.push('\n');
    let mut rows = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.ends_with(".json") {
            continue;
        }
        let (modified, len) = file_mtime_len(&path);
        rows.push(format!("{name}\t{modified}\t{len}"));
    }
    rows.sort();
    for row in rows {
        out.push_str(&row);
        out.push('\n');
    }
}

fn stamp_file(out: &mut String, path: &Path) {
    out.push_str("file ");
    out.push_str(&path.to_string_lossy());
    out.push(' ');
    if path.is_file() {
        let (modified, len) = file_mtime_len(path);
        out.push_str(&modified.to_string());
        out.push(' ');
        out.push_str(&len.to_string());
    } else {
        out.push_str("missing");
    }
    out.push('\n');
}

fn file_mtime_len(path: &Path) -> (u64, u64) {
    let Ok(meta) = fs::metadata(path) else {
        return (0, 0);
    };
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    (modified, meta.len())
}

fn canonical_display(path: &Path) -> Result<String, OpenError> {
    Ok(canonicalize_or_absolute(path)?.to_string_lossy().into_owned())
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
    atomic_write(path, text.as_bytes())?;
    Ok(())
}

/// Write `bytes` via a same-directory temp file, then rename over `path`.
/// A crash while writing leaves the previous target file intact.
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = path.file_name().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "atomic_write: path has no file name",
        )
    })?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = parent.join(format!(
        ".{}.{stamp}.tmp",
        file_name.to_string_lossy()
    ));
    if let Err(e) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

pub fn library_path(paths: &OpenPaths) -> Result<PathBuf, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    if profile.library_path.trim().is_empty() {
        Ok(paths.default_library_dir.clone())
    } else {
        Ok(PathBuf::from(profile.library_path))
    }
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
/// `\\?\C:\foo` → `C:\foo`; `\\?\UNC\server\share` → `\\server\share`.
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        if let Some(unc) = rest.strip_prefix(r"UNC\") {
            PathBuf::from(format!(r"\\{unc}"))
        } else {
            PathBuf::from(rest)
        }
    } else {
        path
    }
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
        assert!(!library.join("prompts").exists());
        assert!(!library.join("rules").exists());
        assert!(!library.join(".git").exists());
        assert!(!program_dir.join(".git").exists());
        let _ = program_dir;
    }

    #[test]
    fn first_open_creates_default_library_and_profile() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());

        let opened = open_app(&paths).unwrap();

        let expected_library = program.path().join("data");
        assert!(expected_library.is_dir());
        let expected_abs = canonicalize_or_absolute(&expected_library).unwrap();
        assert_eq!(opened.library_path, expected_abs.to_string_lossy());
        assert_eq!(opened.machine_name, expected_machine_name());
        assert_eq!(opened.page, "skills");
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
    fn portable_package_defaults_library_next_to_exe() {
        let config = tempfile::tempdir().unwrap();
        let package = tempfile::tempdir().unwrap();
        let paths = OpenPaths::portable_package(
            config.path().to_path_buf(),
            package.path().to_path_buf(),
        );

        let opened = open_app(&paths).unwrap();
        let expected = package.path().join("data");
        assert!(expected.is_dir());
        let expected_abs = canonicalize_or_absolute(&expected).unwrap();
        assert_eq!(opened.library_path, expected_abs.to_string_lossy());
    }

    #[test]
    fn second_open_keeps_same_library_and_machine() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());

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
    fn set_machine_name_updates_profile_only() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        open_app(&paths).unwrap();
        let saved = set_machine_name(&paths, "  desk-2  ").unwrap();
        assert_eq!(saved, "desk-2");
        let opened = open_app(&paths).unwrap();
        assert_eq!(opened.machine_name, "desk-2");
        assert!(set_machine_name(&paths, "   ").is_err());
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

        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let opened = open_app(&paths).unwrap();

        assert_eq!(opened.machine_name, "custom-box");
        let expected = canonicalize_or_absolute(custom_library.path()).unwrap();
        assert_eq!(opened.library_path, expected.to_string_lossy());
        assert_eq!(opened.library_skill_count, 0);
        assert!(!program.path().join("data").exists());
        assert_no_network_or_git_or_counts(custom_library.path(), program.path());
    }

    #[test]
    fn set_library_path_points_at_the_new_folder_without_moving_skills() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let current = tempfile::tempdir().unwrap();
        let skill = current.path().join("skills").join("alpha");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "# alpha\n").unwrap();

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: current.path().to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        write_profile(&config.path().join("profile.toml"), &profile).unwrap();

        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let opened = open_app(&paths).unwrap();
        assert_eq!(opened.library_skill_count, 1);
        assert!(!program.path().join("data").exists());

        let switched = set_library_path(&paths, &program.path().join("data").to_string_lossy()).unwrap();
        assert_eq!(switched.library_skill_count, 0);
        assert!(program.path().join("data").is_dir());
        assert!(!program.path().join("data").join("skills").exists());
        assert!(skill.join("SKILL.md").is_file());

        let empty = tempfile::tempdir().unwrap();
        let moved = set_library_path(&paths, &empty.path().to_string_lossy()).unwrap();
        assert_eq!(moved.library_skill_count, 0);
        assert!(skill.join("SKILL.md").is_file());
        assert!(!empty.path().join("skills").exists());
    }

    #[test]
    fn catalog_stamp_changes_when_a_skill_or_agent_appears() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        open_app(&paths).unwrap();
        let before = catalog_stamp(&paths).unwrap();

        let skill = program.path().join("data").join("skills").join("later");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "# later\n").unwrap();
        let with_skill = catalog_stamp(&paths).unwrap();
        assert_ne!(before, with_skill);

        let mut profile = read_or_default_profile(&config.path().join("profile.toml"))
            .unwrap()
            .0;
        profile.agents.push(crate::profile::RegisteredAgent {
            id: "general".into(),
            display_name: "通用 Agent".into(),
            slots: vec![crate::profile::RegisteredSlot {
                path: program.path().join("slot").to_string_lossy().into_owned(),
                writable: true,
            }],
            also_reads: None,
        });
        write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let with_agent = catalog_stamp(&paths).unwrap();
        assert_ne!(with_skill, with_agent);
    }

    #[test]
    fn strip_windows_verbatim_drive_and_unc() {
        assert_eq!(
            strip_windows_verbatim(PathBuf::from(r"\\?\C:\foo\bar")),
            PathBuf::from(r"C:\foo\bar")
        );
        assert_eq!(
            strip_windows_verbatim(PathBuf::from(r"\\?\UNC\server\share\dir")),
            PathBuf::from(r"\\server\share\dir")
        );
        assert_eq!(
            strip_windows_verbatim(PathBuf::from(r"C:\already\normal")),
            PathBuf::from(r"C:\already\normal")
        );
    }

    #[test]
    fn open_scrubs_retired_prompt_and_rule_artifacts() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let opened = open_app(&paths).unwrap();
        let library = PathBuf::from(&opened.library_path);
        fs::create_dir_all(library.join("prompts")).unwrap();
        fs::write(library.join("prompts").join("old.md"), "x\n").unwrap();
        fs::create_dir_all(library.join("rules")).unwrap();
        fs::write(library.join("rules").join("old.md"), "y\n").unwrap();
        fs::write(library.join("prompt-counts.toml"), "\"old.md\" = 1\n").unwrap();
        fs::write(paths.config_dir.join("search-index.sqlite"), b"sqlite").unwrap();

        let again = open_app(&paths).unwrap();
        assert_eq!(again.page, "skills");
        assert!(!library.join("prompts").exists());
        assert!(!library.join("rules").exists());
        assert!(!library.join("prompt-counts.toml").exists());
        assert!(!paths.config_dir.join("search-index.sqlite").exists());
    }
}
