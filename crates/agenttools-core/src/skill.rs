//! Import a single skill into the library, set expected install, and install into slots.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::open::{canonicalize_or_absolute, load_profile, save_profile, OpenError, OpenPaths};
use crate::profile::MachineProfile;

const EXPECTED_INSTALL_FILE: &str = "expected-install.toml";
const SKILL_META_FILE: &str = "skill-meta.toml";
const SKILL_MD: &str = "SKILL.md";
/// Soft cap so the UI preview stays responsive.
const PREVIEW_MAX_CHARS: usize = 80_000;

/// Library-side use-scope for a skill. Not part of SKILL.md body.
pub const SKILL_SCOPE_GLOBAL: &str = "global";
pub const SKILL_SCOPE_PROJECT: &str = "project";
pub const SKILL_SCOPE_TEMP: &str = "temp";

/// Readable SKILL.md preview for the detail pane. Does not write.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillPreview {
    /// `library` or `slot`.
    pub origin: String,
    pub skill_name: String,
    /// Absolute directory that was read (for tooltip).
    pub dir_path: String,
    pub markdown: String,
    pub truncated: bool,
}

/// Read `SKILL.md` for preview. Prefer slot when `slot_path` is set and the skill
/// exists there; otherwise fall back to the library body.
pub fn read_skill_preview(
    paths: &OpenPaths,
    skill_name: &str,
    slot_path: Option<&str>,
) -> Result<SkillPreview, OpenError> {
    let skill_name = skill_name.trim();
    if skill_name.is_empty() {
        return Err(OpenError::Skill("skill name is required".into()));
    }
    if skill_name.contains(['/', '\\']) || skill_name == "." || skill_name == ".." {
        return Err(OpenError::Skill("invalid skill name".into()));
    }

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }

    let library_dir = library.join("skills").join(skill_name);
    let slot_dir = slot_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| Path::new(s).join(skill_name));

    let (origin, dir) = match &slot_dir {
        Some(dir) if dir.join(SKILL_MD).is_file() => ("slot", dir.clone()),
        _ if library_dir.join(SKILL_MD).is_file() => ("library", library_dir),
        Some(dir) => {
            return Err(OpenError::Skill(format!(
                "找不到 skill「{skill_name}」的 SKILL.md（目录：{}）",
                dir.display()
            )));
        }
        None => {
            return Err(OpenError::Skill(format!(
                "库里没有 skill「{skill_name}」的 SKILL.md"
            )));
        }
    };

    let raw = fs::read_to_string(dir.join(SKILL_MD))?;
    let (markdown, truncated) = if raw.chars().count() > PREVIEW_MAX_CHARS {
        let clipped: String = raw.chars().take(PREVIEW_MAX_CHARS).collect();
        (
            format!("{clipped}\n\n…（预览已截断）\n"),
            true,
        )
    } else {
        (raw, false)
    };

    let dir_path = match canonicalize_or_absolute(&dir) {
        Ok(p) => p.to_string_lossy().into_owned(),
        Err(_) => dir.to_string_lossy().into_owned(),
    };

    Ok(SkillPreview {
        origin: origin.to_string(),
        skill_name: skill_name.to_string(),
        dir_path,
        markdown,
        truncated,
    })
}

/// One skill's expected-install row. No absolute paths.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExpectedSkill {
    pub name: String,
    pub agents: Vec<String>,
    #[serde(default)]
    pub machines: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct ExpectedInstallDoc {
    #[serde(default)]
    skill: Vec<ExpectedSkill>,
}

/// Library-side mark: 通用 / 项目 / 临时 + 星标. Stored in `skill-meta.toml`, not SKILL.md.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillMeta {
    pub name: String,
    /// `global` | `project` | `temp`.
    pub scope: String,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub note: String,
    /// Optional calendar date `YYYY-MM-DD` for temp skills.
    #[serde(default)]
    pub expires: String,
    /// Personal favorite; syncs with the library.
    #[serde(default)]
    pub starred: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct SkillMetaDoc {
    #[serde(default)]
    skill: Vec<SkillMeta>,
}

impl SkillMeta {
    pub fn global_for(name: &str) -> Self {
        Self {
            name: name.to_string(),
            scope: SKILL_SCOPE_GLOBAL.to_string(),
            project: String::new(),
            note: String::new(),
            expires: String::new(),
            starred: false,
        }
    }

    pub fn is_default_global(&self) -> bool {
        self.scope == SKILL_SCOPE_GLOBAL
            && self.project.trim().is_empty()
            && self.note.trim().is_empty()
            && self.expires.trim().is_empty()
            && !self.starred
    }
}

/// Copy one skill directory from a slot into the library and write expected install.
/// For multiple names, use [`import_skills`].
pub fn import_skill(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }

    require_registered_slot(&profile, slot_path)?;

    let source = Path::new(slot_path.trim()).join(&skill_name);
    if !source.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "skill `{skill_name}` not found in slot"
        )));
    }

    let dest = library.join("skills").join(&skill_name);
    if dest.exists() {
        fs::remove_dir_all(&dest)?;
    }
    copy_dir_all(&source, &dest)?;

    upsert_expected(&library, &skill_name, agent_ids, machines)?;
    Ok(())
}

/// Copy a skill folder (must contain SKILL.md) into the library. Does not install.
pub fn import_skill_folder(paths: &OpenPaths, source_dir: &str) -> Result<String, OpenError> {
    let source = PathBuf::from(source_dir.trim());
    if !source.join(SKILL_MD).is_file() {
        return Err(OpenError::Skill(
            "所选文件夹里没有 SKILL.md，不能收入库".into(),
        ));
    }
    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| OpenError::Skill("无法读取 skill 文件夹名".into()))?;
    let skill_name = validate_skill_name(name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    let dest = library.join("skills").join(&skill_name);
    if dest.exists() {
        return Err(OpenError::Skill(format!(
            "库里已经有 skill「{skill_name}」"
        )));
    }
    fs::create_dir_all(library.join("skills"))?;
    copy_dir_all(&source, &dest)?;
    Ok(skill_name)
}

/// Create a blank library skill with a starter SKILL.md. Does not install.
pub fn create_blank_skill(paths: &OpenPaths, skill_name: &str) -> Result<String, OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    let dest = library.join("skills").join(&skill_name);
    if dest.exists() {
        return Err(OpenError::Skill(format!(
            "库里已经有 skill「{skill_name}」"
        )));
    }
    fs::create_dir_all(&dest)?;
    let body = format!(
        "---\nname: {skill_name}\ndescription: \n---\n\n# {skill_name}\n"
    );
    fs::write(dest.join(SKILL_MD), body)?;
    Ok(skill_name)
}

/// Import each skill name via [`import_skill`]. Empty `skill_names` is an error;
/// stops at the first failure.
pub fn import_skills(
    paths: &OpenPaths,
    slot_path: &str,
    skill_names: &[String],
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }
    for name in skill_names {
        import_skill(paths, slot_path, name, agent_ids, machines)?;
    }
    Ok(())
}

/// Remember or forget skills that must not count as 未入库 on this machine.
pub fn set_skills_ignored(
    paths: &OpenPaths,
    agent_id: &str,
    skill_names: &[String],
    ignored: bool,
) -> Result<(), OpenError> {
    let agent_id = agent_id.trim();
    if agent_id.is_empty() {
        return Err(OpenError::Skill("agent id is required".into()));
    }
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    if !profile.agents.iter().any(|agent| agent.id == agent_id) {
        return Err(OpenError::Skill(format!("未登记 Agent「{agent_id}」")));
    }
    for name in skill_names {
        let name = validate_skill_name(name)?;
        profile
            .ignored_skills
            .retain(|row| !(row.agent_id == agent_id && row.name == name));
        if ignored {
            profile.ignored_skills.push(crate::profile::IgnoredSkill {
                agent_id: agent_id.to_string(),
                name,
            });
        }
    }
    profile
        .ignored_skills
        .sort_by(|a, b| (&a.agent_id, &a.name).cmp(&(&b.agent_id, &b.name)));
    save_profile(&paths.config_dir, &profile)
}

/// One skill that would be imported by [`import_all_local_skills`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportAllLocalItem {
    pub skill_name: String,
    pub source_agent_id: String,
    pub source_agent_display_name: String,
    pub source_slot_path: String,
    /// All registered agents that currently have this skill on a slot.
    pub present_agent_ids: Vec<String>,
    pub present_agent_display_names: Vec<String>,
}

/// Preview for one-click import of every on-disk skill not yet in the library.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportAllLocalPreview {
    pub to_import: Vec<ImportAllLocalItem>,
    pub skipped_in_library: Vec<String>,
}

/// Result of [`import_all_local_skills`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportAllLocalResult {
    pub imported: Vec<String>,
    pub skipped_in_library: Vec<String>,
    pub warnings: Vec<String>,
}

fn skill_source_rank(agent_id: &str) -> u8 {
    match agent_id {
        "general" => 0,
        "cursor" => 1,
        _ => 2,
    }
}

/// Plan importing every 未入库 skill on registered Agent slots.
///
/// A skill counts only when some slot has it outside the library and outside the
/// tool lock (the same split as the scan's 未入库 / npx 安装). Ignored names on a
/// slot are skipped. Does not write. Prefer 通用 Agent as the copy source when the
/// same name is 未入库 on more than one slot.
pub fn preview_import_all_local_skills(
    paths: &OpenPaths,
    home: &Path,
) -> Result<ImportAllLocalPreview, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    let library_names: HashSet<String> = list_library_skill_names(&library)?.into_iter().collect();

    // skill_name -> candidates (agent_id, display, slot, writable preferred later)
    let mut locations: BTreeMap<String, Vec<(String, String, String)>> = BTreeMap::new();
    for agent in &profile.agents {
        for slot in &agent.slots {
            let slot_path = Path::new(&slot.path);
            if !slot_path.is_dir() {
                continue;
            }
            let lock_names = crate::skills_cli::slot_lock_skill_names(slot_path, home);
            for entry in fs::read_dir(slot_path)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_dir() || !path.join(SKILL_MD).is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
                    continue;
                };
                if name.starts_with(".agenttools-") {
                    continue;
                }
                if lock_names.contains(&name) {
                    continue;
                }
                if profile.ignored_skills.iter().any(|row| {
                    row.agent_id == agent.id && row.name == name
                }) {
                    continue;
                }
                locations.entry(name).or_default().push((
                    agent.id.clone(),
                    agent.display_name.clone(),
                    slot.path.clone(),
                ));
            }
        }
    }

    let mut to_import = Vec::new();
    let mut skipped_in_library = Vec::new();
    for (name, locs) in locations {
        if library_names.contains(&name) {
            skipped_in_library.push(name);
            continue;
        }
        let mut locs = locs;
        locs.sort_by(|a, b| {
            skill_source_rank(&a.0)
                .cmp(&skill_source_rank(&b.0))
                .then_with(|| a.1.cmp(&b.1))
                .then_with(|| a.2.cmp(&b.2))
        });
        let Some((source_id, source_label, source_slot)) = locs.first().cloned() else {
            continue;
        };
        let mut present_ids: Vec<String> = locs.iter().map(|l| l.0.clone()).collect();
        present_ids.sort();
        present_ids.dedup();
        let mut present_labels: Vec<String> = Vec::new();
        for id in &present_ids {
            if let Some((_, label, _)) = locs.iter().find(|l| &l.0 == id) {
                present_labels.push(label.clone());
            }
        }
        to_import.push(ImportAllLocalItem {
            skill_name: name,
            source_agent_id: source_id,
            source_agent_display_name: source_label,
            source_slot_path: source_slot,
            present_agent_ids: present_ids,
            present_agent_display_names: present_labels,
        });
    }
    skipped_in_library.sort();
    Ok(ImportAllLocalPreview {
        to_import,
        skipped_in_library,
    })
}

/// Import every 未入库 skill from [`preview_import_all_local_skills`].
/// Skips names that already have a library body (never overwrites). Expected install
/// is set to the agents where that skill is 未入库.
pub fn import_all_local_skills(
    paths: &OpenPaths,
    home: &Path,
    machines: &[String],
) -> Result<ImportAllLocalResult, OpenError> {
    let preview = preview_import_all_local_skills(paths, home)?;
    let mut imported = Vec::new();
    let mut warnings = Vec::new();
    for item in &preview.to_import {
        match import_skill(
            paths,
            &item.source_slot_path,
            &item.skill_name,
            &item.present_agent_ids,
            machines,
        ) {
            Ok(()) => imported.push(item.skill_name.clone()),
            Err(e) => warnings.push(format!("「{}」收入库失败：{e}", item.skill_name)),
        }
    }
    Ok(ImportAllLocalResult {
        imported,
        skipped_in_library: preview.skipped_in_library,
        warnings,
    })
}

/// Replace expected install for one skill. Agent ids and optional machine names only.
pub fn set_expected_install(
    paths: &OpenPaths,
    skill_name: &str,
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    let skill_name = skill_name.trim();
    if skill_name.is_empty() {
        return Err(OpenError::Skill("skill name is required".into()));
    }
    for id in agent_ids {
        if id.contains(['/', '\\']) || Path::new(id).is_absolute() {
            return Err(OpenError::Skill(
                "expected install must not contain absolute paths".into(),
            ));
        }
    }
    for m in machines {
        if m.contains(['/', '\\']) || Path::new(m).is_absolute() {
            return Err(OpenError::Skill(
                "expected install must not contain absolute paths".into(),
            ));
        }
    }

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if !library.join("skills").join(skill_name).join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }

    upsert_expected(&library, skill_name, agent_ids, machines)
}

/// Write library body into a slot. Temp directory first, then rename into place.
/// On rename/replace failure the temp directory is left and named in the error.
pub fn install_skill(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
) -> Result<(), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let source = library.join("skills").join(&skill_name);
    if !source.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }

    let slot = PathBuf::from(slot_path.trim());
    let slot_abs = canonicalize_or_absolute(&slot)?;
    let slot_str = slot_abs.to_string_lossy();

    let mut found = false;
    let mut writable = false;
    for agent in &profile.agents {
        for s in &agent.slots {
            if paths_equal(&s.path, &slot_str) || paths_equal(&s.path, slot_path.trim()) {
                found = true;
                writable = s.writable;
                break;
            }
        }
        if found {
            break;
        }
    }
    if !found {
        return Err(OpenError::Skill("slot is not registered".into()));
    }
    if !writable {
        return Err(OpenError::Skill("slot is read-only".into()));
    }

    fs::create_dir_all(&slot_abs)?;
    let target = slot_abs.join(&skill_name);
    let stamp = unique_stamp();
    let temp = slot_abs.join(format!(".agenttools-tmp-{skill_name}-{stamp}"));

    if temp.exists() {
        fs::remove_dir_all(&temp)?;
    }
    copy_dir_all(&source, &temp)?;

    let temp_display = temp.to_string_lossy().into_owned();

    if target.exists() {
        let backup = slot_abs.join(format!(".agenttools-bak-{skill_name}-{stamp}"));
        if let Err(e) = fs::rename(&target, &backup) {
            return Err(OpenError::Skill(format!(
                "could not move existing skill aside ({e}); temporary directory left at {temp_display}"
            )));
        }
        if let Err(e) = fs::rename(&temp, &target) {
            let _ = fs::rename(&backup, &target);
            return Err(OpenError::Skill(format!(
                "could not rename install into place ({e}); temporary directory left at {temp_display}"
            )));
        }
        let _ = fs::remove_dir_all(&backup);
    } else if let Err(e) = fs::rename(&temp, &target) {
        return Err(OpenError::Skill(format!(
            "could not rename install into place ({e}); temporary directory left at {temp_display}"
        )));
    }

    // Merge library-carried lock entry into this slot's lock (no-op if absent).
    let _ = crate::skills_cli::apply_library_lock_entry(&slot_abs, &library, &skill_name);

    Ok(())
}

/// Install one skill into each slot via [`install_skill`]. Empty `slot_paths` is
/// an error; stops at the first failure.
pub fn install_skill_to_slots(
    paths: &OpenPaths,
    skill_name: &str,
    slot_paths: &[String],
) -> Result<(), OpenError> {
    if slot_paths.is_empty() {
        return Err(OpenError::Skill("slot paths are required".into()));
    }
    for slot_path in slot_paths {
        install_skill(paths, slot_path, skill_name)?;
    }
    Ok(())
}

/// Load library-side skill marks. Missing file → empty (all skills treated as global).
pub fn load_skill_meta(library: &Path) -> Result<Vec<SkillMeta>, OpenError> {
    let path = library.join(SKILL_META_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(&path)?;
    let doc: SkillMetaDoc =
        toml::from_str(&text).map_err(|e| OpenError::Skill(e.to_string()))?;
    Ok(doc.skill)
}

pub fn skill_meta_for<'a>(entries: &'a [SkillMeta], skill_name: &str) -> SkillMeta {
    entries
        .iter()
        .find(|e| e.name == skill_name)
        .cloned()
        .unwrap_or_else(|| SkillMeta::global_for(skill_name))
}

/// Replace library-side mark for one skill. `global` with empty extras removes the row
/// unless it is still starred.
pub fn set_skill_meta(
    paths: &OpenPaths,
    skill_name: &str,
    scope: &str,
    project: &str,
    note: &str,
    expires: &str,
) -> Result<(), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let scope = scope.trim();
    if scope != SKILL_SCOPE_GLOBAL && scope != SKILL_SCOPE_PROJECT && scope != SKILL_SCOPE_TEMP {
        return Err(OpenError::Skill(format!(
            "unknown skill scope `{scope}` (use global, project, or temp)"
        )));
    }
    let expires = expires.trim();
    if !expires.is_empty() && !is_yyyy_mm_dd(expires) {
        return Err(OpenError::Skill(
            "expires must be YYYY-MM-DD or empty".into(),
        ));
    }

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    if !library.join("skills").join(&skill_name).join(SKILL_MD).is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }

    let existing = skill_meta_for(&load_skill_meta(&library)?, &skill_name);
    let meta = SkillMeta {
        name: skill_name.clone(),
        scope: scope.to_string(),
        project: project.trim().to_string(),
        note: note.trim().to_string(),
        expires: expires.to_string(),
        starred: existing.starred,
    };
    upsert_skill_meta(&library, &meta)
}

/// Toggle library-side favorite star for one skill. Syncs with the library.
pub fn set_skill_starred(
    paths: &OpenPaths,
    skill_name: &str,
    starred: bool,
) -> Result<(), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    if !library.join("skills").join(&skill_name).join(SKILL_MD).is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }

    let mut meta = skill_meta_for(&load_skill_meta(&library)?, &skill_name);
    meta.starred = starred;
    upsert_skill_meta(&library, &meta)
}

pub fn load_expected_install(library: &Path) -> Result<Vec<ExpectedSkill>, OpenError> {
    let path = library.join(EXPECTED_INSTALL_FILE);
    Ok(load_expected_doc(&path)?.skill)
}

fn load_expected_doc(path: &Path) -> Result<ExpectedInstallDoc, OpenError> {
    if !path.exists() {
        return Ok(ExpectedInstallDoc::default());
    }
    let text = fs::read_to_string(path)?;
    toml::from_str(&text).map_err(|e| OpenError::Skill(e.to_string()))
}

/// Drop expected-install agents that no longer have the skill on any registered slot.
///
/// If none of the expected agents still have it, but some other agent does, retarget
/// expectation to those present agents (preferring `general`). Leaves rows alone when
/// the skill is missing everywhere — those stay genuine「未安装」.
///
/// Applies all row updates in one write. Skips the file entirely when nothing changed.
pub fn reconcile_expected_to_installed_agents(paths: &OpenPaths) -> Result<usize, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Ok(0);
    }
    let path = library.join(EXPECTED_INSTALL_FILE);
    let mut doc = load_expected_doc(&path)?;
    if doc.skill.is_empty() {
        return Ok(0);
    }

    let mut present: HashMap<String, HashSet<String>> = HashMap::new();
    for agent in &profile.agents {
        for slot in &agent.slots {
            let slot_path = Path::new(&slot.path);
            if !slot_path.is_dir() {
                continue;
            }
            for entry in fs::read_dir(slot_path)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_dir() || !path.join("SKILL.md").is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
                    continue;
                };
                if name.starts_with(".agenttools-") {
                    continue;
                }
                present.entry(name).or_default().insert(agent.id.clone());
            }
        }
    }

    let mut changed = 0usize;
    for row in &mut doc.skill {
        let have = present.get(&row.name).cloned().unwrap_or_default();
        if have.is_empty() {
            continue;
        }
        let mut next: Vec<String> = row
            .agents
            .iter()
            .filter(|id| have.contains(*id))
            .cloned()
            .collect();
        if next.is_empty() {
            if have.contains("general") {
                next.push("general".into());
            } else {
                next.extend(have.iter().cloned());
                next.sort();
            }
        } else {
            next.sort();
        }
        let mut current = row.agents.clone();
        current.sort();
        if next == current {
            continue;
        }
        row.agents = next;
        changed += 1;
    }
    if changed > 0 {
        persist_expected_doc(&library, &doc)?;
    }
    Ok(changed)
}

pub(crate) fn expected_for<'a>(
    entries: &'a [ExpectedSkill],
    skill_name: &str,
) -> Option<&'a ExpectedSkill> {
    entries.iter().find(|e| e.name == skill_name)
}

/// Empty `machines` means every computer that registered the Agent.
pub(crate) fn is_expected_on_machine(
    entry: &ExpectedSkill,
    agent_id: &str,
    machine_name: &str,
) -> bool {
    if !entry.agents.iter().any(|a| a == agent_id) {
        return false;
    }
    if entry.machines.is_empty() {
        return true;
    }
    entry.machines.iter().any(|m| m == machine_name)
}

pub(crate) fn list_library_skill_names(library: &Path) -> Result<Vec<String>, OpenError> {
    let skills_dir = library.join("skills");
    let mut names = Vec::new();
    if !skills_dir.is_dir() {
        return Ok(names);
    }
    for entry in fs::read_dir(&skills_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if path.join("SKILL.md").is_file() {
            names.push(name.to_string());
        }
    }
    names.sort();
    Ok(names)
}

/// Content hash: LF newlines, `/` relative paths, sorted; ignore junk names.
/// Hash fields inside `skills-lock.json` are stripped before hashing.
pub(crate) fn content_hash(skill_dir: &Path) -> Result<String, OpenError> {
    let files = collect_compare_files(skill_dir)?;
    let mut hasher = Sha256::new();
    for (rel, bytes) in files {
        hasher.update(rel.as_bytes());
        hasher.update([0u8]);
        hasher.update(&bytes);
        hasher.update([0u8]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Relative paths whose prepared content differs between library and slot.
/// Does not write. Paths use `/`, sorted.
pub fn list_skill_diff_files(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
) -> Result<Vec<String>, OpenError> {
    let (library_dir, slot_dir) = resolve_both_skill_dirs(paths, slot_path, skill_name)?;
    let library_files = collect_compare_files(&library_dir)?;
    let slot_files = collect_compare_files(&slot_dir)?;

    let mut names: BTreeMap<String, ()> = BTreeMap::new();
    for key in library_files.keys().chain(slot_files.keys()) {
        names.insert(key.clone(), ());
    }

    let mut diff = Vec::new();
    for rel in names.keys() {
        let left = library_files.get(rel).map(Vec::as_slice).unwrap_or(&[]);
        let right = slot_files.get(rel).map(Vec::as_slice).unwrap_or(&[]);
        if left != right {
            diff.push(rel.clone());
        }
    }
    Ok(diff)
}

/// One file's library text (left) and slot text (right). Does not write.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillDiffSides {
    pub relative_path: String,
    pub library_text: String,
    pub slot_text: String,
}

/// Read library and slot bodies for one relative path. Does not write.
pub fn read_skill_diff_file(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
    relative_path: &str,
) -> Result<SkillDiffSides, OpenError> {
    let relative_path = relative_path.trim().replace('\\', "/");
    validate_relative_path(&relative_path)?;
    let (library_dir, slot_dir) = resolve_both_skill_dirs(paths, slot_path, skill_name)?;

    let library_text = read_side_text(&library_dir, &relative_path)?;
    let slot_text = read_side_text(&slot_dir, &relative_path)?;
    Ok(SkillDiffSides {
        relative_path,
        library_text,
        slot_text,
    })
}

/// Replace the slot copy with the library body. Explicit only — scan/diff never call this.
pub fn overwrite_from_library(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
) -> Result<(), OpenError> {
    install_skill(paths, slot_path, skill_name)
}

/// Replace the library body with the slot copy. Explicit only — scan/diff never call this.
pub fn adopt_from_slot(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
) -> Result<(), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }

    let slot_skill = PathBuf::from(slot_path.trim()).join(&skill_name);
    if !slot_skill.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "skill `{skill_name}` not found in slot"
        )));
    }

    require_registered_slot(&profile, slot_path)?;

    let skills_root = library.join("skills");
    let target = skills_root.join(&skill_name);
    if !target.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }

    fs::create_dir_all(&skills_root)?;
    let stamp = unique_stamp();
    let temp = skills_root.join(format!(".agenttools-tmp-{skill_name}-{stamp}"));
    if temp.exists() {
        fs::remove_dir_all(&temp)?;
    }
    copy_dir_all(&slot_skill, &temp)?;

    let temp_display = temp.to_string_lossy().into_owned();
    let backup = skills_root.join(format!(".agenttools-bak-{skill_name}-{stamp}"));
    if let Err(e) = fs::rename(&target, &backup) {
        return Err(OpenError::Skill(format!(
            "could not move existing skill aside ({e}); temporary directory left at {temp_display}"
        )));
    }
    if let Err(e) = fs::rename(&temp, &target) {
        let _ = fs::rename(&backup, &target);
        return Err(OpenError::Skill(format!(
            "could not rename adopt into place ({e}); temporary directory left at {temp_display}"
        )));
    }
    let _ = fs::remove_dir_all(&backup);

    // Carry real lock metadata with the library so other machines can merge it
    // on install/overwrite (ADR-0007: by-name upsert, never invent entries).
    let _ = crate::skills_cli::capture_skill_lock_to_library(
        Path::new(slot_path.trim()),
        &library,
        &skill_name,
    );

    Ok(())
}

/// Adopt each skill name via [`adopt_from_slot`]. Empty `skill_names` is an
/// error; stops at the first failure.
pub fn adopt_skills(
    paths: &OpenPaths,
    slot_path: &str,
    skill_names: &[String],
) -> Result<(), OpenError> {
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }
    for name in skill_names {
        adopt_from_slot(paths, slot_path, name)?;
    }
    Ok(())
}

/// Result of a non-overwrite copy or migrate: names written (or already identical),
/// and names that need an explicit overwrite confirmation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopySkillsResult {
    pub copied: Vec<String>,
    pub needs_confirm: Vec<String>,
}

/// Copy skill directories into another registered writable slot. Source stays.
/// Same-name + different content → listed in `needs_confirm`, not overwritten.
/// Does not copy `skills-lock.json`. Target classification is by content on next scan.
pub fn copy_skills(
    paths: &OpenPaths,
    source_slot: &str,
    skill_names: &[String],
    target_slot: &str,
) -> Result<CopySkillsResult, OpenError> {
    copy_skills_inner(paths, source_slot, skill_names, target_slot, false)
}

/// Overwrite same-named skills in the target slot from the source. Explicit only.
/// Still skips `skills-lock.json`. Uses temp directory then rename.
pub fn copy_skills_overwrite(
    paths: &OpenPaths,
    source_slot: &str,
    skill_names: &[String],
    target_slot: &str,
) -> Result<(), OpenError> {
    let result = copy_skills_inner(paths, source_slot, skill_names, target_slot, true)?;
    if !result.needs_confirm.is_empty() {
        return Err(OpenError::Skill(format!(
            "overwrite left unconfirmed: {}",
            result.needs_confirm.join(", ")
        )));
    }
    Ok(())
}

/// Copy then, only if every name copied with no pending confirm, delete the sources.
/// Any hard failure or `needs_confirm` leaves every source in place.
pub fn migrate_skills(
    paths: &OpenPaths,
    source_slot: &str,
    skill_names: &[String],
    target_slot: &str,
) -> Result<CopySkillsResult, OpenError> {
    let result = copy_skills(paths, source_slot, skill_names, target_slot)?;
    if !result.needs_confirm.is_empty() {
        return Ok(result);
    }
    let source_abs = require_registered_slot_abs(paths, source_slot)?;
    for name in &result.copied {
        let dir = source_abs.join(name);
        if dir.is_dir() {
            fs::remove_dir_all(&dir)?;
        }
    }
    Ok(result)
}

/// Facts the UI must show before deleting. Does not write.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSkillsPreview {
    /// Last copy on every registered slot, and the library has no body.
    pub last_copy_without_library: Vec<String>,
    /// Named in the slot root `skills-lock.json`.
    pub external: Vec<String>,
    /// Names that currently have a library body (SKILL.md under library/skills).
    pub in_library: Vec<String>,
    /// Human-readable notes (includes the external restore warning).
    pub warnings: Vec<String>,
}

/// Facts before deleting skill bodies from the library. Does not write.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteLibrarySkillsPreview {
    /// Still present on at least one registered slot (will become 只在本机).
    pub still_on_slots: Vec<String>,
    pub warnings: Vec<String>,
}

/// Preview warnings for deleting skill bodies from the library. Does not write.
pub fn preview_delete_library_skills(
    paths: &OpenPaths,
    skill_names: &[String],
) -> Result<DeleteLibrarySkillsPreview, OpenError> {
    let (profile, _library, names) = prepare_library_delete(paths, skill_names)?;
    let mut still_on_slots = Vec::new();
    let mut warnings = Vec::new();

    for name in &names {
        if skill_on_any_registered_slot(&profile, name) {
            still_on_slots.push(name.clone());
            warnings.push(format!(
                "「{name}」仍装在部分 Agent 上；删库后那些副本会变成「未入库」。"
            ));
        }
    }

    Ok(DeleteLibrarySkillsPreview {
        still_on_slots,
        warnings,
    })
}

/// Delete skill bodies from the library (and clear expected-install / meta rows).
/// Does not touch Agent slot copies.
pub fn delete_library_skills(
    paths: &OpenPaths,
    skill_names: &[String],
) -> Result<(), OpenError> {
    let (_profile, library, names) = prepare_library_delete(paths, skill_names)?;
    for name in &names {
        purge_library_skill(&library, name)?;
    }
    Ok(())
}

fn prepare_library_delete(
    paths: &OpenPaths,
    skill_names: &[String],
) -> Result<(MachineProfile, PathBuf, Vec<String>), OpenError> {
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }

    let mut names = Vec::new();
    for raw in skill_names {
        let name = validate_skill_name(raw)?;
        if !names.iter().any(|n: &String| n == &name) {
            names.push(name);
        }
    }
    for name in &names {
        if !library.join("skills").join(name).join(SKILL_MD).is_file() {
            return Err(OpenError::Skill(format!(
                "library has no skill `{name}`"
            )));
        }
    }
    Ok((profile, library, names))
}

/// Remove one library skill directory and its expected-install / meta rows.
fn purge_library_skill(library: &Path, name: &str) -> Result<(), OpenError> {
    let lib_dir = library.join("skills").join(name);
    if !lib_dir.join(SKILL_MD).is_file() {
        return Err(OpenError::Skill(format!("library has no skill `{name}`")));
    }
    fs::remove_dir_all(&lib_dir)?;
    upsert_expected(library, name, &[], &[])?;
    upsert_skill_meta(library, &SkillMeta::global_for(name))?;
    Ok(())
}

fn skill_on_any_registered_slot(profile: &MachineProfile, skill_name: &str) -> bool {
    for agent in &profile.agents {
        for s in &agent.slots {
            if PathBuf::from(&s.path)
                .join(skill_name)
                .join(SKILL_MD)
                .is_file()
            {
                return true;
            }
        }
    }
    false
}

/// Preview warnings for deleting skill directories from one slot. Does not write.
pub fn preview_delete_slot_skills(
    paths: &OpenPaths,
    slot_path: &str,
    skill_names: &[String],
) -> Result<DeleteSkillsPreview, OpenError> {
    let (profile, slot_abs, names) = prepare_delete(paths, slot_path, skill_names)?;
    let library = PathBuf::from(&profile.library_path);
    let lock_names = load_slot_lock_names(&slot_abs);

    let mut last_copy_without_library = Vec::new();
    let mut external = Vec::new();
    let mut in_library_names = Vec::new();
    let mut warnings = Vec::new();

    for name in &names {
        let in_library = library.join("skills").join(name).join("SKILL.md").is_file();
        if in_library {
            in_library_names.push(name.clone());
        }
        let elsewhere = skill_on_other_registered_slots(&profile, &slot_abs, name);
        if !elsewhere && !in_library {
            last_copy_without_library.push(name.clone());
            warnings.push(format!(
                "「{name}」是本机最后一份，库里也没有正文；删了就没了。"
            ));
        }
        if lock_names.contains(name) {
            external.push(name.clone());
            warnings.push(format!(
                "「{name}」是工具安装的；工具更新可能把目录补回来。"
            ));
        }
    }

    Ok(DeleteSkillsPreview {
        last_copy_without_library,
        external,
        in_library: in_library_names,
        warnings,
    })
}

/// Delete skill directories from one registered writable slot.
/// Default leaves the library body alone. `also_delete_library` is single-name only
/// and requires the library body to exist; multi-select with that flag is rejected.
pub fn delete_slot_skills(
    paths: &OpenPaths,
    slot_path: &str,
    skill_names: &[String],
    also_delete_library: bool,
) -> Result<(), OpenError> {
    let (profile, slot_abs, names) = prepare_delete(paths, slot_path, skill_names)?;
    let (_, writable) = require_registered_slot_writable_info(&profile, slot_path)?;
    if !writable {
        return Err(OpenError::Skill("slot is read-only".into()));
    }

    let library = PathBuf::from(&profile.library_path);
    if also_delete_library {
        if names.len() != 1 {
            return Err(OpenError::Skill(
                "also_delete_library requires exactly one skill name".into(),
            ));
        }
        if library.as_os_str().is_empty() {
            return Err(OpenError::Skill("library path is not set".into()));
        }
        purge_library_skill(&library, &names[0])?;
    }

    for name in &names {
        let dir = slot_abs.join(name);
        if dir.is_dir() {
            fs::remove_dir_all(&dir)?;
        }
    }
    Ok(())
}

fn prepare_delete(
    paths: &OpenPaths,
    slot_path: &str,
    skill_names: &[String],
) -> Result<(MachineProfile, PathBuf, Vec<String>), OpenError> {
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }
    let profile = load_profile(&paths.config_dir)?;
    let (slot_abs, _) = require_registered_slot_writable_info(&profile, slot_path)?;

    let mut names = Vec::new();
    for raw in skill_names {
        let name = validate_skill_name(raw)?;
        if !names.iter().any(|n: &String| n == &name) {
            names.push(name);
        }
    }
    for name in &names {
        if !slot_abs.join(name).join("SKILL.md").is_file() {
            return Err(OpenError::Skill(format!(
                "skill `{name}` not found in slot"
            )));
        }
    }
    Ok((profile, slot_abs, names))
}

fn load_slot_lock_names(slot: &Path) -> std::collections::HashSet<String> {
    crate::skills_cli::load_lock_skill_names(&slot.join("skills-lock.json"))
}

fn skill_on_other_registered_slots(
    profile: &MachineProfile,
    current_slot: &Path,
    skill_name: &str,
) -> bool {
    let current = current_slot.to_string_lossy();
    for agent in &profile.agents {
        for s in &agent.slots {
            if paths_equal(&s.path, &current) {
                continue;
            }
            let other = PathBuf::from(&s.path);
            if other.join(skill_name).join("SKILL.md").is_file() {
                return true;
            }
        }
    }
    false
}

/// Relative paths that differ between source and target skill dirs (same prep as 有改动).
pub fn list_skill_copy_diff_files(
    paths: &OpenPaths,
    source_slot: &str,
    target_slot: &str,
    skill_name: &str,
) -> Result<Vec<String>, OpenError> {
    let (source_dir, target_dir) =
        resolve_two_slot_skill_dirs(paths, source_slot, target_slot, skill_name)?;
    let source_files = collect_compare_files(&source_dir)?;
    let target_files = collect_compare_files(&target_dir)?;

    let mut names: BTreeMap<String, ()> = BTreeMap::new();
    for key in source_files.keys().chain(target_files.keys()) {
        names.insert(key.clone(), ());
    }

    let mut diff = Vec::new();
    for rel in names.keys() {
        let left = source_files.get(rel).map(Vec::as_slice).unwrap_or(&[]);
        let right = target_files.get(rel).map(Vec::as_slice).unwrap_or(&[]);
        if left != right {
            diff.push(rel.clone());
        }
    }
    Ok(diff)
}

/// One file: `library_text` is the source slot, `slot_text` is the target slot.
pub fn read_skill_copy_diff_file(
    paths: &OpenPaths,
    source_slot: &str,
    target_slot: &str,
    skill_name: &str,
    relative_path: &str,
) -> Result<SkillDiffSides, OpenError> {
    let relative_path = relative_path.trim().replace('\\', "/");
    validate_relative_path(&relative_path)?;
    let (source_dir, target_dir) =
        resolve_two_slot_skill_dirs(paths, source_slot, target_slot, skill_name)?;
    let library_text = read_side_text(&source_dir, &relative_path)?;
    let slot_text = read_side_text(&target_dir, &relative_path)?;
    Ok(SkillDiffSides {
        relative_path,
        library_text,
        slot_text,
    })
}

fn copy_skills_inner(
    paths: &OpenPaths,
    source_slot: &str,
    skill_names: &[String],
    target_slot: &str,
    overwrite: bool,
) -> Result<CopySkillsResult, OpenError> {
    if skill_names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }

    let profile = load_profile(&paths.config_dir)?;
    let source_abs = require_registered_slot_with_profile(&profile, source_slot)?;
    let (target_abs, target_writable) =
        require_registered_slot_writable_info(&profile, target_slot)?;
    if !target_writable {
        return Err(OpenError::Skill("slot is read-only".into()));
    }
    if paths_equal(
        &source_abs.to_string_lossy(),
        &target_abs.to_string_lossy(),
    ) {
        return Err(OpenError::Skill(
            "source and target slots must be different".into(),
        ));
    }

    let mut names = Vec::new();
    for raw in skill_names {
        let name = validate_skill_name(raw)?;
        if !names.iter().any(|n: &String| n == &name) {
            names.push(name);
        }
    }

    fs::create_dir_all(&target_abs)?;

    let mut copied = Vec::new();
    let mut needs_confirm = Vec::new();

    for skill_name in &names {
        let source_dir = source_abs.join(skill_name);
        if !source_dir.join("SKILL.md").is_file() {
            return Err(OpenError::Skill(format!(
                "skill `{skill_name}` not found in slot"
            )));
        }

        let target_dir = target_abs.join(skill_name);
        if target_dir.join("SKILL.md").is_file() {
            let source_hash = content_hash(&source_dir)?;
            let target_hash = content_hash(&target_dir)?;
            if source_hash == target_hash {
                copied.push(skill_name.clone());
                continue;
            }
            if !overwrite {
                needs_confirm.push(skill_name.clone());
                continue;
            }
        }

        install_skill_dir_into_slot(&source_dir, &target_abs, skill_name)?;
        copied.push(skill_name.clone());
    }

    Ok(CopySkillsResult {
        copied,
        needs_confirm,
    })
}

/// Write a skill directory into a slot via temp + rename. Skips `skills-lock.json`.
fn install_skill_dir_into_slot(
    source_dir: &Path,
    slot_abs: &Path,
    skill_name: &str,
) -> Result<(), OpenError> {
    let target = slot_abs.join(skill_name);
    let stamp = unique_stamp();
    let temp = slot_abs.join(format!(".agenttools-tmp-{skill_name}-{stamp}"));

    if temp.exists() {
        fs::remove_dir_all(&temp)?;
    }
    copy_skill_dir_skipping_lock(source_dir, &temp)?;

    let temp_display = temp.to_string_lossy().into_owned();

    if target.exists() {
        let backup = slot_abs.join(format!(".agenttools-bak-{skill_name}-{stamp}"));
        if let Err(e) = fs::rename(&target, &backup) {
            return Err(OpenError::Skill(format!(
                "could not move existing skill aside ({e}); temporary directory left at {temp_display}"
            )));
        }
        if let Err(e) = fs::rename(&temp, &target) {
            let _ = fs::rename(&backup, &target);
            return Err(OpenError::Skill(format!(
                "could not rename copy into place ({e}); temporary directory left at {temp_display}"
            )));
        }
        let _ = fs::remove_dir_all(&backup);
    } else if let Err(e) = fs::rename(&temp, &target) {
        return Err(OpenError::Skill(format!(
            "could not rename copy into place ({e}); temporary directory left at {temp_display}"
        )));
    }

    Ok(())
}

fn require_registered_slot_abs(paths: &OpenPaths, slot_path: &str) -> Result<PathBuf, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    require_registered_slot_with_profile(&profile, slot_path)
}

fn require_registered_slot_with_profile(
    profile: &MachineProfile,
    slot_path: &str,
) -> Result<PathBuf, OpenError> {
    let slot_abs = canonicalize_or_absolute(Path::new(slot_path.trim()))?;
    let slot_str = slot_abs.to_string_lossy();
    for agent in &profile.agents {
        for s in &agent.slots {
            if paths_equal(&s.path, &slot_str) || paths_equal(&s.path, slot_path.trim()) {
                return Ok(slot_abs);
            }
        }
    }
    Err(OpenError::Skill("slot is not registered".into()))
}

fn require_registered_slot_writable_info(
    profile: &MachineProfile,
    slot_path: &str,
) -> Result<(PathBuf, bool), OpenError> {
    let slot_abs = canonicalize_or_absolute(Path::new(slot_path.trim()))?;
    let slot_str = slot_abs.to_string_lossy();
    for agent in &profile.agents {
        for s in &agent.slots {
            if paths_equal(&s.path, &slot_str) || paths_equal(&s.path, slot_path.trim()) {
                return Ok((slot_abs, s.writable));
            }
        }
    }
    Err(OpenError::Skill("slot is not registered".into()))
}

fn resolve_two_slot_skill_dirs(
    paths: &OpenPaths,
    source_slot: &str,
    target_slot: &str,
    skill_name: &str,
) -> Result<(PathBuf, PathBuf), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let source_abs = require_registered_slot_with_profile(&profile, source_slot)?;
    let target_abs = require_registered_slot_with_profile(&profile, target_slot)?;
    let source_dir = source_abs.join(&skill_name);
    let target_dir = target_abs.join(&skill_name);
    if !source_dir.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "skill `{skill_name}` not found in slot"
        )));
    }
    if !target_dir.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "skill `{skill_name}` not found in slot"
        )));
    }
    Ok((source_dir, target_dir))
}

fn is_yyyy_mm_dd(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10 {
        return false;
    }
    bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[0..4].iter().all(|b| b.is_ascii_digit())
        && bytes[5..7].iter().all(|b| b.is_ascii_digit())
        && bytes[8..10].iter().all(|b| b.is_ascii_digit())
}

fn upsert_skill_meta(library: &Path, meta: &SkillMeta) -> Result<(), OpenError> {
    let path = library.join(SKILL_META_FILE);
    let mut doc = if path.exists() {
        let text = fs::read_to_string(&path)?;
        toml::from_str::<SkillMetaDoc>(&text).map_err(|e| OpenError::Skill(e.to_string()))?
    } else {
        SkillMetaDoc::default()
    };

    doc.skill.retain(|e| e.name != meta.name);
    if !meta.is_default_global() {
        doc.skill.push(meta.clone());
        doc.skill.sort_by(|a, b| a.name.cmp(&b.name));
    }

    fs::create_dir_all(library)?;
    if doc.skill.is_empty() {
        if path.exists() {
            fs::remove_file(&path)?;
        }
        return Ok(());
    }
    let text = toml::to_string_pretty(&doc).map_err(|e| OpenError::Skill(e.to_string()))?;
    write_text_if_changed(&path, &text)
}

fn upsert_expected(
    library: &Path,
    skill_name: &str,
    agent_ids: &[String],
    machines: &[String],
) -> Result<(), OpenError> {
    let path = library.join(EXPECTED_INSTALL_FILE);
    let mut doc = load_expected_doc(&path)?;

    let agents: Vec<String> = agent_ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let machines: Vec<String> = machines
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    doc.skill.retain(|e| e.name != skill_name);
    if !agents.is_empty() {
        doc.skill.push(ExpectedSkill {
            name: skill_name.to_string(),
            agents,
            machines,
        });
        doc.skill.sort_by(|a, b| a.name.cmp(&b.name));
    }

    persist_expected_doc(library, &doc)
}

fn persist_expected_doc(library: &Path, doc: &ExpectedInstallDoc) -> Result<(), OpenError> {
    let path = library.join(EXPECTED_INSTALL_FILE);
    if doc.skill.is_empty() {
        if path.exists() {
            fs::remove_file(&path)?;
        }
        return Ok(());
    }
    fs::create_dir_all(library)?;
    let text = toml::to_string_pretty(doc).map_err(|e| OpenError::Skill(e.to_string()))?;
    write_text_if_changed(&path, &text)
}

/// Skip touching the file when bytes already match (avoids sync thrash / catalog loops).
fn write_text_if_changed(path: &Path, text: &str) -> Result<(), OpenError> {
    if path.exists() {
        let existing = fs::read_to_string(path)?;
        if normalize_newlines(existing.as_bytes()) == normalize_newlines(text.as_bytes()) {
            return Ok(());
        }
    }
    fs::write(path, text)?;
    Ok(())
}

fn paths_equal(a: &str, b: &str) -> bool {
    Path::new(a) == Path::new(b)
        || a.replace('/', "\\")
            .eq_ignore_ascii_case(&b.replace('/', "\\"))
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn normalize_newlines(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                out.push(b'\n');
                i += 2;
            } else {
                out.push(b'\n');
                i += 1;
            }
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    out
}

fn should_ignore_name(name: &str) -> bool {
    matches!(name, "__pycache__" | ".git" | ".DS_Store" | "Thumbs.db")
}

fn validate_skill_name(skill_name: &str) -> Result<String, OpenError> {
    if skill_name.ends_with(' ') || skill_name.ends_with('.') {
        return Err(OpenError::Skill("invalid skill name".into()));
    }
    let skill_name = skill_name.trim();
    if skill_name.is_empty() {
        return Err(OpenError::Skill("skill name is required".into()));
    }
    if skill_name.contains(['/', '\\']) || skill_name == "." || skill_name == ".." {
        return Err(OpenError::Skill("invalid skill name".into()));
    }
    if is_windows_reserved_device_name(skill_name) {
        return Err(OpenError::Skill("invalid skill name".into()));
    }
    Ok(skill_name.to_string())
}

/// Windows reserved device names, case-insensitive, with or without an extension.
fn is_windows_reserved_device_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or(name);
    let upper = base.to_ascii_uppercase();
    match upper.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        other if other.len() == 4 => {
            let prefix = &other[..3];
            let digit = other.as_bytes()[3];
            (prefix == "COM" || prefix == "LPT") && (b'1'..=b'9').contains(&digit)
        }
        _ => false,
    }
}

fn validate_relative_path(rel: &str) -> Result<(), OpenError> {
    if rel.is_empty() || rel.starts_with('/') {
        return Err(OpenError::Skill("invalid relative path".into()));
    }
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains('\\') {
            return Err(OpenError::Skill("invalid relative path".into()));
        }
        if should_ignore_name(part) {
            return Err(OpenError::Skill("invalid relative path".into()));
        }
    }
    Ok(())
}

fn require_registered_slot(profile: &MachineProfile, slot_path: &str) -> Result<(), OpenError> {
    let slot_abs = canonicalize_or_absolute(Path::new(slot_path.trim()))?;
    let slot_str = slot_abs.to_string_lossy();
    for agent in &profile.agents {
        for s in &agent.slots {
            if paths_equal(&s.path, &slot_str) || paths_equal(&s.path, slot_path.trim()) {
                return Ok(());
            }
        }
    }
    Err(OpenError::Skill("slot is not registered".into()))
}

fn resolve_both_skill_dirs(
    paths: &OpenPaths,
    slot_path: &str,
    skill_name: &str,
) -> Result<(PathBuf, PathBuf), OpenError> {
    let skill_name = validate_skill_name(skill_name)?;
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Err(OpenError::Skill("library path is not set".into()));
    }
    require_registered_slot(&profile, slot_path)?;

    let library_dir = library.join("skills").join(&skill_name);
    let slot_dir = PathBuf::from(slot_path.trim()).join(&skill_name);
    if !library_dir.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "library has no skill `{skill_name}`"
        )));
    }
    if !slot_dir.join("SKILL.md").is_file() {
        return Err(OpenError::Skill(format!(
            "skill `{skill_name}` not found in slot"
        )));
    }
    Ok((library_dir, slot_dir))
}

fn read_side_text(skill_dir: &Path, relative_path: &str) -> Result<String, OpenError> {
    let mut path = skill_dir.to_path_buf();
    for part in relative_path.split('/') {
        path.push(part);
    }
    if !path.is_file() {
        return Ok(String::new());
    }
    let bytes = fs::read(&path)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Prepared bytes for hashing/compare: lock hash fields stripped, newlines → LF.
fn collect_compare_files(skill_dir: &Path) -> Result<BTreeMap<String, Vec<u8>>, OpenError> {
    let mut raw: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    if skill_dir.is_dir() {
        collect_raw_files(skill_dir, skill_dir, &mut raw)?;
    }
    let mut prepared = BTreeMap::new();
    for (rel, bytes) in raw {
        prepared.insert(rel.clone(), prepare_file_bytes(&rel, &bytes));
    }
    Ok(prepared)
}

fn collect_raw_files(
    root: &Path,
    dir: &Path,
    files: &mut BTreeMap<String, Vec<u8>>,
) -> Result<(), OpenError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if should_ignore_name(name) {
            continue;
        }
        if path.is_dir() {
            collect_raw_files(root, &path, files)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| OpenError::Skill(e.to_string()))?;
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            files.insert(rel_str, fs::read(&path)?);
        }
    }
    Ok(())
}

fn is_skills_lock_path(rel: &str) -> bool {
    rel == "skills-lock.json" || rel.ends_with("/skills-lock.json")
}

fn prepare_file_bytes(rel: &str, bytes: &[u8]) -> Vec<u8> {
    let base = if is_skills_lock_path(rel) {
        strip_lock_hash_fields(bytes).unwrap_or_else(|| bytes.to_vec())
    } else {
        bytes.to_vec()
    };
    normalize_newlines(&base)
}

/// Drop `hash` / `hashes` keys (any nesting) so a foreign lock algorithm does not look like 有改动.
fn strip_lock_hash_fields(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    strip_hash_keys(&mut value);
    Some(canonical_json_bytes(&value))
}

fn strip_hash_keys(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            map.retain(|k, _| {
                let lower = k.to_ascii_lowercase();
                lower != "hash" && lower != "hashes"
            });
            for child in map.values_mut() {
                strip_hash_keys(child);
            }
        }
        serde_json::Value::Array(items) => {
            for child in items {
                strip_hash_keys(child);
            }
        }
        _ => {}
    }
}

fn canonical_json_bytes(value: &serde_json::Value) -> Vec<u8> {
    let mut out = Vec::new();
    write_canonical_json(value, &mut out);
    out
}

fn write_canonical_json(value: &serde_json::Value, out: &mut Vec<u8>) {
    match value {
        serde_json::Value::Null => out.extend_from_slice(b"null"),
        serde_json::Value::Bool(true) => out.extend_from_slice(b"true"),
        serde_json::Value::Bool(false) => out.extend_from_slice(b"false"),
        serde_json::Value::Number(n) => out.extend_from_slice(n.to_string().as_bytes()),
        serde_json::Value::String(s) => {
            out.extend_from_slice(serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into()).as_bytes());
        }
        serde_json::Value::Array(items) => {
            out.push(b'[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                write_canonical_json(item, out);
            }
            out.push(b']');
        }
        serde_json::Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push(b'{');
            for (i, key) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                out.extend_from_slice(
                    serde_json::to_string(key)
                        .unwrap_or_else(|_| "\"\"".into())
                        .as_bytes(),
                );
                out.push(b':');
                write_canonical_json(&map[*key], out);
            }
            out.push(b'}');
        }
    }
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), OpenError> {
    let root = canonicalize_or_absolute(src)?;
    let mut on_stack = HashSet::new();
    on_stack.insert(root.clone());
    copy_tree(src, dst, &root, &mut on_stack, false)
}

fn copy_skill_dir_skipping_lock(src: &Path, dst: &Path) -> Result<(), OpenError> {
    let root = canonicalize_or_absolute(src)?;
    let mut on_stack = HashSet::new();
    on_stack.insert(root.clone());
    copy_tree(src, dst, &root, &mut on_stack, true)
}

fn copy_tree(
    src: &Path,
    dst: &Path,
    root: &Path,
    on_stack: &mut HashSet<PathBuf>,
    skip_lock: bool,
) -> Result<(), OpenError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let name = entry.file_name();
        if skip_lock && name.to_str() == Some("skills-lock.json") {
            continue;
        }
        let to = dst.join(&name);
        copy_entry(&from, &to, root, on_stack, skip_lock)?;
    }
    Ok(())
}

fn copy_entry(
    from: &Path,
    to: &Path,
    root: &Path,
    on_stack: &mut HashSet<PathBuf>,
    skip_lock: bool,
) -> Result<(), OpenError> {
    let meta = fs::symlink_metadata(from)?;
    if is_symlink_or_junction(&meta) {
        let target = resolve_link_target(from)?;
        if !target.starts_with(root) {
            return Err(OpenError::Skill(format!(
                "symlink or junction escapes source root: {}",
                from.display()
            )));
        }
        if !on_stack.insert(target.clone()) {
            return Err(OpenError::Skill(format!(
                "symlink or junction cycle detected: {}",
                from.display()
            )));
        }
        let copy_result = (|| -> Result<(), OpenError> {
            let target_meta = fs::symlink_metadata(&target)?;
            let target_ft = target_meta.file_type();
            if target_ft.is_dir() {
                copy_tree(&target, to, root, on_stack, skip_lock)?;
            } else if target_ft.is_file() {
                if let Some(parent) = to.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::copy(&target, to)?;
            }
            Ok(())
        })();
        on_stack.remove(&target);
        return copy_result;
    }

    let ft = meta.file_type();
    if ft.is_dir() {
        let canon = canonicalize_or_absolute(from)?;
        if !on_stack.insert(canon.clone()) {
            return Err(OpenError::Skill(format!(
                "symlink or junction cycle detected: {}",
                from.display()
            )));
        }
        let copy_result = copy_tree(from, to, root, on_stack, skip_lock);
        on_stack.remove(&canon);
        copy_result?;
    } else if ft.is_file() {
        fs::copy(from, to)?;
    }
    Ok(())
}

fn is_symlink_or_junction(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn resolve_link_target(path: &Path) -> Result<PathBuf, OpenError> {
    match fs::canonicalize(path) {
        Ok(p) => Ok(strip_verbatim_prefix(p)),
        Err(e) => Err(OpenError::Skill(format!(
            "could not resolve symlink or junction {}: {e}",
            path.display()
        ))),
    }
}

fn strip_verbatim_prefix(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{register_agent, scan_skills, AgentRegistration};
    use crate::open::write_profile;
    use crate::profile::MachineProfile;
    use std::fs::File;

    fn write_skill(slot: &Path, name: &str, body: &str) {
        let dir = slot.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), body).unwrap();
    }

    fn open_paths_in(config: &Path, program: &Path) -> OpenPaths {
        OpenPaths::new(config.to_path_buf(), program.to_path_buf())
    }

    fn seed_profile(config: &Path, library: &Path, machine_name: &str) {
        let profile = MachineProfile {
            machine_name: machine_name.into(),
            library_path: library.to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config).unwrap();
        write_profile(&config.join("profile.toml"), &profile).unwrap();
    }

    fn find_group<'a>(
        page: &'a crate::agent::SkillPage,
        agent_id: &str,
        source: &str,
    ) -> &'a crate::agent::SkillGroup {
        let agent = page.agents.iter().find(|a| a.id == agent_id).unwrap();
        agent.slots[0]
            .groups
            .iter()
            .find(|g| g.source == source)
            .unwrap()
    }

    #[test]
    fn import_one_skill_writes_library_and_expected_without_abs_paths() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# demo\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        import_skill(
            &paths,
            &slot.path().to_string_lossy(),
            "demo",
            &["cursor".into()],
            &[],
        )
        .unwrap();

        assert!(library.join("skills/demo/SKILL.md").is_file());
        let expected_text = fs::read_to_string(library.join(EXPECTED_INSTALL_FILE)).unwrap();
        assert!(!expected_text.contains(":\\"));
        assert!(!expected_text.contains(slot.path().to_string_lossy().as_ref()));
        let entries = load_expected_install(&library).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "demo");
        assert_eq!(entries[0].agents, vec!["cursor"]);
        assert!(entries[0].machines.is_empty());

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let consistent = find_group(&page, "cursor", "consistent");
        assert!(consistent.skills.iter().any(|s| s.name == "demo"));
        let _ = home;
    }

    #[test]
    fn read_skill_preview_prefers_slot_then_library() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# library body\n").unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# slot body\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());

        let from_slot = read_skill_preview(
            &paths,
            "demo",
            Some(&slot.path().to_string_lossy()),
        )
        .unwrap();
        assert_eq!(from_slot.origin, "slot");
        assert!(from_slot.markdown.contains("slot body"));

        let from_lib = read_skill_preview(&paths, "demo", None).unwrap();
        assert_eq!(from_lib.origin, "library");
        assert!(from_lib.markdown.contains("library body"));
    }

    #[test]
    fn scan_without_install_shows_not_installed_and_slot_empty() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let slot = tempfile::tempdir().unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        let before = snapshot_slot(slot.path());
        let page = scan_skills(&paths, home.path(), "").unwrap();
        let after = snapshot_slot(slot.path());
        assert_eq!(before, after);
        assert!(!slot.path().join("demo").exists());

        let missing = find_group(&page, "cursor", "notInstalled");
        assert_eq!(missing.skills.len(), 1);
        assert_eq!(missing.skills[0].name, "demo");
    }

    #[test]
    fn expected_install_skips_rewrite_when_unchanged() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# demo\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        let expected_path = library.join(EXPECTED_INSTALL_FILE);
        let before = fs::metadata(&expected_path).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();
        let after_set = fs::metadata(&expected_path).unwrap().modified().unwrap();
        assert_eq!(before, after_set, "identical set_expected_install must not rewrite");

        let _ = scan_skills(&paths, home.path(), "").unwrap();
        let after_scan = fs::metadata(&expected_path).unwrap().modified().unwrap();
        assert_eq!(
            before, after_scan,
            "reconcile with matching agents must not rewrite"
        );
    }

    #[test]
    fn skill_already_in_another_directory_of_the_same_agent_is_not_uninstalled() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        fs::create_dir_all(library.join("skills/only-lib")).unwrap();
        fs::write(library.join("skills/only-lib/SKILL.md"), "# only\n").unwrap();
        let has_it = tempfile::tempdir().unwrap();
        let empty = tempfile::tempdir().unwrap();
        write_skill(has_it.path(), "demo", "# demo\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        for slot in [has_it.path(), empty.path()] {
            register_agent(
                &paths,
                AgentRegistration {
                    id: "cursor".into(),
                    display_name: "Grok Build".into(),
                    slot_path: slot.to_string_lossy().into_owned(),
                    writable: true,
                    also_reads: None,
                },
            )
            .unwrap();
        }
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();
        set_expected_install(&paths, "only-lib", &["cursor".into()], &[]).unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let agent = page.agents.iter().find(|agent| agent.id == "cursor").unwrap();
        assert_eq!(agent.slots.len(), 2);
        for slot in &agent.slots {
            let missing = slot.groups.iter().find(|group| group.source == "notInstalled").unwrap();
            assert!(missing.skills.iter().all(|skill| skill.name != "demo"));
            assert!(missing.skills.iter().any(|skill| skill.name == "only-lib"));
        }
        assert!(agent.slots.iter().any(|slot| {
            slot.groups.iter().any(|group| {
                group.source == "consistent"
                    && group.skills.iter().any(|skill| skill.name == "demo")
            })
        }));
    }

    #[test]
    fn install_writes_slot_consistent_and_removes_temp() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let slot = tempfile::tempdir().unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        install_skill(&paths, &slot.path().to_string_lossy(), "demo").unwrap();

        assert!(slot.path().join("demo/SKILL.md").is_file());
        let leftovers: Vec<_> = fs::read_dir(slot.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with(".agenttools-tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "temp left behind: {leftovers:?}");

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let consistent = find_group(&page, "cursor", "consistent");
        assert!(consistent.skills.iter().any(|s| s.name == "demo"));
        assert!(find_group(&page, "cursor", "notInstalled")
            .skills
            .is_empty());
    }

    #[test]
    fn rename_failure_keeps_temp_directory() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# new\n").unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# old\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        // Hold the existing skill file open so replacing the directory fails on Windows.
        let lock = File::open(slot.path().join("demo/SKILL.md")).unwrap();
        let result = install_skill(&paths, &slot.path().to_string_lossy(), "demo");
        match result {
            Err(OpenError::Skill(msg)) => {
                assert!(
                    msg.contains("temporary directory left at"),
                    "error should name temp dir: {msg}"
                );
                let marker = "temporary directory left at ";
                let temp_path = msg.split(marker).nth(1).unwrap().trim();
                assert!(
                    Path::new(temp_path).is_dir(),
                    "temp dir should remain: {temp_path}"
                );
                assert!(Path::new(temp_path).join("SKILL.md").is_file());
            }
            Ok(()) => {
                // Environment did not lock; force a visible failure by making slot a file.
                drop(lock);
                // Clean any successful install from an unlocked environment, then
                // simulate failure: put a file where the skill directory must go.
                let _ = fs::remove_dir_all(slot.path().join("demo"));
                for entry in fs::read_dir(slot.path()).unwrap() {
                    let p = entry.unwrap().path();
                    if p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with(".agenttools-"))
                    {
                        let _ = fs::remove_dir_all(&p);
                    }
                }
                fs::write(slot.path().join("demo"), "blocker").unwrap();
                let err = install_skill(&paths, &slot.path().to_string_lossy(), "demo").unwrap_err();
                let msg = err.to_string();
                assert!(msg.contains("temporary directory left at"), "{msg}");
                let temp_path = msg
                    .split("temporary directory left at ")
                    .nth(1)
                    .unwrap()
                    .trim();
                assert!(Path::new(temp_path).is_dir());
                return;
            }
            Err(other) => panic!("unexpected error: {other}"),
        }
        drop(lock);
    }

    #[test]
    fn expected_without_machine_applies_to_all_profiles_sharing_library() {
        let library = tempfile::tempdir().unwrap();
        fs::create_dir_all(library.path().join("skills/demo")).unwrap();
        fs::write(library.path().join("skills/demo/SKILL.md"), "# demo\n").unwrap();

        let config_a = tempfile::tempdir().unwrap();
        let config_b = tempfile::tempdir().unwrap();
        let program_a = tempfile::tempdir().unwrap();
        let program_b = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();

        seed_profile(config_a.path(), library.path(), "pc-a");
        seed_profile(config_b.path(), library.path(), "pc-b");
        let paths_a = open_paths_in(config_a.path(), program_a.path());
        let paths_b = open_paths_in(config_b.path(), program_b.path());

        for (paths, slot) in [(&paths_a, slot_a.path()), (&paths_b, slot_b.path())] {
            register_agent(
                paths,
                AgentRegistration {
                    id: "cursor".into(),
                    display_name: "Cursor".into(),
                    slot_path: slot.to_string_lossy().into_owned(),
                    writable: true,
                    also_reads: None,
                },
            )
            .unwrap();
        }

        // Empty machines → both PCs expect install.
        set_expected_install(&paths_a, "demo", &["cursor".into()], &[]).unwrap();
        let page_a = scan_skills(&paths_a, home.path(), "").unwrap();
        let page_b = scan_skills(&paths_b, home.path(), "").unwrap();
        assert_eq!(find_group(&page_a, "cursor", "notInstalled").skills.len(), 1);
        assert_eq!(find_group(&page_b, "cursor", "notInstalled").skills.len(), 1);

        // Machine list names the other PC → this PC is not expected.
        set_expected_install(&paths_a, "demo", &["cursor".into()], &["pc-b".into()]).unwrap();
        let page_a2 = scan_skills(&paths_a, home.path(), "").unwrap();
        let page_b2 = scan_skills(&paths_b, home.path(), "").unwrap();
        assert!(find_group(&page_a2, "cursor", "notInstalled")
            .skills
            .is_empty());
        assert_eq!(find_group(&page_b2, "cursor", "notInstalled").skills.len(), 1);
    }

    #[test]
    fn crlf_and_lf_bodies_hash_equal() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        fs::write(a.path().join("SKILL.md"), "line1\r\nline2\r\n").unwrap();
        fs::write(b.path().join("SKILL.md"), "line1\nline2\n").unwrap();
        assert_eq!(content_hash(a.path()).unwrap(), content_hash(b.path()).unwrap());
    }

    #[test]
    fn no_bulk_import_api_compiles_as_single_name_only() {
        // import_skill takes one &str skill name — covered by the signature and other tests.
        let _ = import_skill as fn(&OpenPaths, &str, &str, &[String], &[String]) -> Result<(), OpenError>;
    }

    #[test]
    fn import_skills_imports_each_name() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "alpha", "# a\n");
        write_skill(slot.path(), "beta", "# b\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        import_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["alpha".into(), "beta".into()],
            &["cursor".into()],
            &[],
        )
        .unwrap();

        assert!(library.join("skills/alpha/SKILL.md").is_file());
        assert!(library.join("skills/beta/SKILL.md").is_file());
        let entries = load_expected_install(&library).unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "beta"]);

        let err = import_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &[],
            &["cursor".into()],
            &[],
        )
        .unwrap_err();
        assert!(err.to_string().contains("skill names are required"), "{err}");
    }

    #[test]
    fn install_skill_to_slots_installs_each_given_slot() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        install_skill_to_slots(
            &paths,
            "demo",
            &[
                slot_a.path().to_string_lossy().into_owned(),
                slot_b.path().to_string_lossy().into_owned(),
            ],
        )
        .unwrap();

        assert!(slot_a.path().join("demo/SKILL.md").is_file());
        assert!(slot_b.path().join("demo/SKILL.md").is_file());

        let err = install_skill_to_slots(&paths, "demo", &[]).unwrap_err();
        assert!(err.to_string().contains("slot paths are required"), "{err}");
    }

    fn seed_modified_pair(
        config: &Path,
        program: &Path,
        library_body: &str,
        slot_body: &str,
    ) -> (OpenPaths, tempfile::TempDir, PathBuf) {
        let library = program.join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), library_body).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", slot_body);
        seed_profile(config, &library, "pc-a");
        let paths = open_paths_in(config, program);
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        (paths, slot, library)
    }

    #[test]
    fn list_diff_returns_paths_without_writing_slot() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let (paths, slot, library) = seed_modified_pair(
            config.path(),
            program.path(),
            "# library\n",
            "# slot\n",
        );
        fs::write(library.join("skills/demo/extra.md"), "lib extra\n").unwrap();
        fs::write(slot.path().join("demo/extra.md"), "slot extra\n").unwrap();
        fs::write(library.join("skills/demo/only-lib.md"), "only lib\n").unwrap();

        let before = snapshot_slot(slot.path());
        let diff = list_skill_diff_files(&paths, &slot.path().to_string_lossy(), "demo").unwrap();
        let after = snapshot_slot(slot.path());
        assert_eq!(before, after);
        assert_eq!(
            diff,
            vec![
                "SKILL.md".to_string(),
                "extra.md".to_string(),
                "only-lib.md".to_string()
            ]
        );
    }

    #[test]
    fn read_diff_file_left_is_library_right_is_slot() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let (paths, slot, _) = seed_modified_pair(
            config.path(),
            program.path(),
            "# library body\n",
            "# slot body\n",
        );

        let sides = read_skill_diff_file(
            &paths,
            &slot.path().to_string_lossy(),
            "demo",
            "SKILL.md",
        )
        .unwrap();
        assert_eq!(sides.relative_path, "SKILL.md");
        assert_eq!(sides.library_text, "# library body\n");
        assert_eq!(sides.slot_text, "# slot body\n");
    }

    #[test]
    fn overwrite_from_library_makes_slot_consistent() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let (paths, slot, library) = seed_modified_pair(
            config.path(),
            program.path(),
            "# library\n",
            "# slot\n",
        );
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        overwrite_from_library(&paths, &slot.path().to_string_lossy(), "demo").unwrap();

        assert_eq!(
            fs::read_to_string(slot.path().join("demo/SKILL.md")).unwrap(),
            fs::read_to_string(library.join("skills/demo/SKILL.md")).unwrap()
        );
        let page = scan_skills(&paths, home.path(), "").unwrap();
        let consistent = find_group(&page, "cursor", "consistent");
        assert!(consistent.skills.iter().any(|s| s.name == "demo"));
        assert!(find_group(&page, "cursor", "modified").skills.is_empty());
    }

    #[test]
    fn adopt_from_slot_replaces_library_body() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let (paths, slot, library) = seed_modified_pair(
            config.path(),
            program.path(),
            "# library\n",
            "# slot wins\n",
        );
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        adopt_from_slot(&paths, &slot.path().to_string_lossy(), "demo").unwrap();

        assert_eq!(
            fs::read_to_string(library.join("skills/demo/SKILL.md")).unwrap(),
            "# slot wins\n"
        );
        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert!(find_group(&page, "cursor", "consistent")
            .skills
            .iter()
            .any(|s| s.name == "demo"));
    }

    #[test]
    fn adopt_captures_lock_entry_and_overwrite_merges_it() {
        let home_a = tempfile::tempdir().unwrap();
        let slot_a = home_a.path().join(".agents/skills");
        fs::create_dir_all(slot_a.join("demo")).unwrap();
        fs::write(slot_a.join("demo/SKILL.md"), "# upgraded\n").unwrap();
        fs::write(
            home_a.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"demo":{"commit":"newcommit","source":"mattpocock/skills","skillFolderHash":"newhash"}}}"#,
        )
        .unwrap();

        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# old library\n").unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用".into(),
                slot_path: slot_a.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        adopt_from_slot(&paths, &slot_a.to_string_lossy(), "demo").unwrap();
        assert_eq!(
            fs::read_to_string(library.join("skills/demo/SKILL.md")).unwrap(),
            "# upgraded\n"
        );
        let cached = crate::skills_cli::load_library_lock_entry(&library, "demo").unwrap();
        assert_eq!(cached["commit"], "newcommit");

        // PC B: stale lock, then overwrite from library.
        let home_b = tempfile::tempdir().unwrap();
        let slot_b = home_b.path().join(".agents/skills");
        fs::create_dir_all(slot_b.join("demo")).unwrap();
        fs::write(slot_b.join("demo/SKILL.md"), "# stale body\n").unwrap();
        let lock_b = home_b.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_b,
            r#"{"version":3,"skills":{"demo":{"commit":"oldcommit","source":"mattpocock/skills"},"other":{"source":"keep"}}}"#,
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "general-b".into(),
                display_name: "B".into(),
                slot_path: slot_b.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        overwrite_from_library(&paths, &slot_b.to_string_lossy(), "demo").unwrap();
        assert_eq!(
            fs::read_to_string(slot_b.join("demo/SKILL.md")).unwrap(),
            "# upgraded\n"
        );
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&lock_b).unwrap()).unwrap();
        assert_eq!(after["skills"]["demo"]["commit"], "newcommit");
        assert_eq!(after["skills"]["demo"]["skillFolderHash"], "newhash");
        assert!(after["skills"].get("other").is_some());
    }

    #[test]
    fn newline_only_and_ignored_names_do_not_count_as_modified() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "line1\nline2\n").unwrap();
        fs::create_dir_all(library.join("skills/demo/__pycache__")).unwrap();
        fs::write(library.join("skills/demo/__pycache__/x.pyc"), b"lib").unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "line1\r\nline2\r\n");
        fs::create_dir_all(slot.path().join("demo/__pycache__")).unwrap();
        fs::write(slot.path().join("demo/__pycache__/x.pyc"), b"slot").unwrap();
        fs::write(slot.path().join("demo/.DS_Store"), b"slot-ds").unwrap();
        fs::write(slot.path().join("demo/Thumbs.db"), b"slot-thumbs").unwrap();
        fs::create_dir_all(slot.path().join("demo/.git")).unwrap();
        fs::write(slot.path().join("demo/.git/config"), b"slot-git").unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        let diff = list_skill_diff_files(&paths, &slot.path().to_string_lossy(), "demo").unwrap();
        assert!(diff.is_empty(), "diff should be empty: {diff:?}");
        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert!(find_group(&page, "cursor", "consistent")
            .skills
            .iter()
            .any(|s| s.name == "demo"));
        assert!(find_group(&page, "cursor", "modified").skills.is_empty());
    }

    #[test]
    fn lock_hash_fields_alone_do_not_count_as_modified() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        fs::write(
            library.join("skills/demo/skills-lock.json"),
            r#"{"skills":["demo"],"hash":"aaa","meta":{"hashes":{"demo":"111"}}}"#,
        )
        .unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# demo\n");
        fs::write(
            slot.path().join("demo/skills-lock.json"),
            r#"{"skills":["demo"],"hash":"bbb","meta":{"hashes":{"demo":"222"}}}"#,
        )
        .unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();

        let diff = list_skill_diff_files(&paths, &slot.path().to_string_lossy(), "demo").unwrap();
        assert!(diff.is_empty(), "diff should be empty: {diff:?}");
        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert!(find_group(&page, "cursor", "consistent")
            .skills
            .iter()
            .any(|s| s.name == "demo"));
    }

    fn snapshot_slot(slot: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
        let mut map = BTreeMap::new();
        if !slot.exists() {
            return map;
        }
        fn walk(dir: &Path, map: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in fs::read_dir(dir).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, map);
                } else if path.is_file() {
                    map.insert(path.clone(), fs::read(&path).unwrap());
                }
            }
        }
        walk(slot, &mut map);
        map
    }

    fn seed_two_agents(
        config: &Path,
        program: &Path,
        slot_a: &Path,
        slot_b: &Path,
    ) -> OpenPaths {
        let library = program.join("data");
        fs::create_dir_all(&library).unwrap();
        seed_profile(config, &library, "pc-a");
        let paths = open_paths_in(config, program);
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot_a.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: slot_b.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        paths
    }

    #[test]
    fn copy_keeps_source_and_writes_same_content_to_target() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "demo", "# demo\n");
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        let result = copy_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert_eq!(result.copied, vec!["demo".to_string()]);
        assert!(result.needs_confirm.is_empty());
        assert!(slot_a.path().join("demo/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(slot_a.path().join("demo/SKILL.md")).unwrap(),
            fs::read_to_string(slot_b.path().join("demo/SKILL.md")).unwrap()
        );
    }

    #[test]
    fn copy_conflict_does_not_overwrite_and_lists_same_diff_paths() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "demo", "# source\n");
        write_skill(slot_b.path(), "demo", "# target\n");
        fs::write(slot_a.path().join("demo/extra.md"), "src extra\n").unwrap();
        fs::write(slot_b.path().join("demo/extra.md"), "tgt extra\n").unwrap();
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        let result = copy_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert!(result.copied.is_empty());
        assert_eq!(result.needs_confirm, vec!["demo".to_string()]);
        assert_eq!(
            fs::read_to_string(slot_b.path().join("demo/SKILL.md")).unwrap(),
            "# target\n"
        );

        let diff = list_skill_copy_diff_files(
            &paths,
            &slot_a.path().to_string_lossy(),
            &slot_b.path().to_string_lossy(),
            "demo",
        )
        .unwrap();
        assert_eq!(
            diff,
            vec!["SKILL.md".to_string(), "extra.md".to_string()]
        );

        copy_skills_overwrite(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(slot_b.path().join("demo/SKILL.md")).unwrap(),
            "# source\n"
        );
    }

    #[test]
    fn migrate_deletes_source_only_after_successful_copy() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "demo", "# demo\n");
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        let result = migrate_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert_eq!(result.copied, vec!["demo".to_string()]);
        assert!(!slot_a.path().join("demo").exists());
        assert!(slot_b.path().join("demo/SKILL.md").is_file());
    }

    #[test]
    fn migrate_keeps_source_when_copy_fails() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "demo", "# demo\n");
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: false,
                also_reads: None,
            },
        )
        .unwrap();

        let err = migrate_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap_err();
        assert!(err.to_string().contains("read-only"), "{err}");
        assert!(slot_a.path().join("demo/SKILL.md").is_file());
        assert!(!slot_b.path().join("demo").exists());
    }

    #[test]
    fn migrate_keeps_source_when_needs_confirm() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "demo", "# source\n");
        write_skill(slot_b.path(), "demo", "# target\n");
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        let result = migrate_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert_eq!(result.needs_confirm, vec!["demo".to_string()]);
        assert!(slot_a.path().join("demo/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(slot_b.path().join("demo/SKILL.md")).unwrap(),
            "# target\n"
        );
    }

    #[test]
    fn copy_multiple_names_in_one_call() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "alpha", "# a\n");
        write_skill(slot_a.path(), "beta", "# b\n");
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        let result = copy_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["alpha".into(), "beta".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();
        assert_eq!(result.copied, vec!["alpha".to_string(), "beta".to_string()]);
        assert!(slot_b.path().join("alpha/SKILL.md").is_file());
        assert!(slot_b.path().join("beta/SKILL.md").is_file());
    }

    #[test]
    fn copy_does_not_carry_lock_and_reclassifies_by_content() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "locked", "# locked\n");
        fs::write(
            slot_a.path().join("skills-lock.json"),
            r#"{"skills":["locked"]}"#,
        )
        .unwrap();
        fs::write(
            slot_a.path().join("locked/skills-lock.json"),
            r#"{"skills":["locked"],"hash":"aaa"}"#,
        )
        .unwrap();
        let paths = seed_two_agents(config.path(), program.path(), slot_a.path(), slot_b.path());

        copy_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["locked".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();

        assert!(!slot_b.path().join("skills-lock.json").exists());
        assert!(!slot_b.path().join("locked/skills-lock.json").exists());
        assert!(slot_b.path().join("locked/SKILL.md").is_file());

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let local = find_group(&page, "codex", "localOnly");
        assert!(local.skills.iter().any(|s| s.name == "locked"));
        let external = find_group(&page, "codex", "external");
        assert!(!external.skills.iter().any(|s| s.name == "locked"));
    }

    #[test]
    fn copy_matching_library_body_scans_as_consistent() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        write_skill(slot_a.path(), "demo", "# demo\n");
        fs::write(
            slot_a.path().join("skills-lock.json"),
            r#"{"skills":["demo"]}"#,
        )
        .unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["codex".into()], &[]).unwrap();

        copy_skills(
            &paths,
            &slot_a.path().to_string_lossy(),
            &["demo".into()],
            &slot_b.path().to_string_lossy(),
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert!(find_group(&page, "codex", "consistent")
            .skills
            .iter()
            .any(|s| s.name == "demo"));
        assert!(!find_group(&page, "codex", "external")
            .skills
            .iter()
            .any(|s| s.name == "demo"));
    }

    #[test]
    fn delete_library_skills_removes_body_meta_and_expected() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# library\n").unwrap();
        write_skill(slot.path(), "demo", "# slot\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        set_expected_install(&paths, "demo", &["cursor".into()], &[]).unwrap();
        set_skill_meta(
            &paths,
            "demo",
            SKILL_SCOPE_PROJECT,
            "agenttools",
            "note",
            "",
        )
        .unwrap();

        let preview = preview_delete_library_skills(&paths, &["demo".into()]).unwrap();
        assert_eq!(preview.still_on_slots, vec!["demo".to_string()]);
        assert!(!preview.warnings.is_empty());

        delete_library_skills(&paths, &["demo".into()]).unwrap();
        assert!(!library.join("skills/demo").exists());
        assert!(load_expected_install(&library).unwrap().is_empty());
        assert!(load_skill_meta(&library).unwrap().is_empty());
        assert!(slot.path().join("demo/SKILL.md").is_file());
    }

    #[test]
    fn delete_library_skills_multi_when_not_on_slots() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        for name in ["alpha", "beta"] {
            fs::create_dir_all(library.join("skills").join(name)).unwrap();
            fs::write(
                library.join("skills").join(name).join("SKILL.md"),
                format!("# {name}\n"),
            )
            .unwrap();
        }
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());

        let preview =
            preview_delete_library_skills(&paths, &["alpha".into(), "beta".into()]).unwrap();
        assert!(preview.still_on_slots.is_empty());

        delete_library_skills(&paths, &["alpha".into(), "beta".into()]).unwrap();
        assert!(!library.join("skills/alpha").exists());
        assert!(!library.join("skills/beta").exists());
    }

    #[test]
    fn delete_slot_keeps_library_body() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# library\n").unwrap();
        write_skill(slot.path(), "demo", "# slot\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["demo".into()],
            false,
        )
        .unwrap();

        assert!(!slot.path().join("demo").exists());
        assert_eq!(
            fs::read_to_string(library.join("skills/demo/SKILL.md")).unwrap(),
            "# library\n"
        );
    }

    #[test]
    fn also_delete_library_single_only_and_rejects_multi() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/alpha")).unwrap();
        fs::write(library.join("skills/alpha/SKILL.md"), "# a\n").unwrap();
        fs::create_dir_all(library.join("skills/beta")).unwrap();
        fs::write(library.join("skills/beta/SKILL.md"), "# b\n").unwrap();
        write_skill(slot.path(), "alpha", "# a\n");
        write_skill(slot.path(), "beta", "# b\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["alpha".into()],
            true,
        )
        .unwrap();
        assert!(!slot.path().join("alpha").exists());
        assert!(!library.join("skills/alpha").exists());

        write_skill(slot.path(), "alpha", "# a\n");
        fs::create_dir_all(library.join("skills/alpha")).unwrap();
        fs::write(library.join("skills/alpha/SKILL.md"), "# a\n").unwrap();

        let err = delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["alpha".into(), "beta".into()],
            true,
        )
        .unwrap_err();
        assert!(
            err.to_string().contains("also_delete_library"),
            "{err}"
        );
        assert!(slot.path().join("alpha/SKILL.md").is_file());
        assert!(slot.path().join("beta/SKILL.md").is_file());
        assert!(library.join("skills/alpha/SKILL.md").is_file());
        assert!(library.join("skills/beta/SKILL.md").is_file());
    }

    #[test]
    fn preview_last_copy_without_library() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        write_skill(slot.path(), "solo", "# solo\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let preview = preview_delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["solo".into()],
        )
        .unwrap();
        assert_eq!(preview.last_copy_without_library, vec!["solo".to_string()]);
        assert!(preview.in_library.is_empty());
        assert!(preview
            .warnings
            .iter()
            .any(|w| w.contains("删了就没了")));
    }

    #[test]
    fn preview_external_warns_about_tool_restore() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/locked")).unwrap();
        fs::write(library.join("skills/locked/SKILL.md"), "# locked\n").unwrap();
        write_skill(slot.path(), "locked", "# locked\n");
        fs::write(
            slot.path().join("skills-lock.json"),
            r#"{"skills":["locked"]}"#,
        )
        .unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let preview = preview_delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["locked".into()],
        )
        .unwrap();
        assert_eq!(preview.external, vec!["locked".to_string()]);
        assert_eq!(preview.in_library, vec!["locked".to_string()]);
        assert!(preview
            .warnings
            .iter()
            .any(|w| w.contains("工具更新可能把目录补回来")));
    }

    #[test]
    fn delete_multiple_names_from_slot() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        write_skill(slot.path(), "alpha", "# a\n");
        write_skill(slot.path(), "beta", "# b\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        delete_slot_skills(
            &paths,
            &slot.path().to_string_lossy(),
            &["alpha".into(), "beta".into()],
            false,
        )
        .unwrap();
        assert!(!slot.path().join("alpha").exists());
        assert!(!slot.path().join("beta").exists());
    }

    #[test]
    fn import_all_local_skips_library_and_prefers_general_source() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/already")).unwrap();
        fs::write(library.join("skills/already/SKILL.md"), "# already\n").unwrap();

        let general = tempfile::tempdir().unwrap();
        let cursor = tempfile::tempdir().unwrap();
        write_skill(general.path(), "fresh", "# general fresh\n");
        write_skill(cursor.path(), "fresh", "# cursor fresh\n");
        write_skill(cursor.path(), "already", "# cursor already\n");
        write_skill(cursor.path(), "only-cursor", "# only\n");

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: cursor.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用 Agent".into(),
                slot_path: general.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let home = tempfile::tempdir().unwrap();
        let preview = preview_import_all_local_skills(&paths, home.path()).unwrap();
        assert!(preview.skipped_in_library.iter().any(|n| n == "already"));
        assert!(!preview.to_import.iter().any(|i| i.skill_name == "already"));
        let fresh = preview
            .to_import
            .iter()
            .find(|i| i.skill_name == "fresh")
            .unwrap();
        assert_eq!(fresh.source_agent_id, "general");
        assert!(fresh.present_agent_ids.contains(&"cursor".to_string()));
        assert!(preview
            .to_import
            .iter()
            .any(|i| i.skill_name == "only-cursor"));

        let result = import_all_local_skills(&paths, home.path(), &[]).unwrap();
        assert!(result.imported.iter().any(|n| n == "fresh"));
        assert!(result.imported.iter().any(|n| n == "only-cursor"));
        assert!(result.skipped_in_library.iter().any(|n| n == "already"));
        assert_eq!(
            fs::read_to_string(library.join("skills/fresh/SKILL.md")).unwrap(),
            "# general fresh\n"
        );
        assert_eq!(
            fs::read_to_string(library.join("skills/already/SKILL.md")).unwrap(),
            "# already\n"
        );
        let expected = load_expected_install(&library).unwrap();
        let fresh_exp = expected.iter().find(|e| e.name == "fresh").unwrap();
        assert!(fresh_exp.agents.contains(&"general".to_string()));
        assert!(fresh_exp.agents.contains(&"cursor".to_string()));
    }

    #[test]
    fn skill_meta_persists_and_clears_default_global() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());

        set_skill_meta(
            &paths,
            "demo",
            SKILL_SCOPE_PROJECT,
            "eco-nexus",
            "仅该仓库",
            "",
        )
        .unwrap();
        let loaded = load_skill_meta(&library).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].scope, SKILL_SCOPE_PROJECT);
        assert_eq!(loaded[0].project, "eco-nexus");

        set_skill_meta(&paths, "demo", SKILL_SCOPE_TEMP, "", "试一下", "2026-04-01").unwrap();
        let loaded = load_skill_meta(&library).unwrap();
        assert_eq!(loaded[0].scope, SKILL_SCOPE_TEMP);
        assert_eq!(loaded[0].expires, "2026-04-01");

        set_skill_meta(&paths, "demo", SKILL_SCOPE_GLOBAL, "", "", "").unwrap();
        assert!(load_skill_meta(&library).unwrap().is_empty());
        assert!(!library.join("skill-meta.toml").exists());
    }

    #[test]
    fn skill_starred_persists_and_survives_scope_clear() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());

        set_skill_starred(&paths, "demo", true).unwrap();
        let loaded = load_skill_meta(&library).unwrap();
        assert_eq!(loaded.len(), 1);
        assert!(loaded[0].starred);
        assert_eq!(loaded[0].scope, SKILL_SCOPE_GLOBAL);

        set_skill_meta(
            &paths,
            "demo",
            SKILL_SCOPE_PROJECT,
            "eco",
            "",
            "",
        )
        .unwrap();
        let loaded = load_skill_meta(&library).unwrap();
        assert!(loaded[0].starred);
        assert_eq!(loaded[0].scope, SKILL_SCOPE_PROJECT);

        set_skill_meta(&paths, "demo", SKILL_SCOPE_GLOBAL, "", "", "").unwrap();
        let loaded = load_skill_meta(&library).unwrap();
        assert_eq!(loaded.len(), 1);
        assert!(loaded[0].starred);

        set_skill_starred(&paths, "demo", false).unwrap();
        assert!(load_skill_meta(&library).unwrap().is_empty());
    }

    #[test]
    fn validate_skill_name_accepts_normal_and_rejects_bad() {
        assert_eq!(validate_skill_name("my-skill").unwrap(), "my-skill");
        assert_eq!(validate_skill_name("skill.v2").unwrap(), "skill.v2");
        assert_eq!(validate_skill_name("  spaced").unwrap(), "spaced");

        for bad in [
            "",
            ".",
            "..",
            "a/b",
            "a\\b",
            "foo.",
            "foo ",
            "  trailing  ",
            "CON",
            "con",
            "Con.txt",
            "PRN",
            "AUX",
            "NUL.md",
            "COM1",
            "com9.skill",
            "LPT1",
            "lpt9.bak",
        ] {
            let err = validate_skill_name(bad).unwrap_err();
            assert!(
                err.to_string().contains("invalid") || err.to_string().contains("required"),
                "expected reject for {bad:?}, got {err}"
            );
        }
    }

    #[test]
    fn install_skill_rejects_reserved_name() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let slot = tempfile::tempdir().unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let err = install_skill(&paths, &slot.path().to_string_lossy(), "NUL").unwrap_err();
        assert!(err.to_string().contains("invalid"), "{err}");
        assert!(!slot.path().join("NUL").exists());
    }

    #[test]
    fn import_skill_rejects_unregistered_slot() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# demo\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());

        let err = import_skill(
            &paths,
            &slot.path().to_string_lossy(),
            "demo",
            &["cursor".into()],
            &[],
        )
        .unwrap_err();
        assert!(err.to_string().contains("not registered"), "{err}");
        assert!(!library.join("skills/demo").exists());
    }

    #[test]
    fn import_skill_rejects_invalid_name() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let err = import_skill(
            &paths,
            &slot.path().to_string_lossy(),
            "COM1",
            &["cursor".into()],
            &[],
        )
        .unwrap_err();
        assert!(err.to_string().contains("invalid"), "{err}");
    }

    fn make_dir_link(target: &Path, link: &Path) -> bool {
        #[cfg(windows)]
        {
            let status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    &link.to_string_lossy(),
                    &target.to_string_lossy(),
                ])
                .status();
            matches!(status, Ok(s) if s.success())
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, link).is_ok()
        }
    }

    #[test]
    fn copy_dir_rejects_symlink_or_junction_outside_root() {
        let src = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.txt"), "secret\n").unwrap();
        let link = src.path().join("escape");
        if !make_dir_link(outside.path(), &link) {
            return;
        }
        let dst = tempfile::tempdir().unwrap();
        let err = copy_dir_all(src.path(), dst.path()).unwrap_err();
        assert!(
            err.to_string().contains("escapes source root"),
            "{err}"
        );
        assert!(!dst.path().join("escape").exists());
    }

    #[test]
    fn copy_dir_copies_internal_symlink_or_junction_once() {
        let src = tempfile::tempdir().unwrap();
        let nested = src.path().join("nested");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("SKILL.md"), "# nested\n").unwrap();
        let link = src.path().join("alias");
        if !make_dir_link(&nested, &link) {
            return;
        }
        let dst = tempfile::tempdir().unwrap();
        copy_dir_all(src.path(), dst.path()).unwrap();
        assert_eq!(
            fs::read_to_string(dst.path().join("nested/SKILL.md")).unwrap(),
            "# nested\n"
        );
        assert_eq!(
            fs::read_to_string(dst.path().join("alias/SKILL.md")).unwrap(),
            "# nested\n"
        );
        assert!(!is_symlink_or_junction(
            &fs::symlink_metadata(dst.path().join("alias")).unwrap()
        ));
    }

    #[test]
    fn copy_dir_rejects_symlink_or_junction_cycle() {
        let src = tempfile::tempdir().unwrap();
        let a = src.path().join("a");
        fs::create_dir_all(&a).unwrap();
        let link = a.join("loop");
        if !make_dir_link(src.path(), &link) {
            return;
        }
        let dst = tempfile::tempdir().unwrap();
        let err = copy_dir_all(src.path(), dst.path()).unwrap_err();
        assert!(
            err.to_string().contains("cycle"),
            "{err}"
        );
    }

    #[test]
    fn import_current_machine_limits_expected_install() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "demo", "# demo\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        import_skill(
            &paths,
            &slot.path().to_string_lossy(),
            "demo",
            &["cursor".into()],
            &["pc-a".into()],
        )
        .unwrap();
        let entries = load_expected_install(&library).unwrap();
        assert_eq!(entries[0].machines, vec!["pc-a".to_string()]);
        assert!(is_expected_on_machine(&entries[0], "cursor", "pc-a"));
        assert!(!is_expected_on_machine(&entries[0], "cursor", "pc-b"));

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let missing_here = find_group(&page, "cursor", "notInstalled");
        assert!(missing_here.skills.is_empty());
    }

    #[test]
    fn ignored_local_skill_stays_on_disk_and_skips_import_all() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "private", "# private\n");
        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        set_skills_ignored(&paths, "cursor", &["private".into()], true).unwrap();
        let page = scan_skills(&paths, home.path(), "").unwrap();
        let local = find_group(&page, "cursor", "localOnly");
        assert!(local.skills.iter().any(|skill| skill.name == "private" && skill.ignored));
        let preview = preview_import_all_local_skills(&paths, home.path()).unwrap();
        assert!(!preview.to_import.iter().any(|item| item.skill_name == "private"));

        set_skills_ignored(&paths, "cursor", &["private".into()], false).unwrap();
        let preview = preview_import_all_local_skills(&paths, home.path()).unwrap();
        assert!(preview.to_import.iter().any(|item| item.skill_name == "private"));
    }

    #[test]
    fn import_all_skips_lock_tracked_skills() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let general = home.path().join(".agents/skills");
        fs::create_dir_all(&general).unwrap();
        write_skill(&general, "plain", "# plain\n");
        write_skill(&general, "ask-matt", "# npx\n");
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"skills":{"ask-matt":{"source":"mattpocock/skills"}}}"#,
        )
        .unwrap();

        let cursor = tempfile::tempdir().unwrap();
        write_skill(cursor.path(), "from-lock", "# locked\n");
        write_skill(cursor.path(), "ask-matt", "# also local\n");
        fs::write(
            cursor.path().join("skills-lock.json"),
            r#"{"skills":{"from-lock":{"source":"example/skills"}}}"#,
        )
        .unwrap();

        seed_profile(config.path(), &library, "pc-a");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用 Agent".into(),
                slot_path: general.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: cursor.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let preview = preview_import_all_local_skills(&paths, home.path()).unwrap();
        let names: Vec<&str> = preview
            .to_import
            .iter()
            .map(|item| item.skill_name.as_str())
            .collect();
        assert_eq!(names, vec!["ask-matt", "plain"]);
        let ask = preview
            .to_import
            .iter()
            .find(|item| item.skill_name == "ask-matt")
            .unwrap();
        assert_eq!(ask.source_agent_id, "cursor");
        assert_eq!(ask.present_agent_ids, vec!["cursor".to_string()]);
        assert!(!names.contains(&"from-lock"));
    }

    #[test]
    fn create_blank_skill_writes_library_only() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        seed_profile(config.path(), &library, "box");
        let paths = open_paths_in(config.path(), program.path());
        let name = create_blank_skill(&paths, "fresh").unwrap();
        assert_eq!(name, "fresh");
        assert!(library.join("skills").join("fresh").join("SKILL.md").is_file());
        let err = create_blank_skill(&paths, "fresh").unwrap_err();
        assert!(err.to_string().contains("已经有"));
    }
}
