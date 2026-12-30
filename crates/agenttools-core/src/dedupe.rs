//! Cross-slot skill dedupe: discover same-name / same-hash copies and clean up.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::agent::{also_reads_by_agent, locs_share_load_set, DuplicateLocRef};
use crate::open::{load_profile, OpenError, OpenPaths};
use crate::skill::{
    content_hash, delete_slot_skills, install_skill, list_library_skill_names,
    load_expected_install, preview_delete_slot_skills, reconcile_expected_to_installed_agents,
    set_expected_install, DeleteSkillsPreview,
};

/// One place a duplicated skill appears.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateLocation {
    pub agent_id: String,
    pub agent_display_name: String,
    pub slot_path: String,
    pub skill_name: String,
    pub writable: bool,
    pub in_library: bool,
}

/// A set of locations that share a name or a content hash.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// `name` or `hash`.
    pub kind: String,
    /// Skill name, or short hash key.
    pub key: String,
    pub locations: Vec<DuplicateLocation>,
}

/// Which slot to keep for one duplicated skill name.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DedupeKeepChoice {
    pub skill_name: String,
    pub slot_path: String,
}

/// Plan shown before cleaning selected name-duplicates.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DedupeCleanupPreview {
    pub skill_names: Vec<String>,
    /// Slot paths that keep an installed copy.
    pub keep_slots: Vec<String>,
    /// Resolved keep choice per skill (after defaults / validation).
    pub keeps: Vec<DedupeKeepChoice>,
    /// Slot path + skill name pairs that will be deleted.
    pub remove: Vec<DedupeRemoval>,
    pub warnings: Vec<String>,
    pub delete_previews: Vec<DeleteSkillsPreview>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DedupeRemoval {
    pub slot_path: String,
    pub skill_name: String,
}

/// Prefer all also-read targets present in the group; else 通用 Agent; else first writable.
fn default_keep_locations<'a>(
    group: &'a DuplicateGroup,
    also_reads: &HashMap<String, Vec<String>>,
) -> Vec<&'a DuplicateLocation> {
    let agents_in_group: HashSet<&str> = group.locations.iter().map(|l| l.agent_id.as_str()).collect();
    let mut read_targets: HashSet<&str> = HashSet::new();
    for loc in &group.locations {
        if let Some(targets) = also_reads.get(&loc.agent_id) {
            for t in targets {
                if agents_in_group.contains(t.as_str()) {
                    read_targets.insert(t.as_str());
                }
            }
        }
    }
    if !read_targets.is_empty() {
        let keeps: Vec<_> = group
            .locations
            .iter()
            .filter(|l| l.writable && read_targets.contains(l.agent_id.as_str()))
            .collect();
        if !keeps.is_empty() {
            return keeps;
        }
    }
    group
        .locations
        .iter()
        .find(|l| l.writable && l.agent_id == "general")
        .or_else(|| group.locations.iter().find(|l| l.writable))
        .into_iter()
        .collect()
}

fn resolve_keep_locations<'a>(
    group: &'a DuplicateGroup,
    preferred_slot: Option<&str>,
    also_reads: &HashMap<String, Vec<String>>,
) -> Vec<&'a DuplicateLocation> {
    if let Some(slot) = preferred_slot.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(loc) = group
            .locations
            .iter()
            .find(|l| l.writable && l.slot_path == slot)
        {
            return vec![loc];
        }
    }
    default_keep_locations(group, also_reads)
}

fn keep_map_from_choices(choices: &[DedupeKeepChoice]) -> HashMap<&str, &str> {
    let mut map = HashMap::new();
    for choice in choices {
        let name = choice.skill_name.trim();
        let slot = choice.slot_path.trim();
        if name.is_empty() || slot.is_empty() {
            continue;
        }
        map.insert(name, slot);
    }
    map
}

/// Discover load-set same-name duplicates, multi-installs, and same-hash (info) groups.
///
/// - `name`: 可清理重复 — same name co-located in some reader's load set
/// - `multiInstall`: 多处安装 — same name across agents with no shared load set
/// - `hash`: same content, different names, only within a load set (not cleanup)
pub fn find_skill_duplicates(paths: &OpenPaths) -> Result<Vec<DuplicateGroup>, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let library_names: HashSet<String> = if library.as_os_str().is_empty() {
        HashSet::new()
    } else {
        list_library_skill_names(&library)?.into_iter().collect()
    };
    let also_reads = also_reads_by_agent(&profile.agents);
    let registered_ids: HashSet<String> = profile.agents.iter().map(|a| a.id.clone()).collect();

    let mut by_name: BTreeMap<String, Vec<DuplicateLocation>> = BTreeMap::new();
    let mut by_hash: BTreeMap<String, Vec<DuplicateLocation>> = BTreeMap::new();

    for agent in &profile.agents {
        for slot in &agent.slots {
            let slot_path = Path::new(&slot.path);
            if !slot_path.is_dir() {
                continue;
            }
            for entry in fs::read_dir(slot_path)? {
                let entry = entry?;
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
                    continue;
                };
                if name.starts_with(".agenttools-") {
                    continue;
                }
                if !path.join("SKILL.md").is_file() {
                    continue;
                }
                let loc = DuplicateLocation {
                    agent_id: agent.id.clone(),
                    agent_display_name: agent.display_name.clone(),
                    slot_path: slot.path.clone(),
                    skill_name: name.clone(),
                    writable: slot.writable,
                    in_library: library_names.contains(&name),
                };
                by_name.entry(name.clone()).or_default().push(loc.clone());
                let hash = content_hash(&path)?;
                by_hash.entry(hash).or_default().push(loc);
            }
        }
    }

    let mut groups = Vec::new();
    for (name, locs) in by_name {
        let distinct_slots: HashSet<&str> = locs.iter().map(|l| l.slot_path.as_str()).collect();
        if distinct_slots.len() < 2 {
            continue;
        }
        let refs: Vec<DuplicateLocRef<'_>> = locs
            .iter()
            .map(|l| DuplicateLocRef {
                agent_id: l.agent_id.as_str(),
                slot_path: l.slot_path.as_str(),
            })
            .collect();
        let kind = if locs_share_load_set(&refs, &also_reads, &registered_ids) {
            "name"
        } else {
            "multiInstall"
        };
        groups.push(DuplicateGroup {
            kind: kind.into(),
            key: name,
            locations: locs,
        });
    }

    for (hash, locs) in by_hash {
        let distinct: HashSet<(String, String)> = locs
            .iter()
            .map(|l| (l.slot_path.clone(), l.skill_name.clone()))
            .collect();
        if distinct.len() < 2 {
            continue;
        }
        let names: HashSet<&str> = locs.iter().map(|l| l.skill_name.as_str()).collect();
        if names.len() == 1 {
            continue;
        }
        let refs: Vec<DuplicateLocRef<'_>> = locs
            .iter()
            .map(|l| DuplicateLocRef {
                agent_id: l.agent_id.as_str(),
                slot_path: l.slot_path.as_str(),
            })
            .collect();
        if !locs_share_load_set(&refs, &also_reads, &registered_ids) {
            continue;
        }
        let short = if hash.len() >= 12 {
            hash[..12].to_string()
        } else {
            hash.clone()
        };
        groups.push(DuplicateGroup {
            kind: "hash".into(),
            key: short,
            locations: locs,
        });
    }

    Ok(groups)
}

/// Skill names that appear in at least one name-duplicate group.
#[cfg(test)]
fn duplicate_skill_names(groups: &[DuplicateGroup]) -> Vec<String> {
    let mut names: Vec<String> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| g.key.clone())
        .collect();
    names.sort();
    names.dedup();
    names
}

/// Preview cleanup for selected skill names that are load-set name duplicates.
///
/// Keep slots: use `keep_choices` when provided and valid (single override);
/// otherwise keep all also-read targets in the group, else 通用 Agent / first
/// writable. Other writable copies are removed; read-only slots stay untouched.
/// Never imports into the library — 收入库 stays an explicit user action.
/// Skips `multiInstall` groups (no shared load set).
pub fn preview_dedupe_cleanup(
    paths: &OpenPaths,
    skill_names: &[String],
    keep_choices: &[DedupeKeepChoice],
) -> Result<DedupeCleanupPreview, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let also_reads = also_reads_by_agent(&profile.agents);
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
        .collect();
    let multi_install: HashSet<&str> = groups
        .iter()
        .filter(|g| g.kind == "multiInstall")
        .map(|g| g.key.as_str())
        .collect();
    let preferred = keep_map_from_choices(keep_choices);

    let mut selected = Vec::new();
    for raw in skill_names {
        let name = raw.trim();
        if name.is_empty() {
            continue;
        }
        if !selected.iter().any(|n: &String| n == name) {
            selected.push(name.to_string());
        }
    }
    if selected.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }

    let mut keep_slots = Vec::new();
    let mut keeps = Vec::new();
    let mut remove = Vec::new();
    let mut warnings = Vec::new();
    let mut delete_previews = Vec::new();
    let mut removals_by_slot: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for name in &selected {
        if multi_install.contains(name.as_str()) {
            warnings.push(format!(
                "「{name}」是多处安装（无共载关系），不走去重清理；请用期望安装对齐。"
            ));
            continue;
        }
        let Some(group) = name_groups.get(name.as_str()) else {
            warnings.push(format!("「{name}」不是加载集内的同名可清理重复，已跳过。"));
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        let preferred_slot = preferred.get(name.as_str()).copied();
        let keep_locs = match preferred_slot {
            Some(slot)
                if group
                    .locations
                    .iter()
                    .any(|l| l.writable && l.slot_path == slot) =>
            {
                group
                    .locations
                    .iter()
                    .filter(|l| l.writable && l.slot_path == slot)
                    .collect::<Vec<_>>()
            }
            Some(_) => {
                warnings.push(format!(
                    "「{name}」指定要保留的槽位无效或只读，已改用默认保留规则。"
                ));
                default_keep_locations(group, &also_reads)
            }
            None => default_keep_locations(group, &also_reads),
        };
        let keep_slot_set: HashSet<&str> = keep_locs.iter().map(|l| l.slot_path.as_str()).collect();
        for keep in &keep_locs {
            if !keep_slots.iter().any(|s| s == &keep.slot_path) {
                keep_slots.push(keep.slot_path.clone());
            }
            keeps.push(DedupeKeepChoice {
                skill_name: name.clone(),
                slot_path: keep.slot_path.clone(),
            });
        }
        if !keep_locs.is_empty() {
            let keep_labels: Vec<&str> = keep_locs
                .iter()
                .map(|l| l.agent_display_name.as_str())
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            let keep_label = keep_labels.join("、");
            if in_library {
                warnings.push(format!(
                    "「{name}」保留「{keep_label}」，卸掉其它可写副本；库里已有正文时，会用库里的版本对齐保留的那一份。"
                ));
            } else {
                warnings.push(format!(
                    "「{name}」库里没有正文；只保留「{keep_label}」上的副本，卸掉其它可写副本，不会自动收入库。"
                ));
            }
        }

        for loc in &group.locations {
            if !loc.writable {
                warnings.push(format!(
                    "「{name}」在只读的 Agent「{}」上，无法自动删除。",
                    loc.agent_display_name
                ));
                continue;
            }
            if keep_slot_set.contains(loc.slot_path.as_str()) {
                continue;
            }
            remove.push(DedupeRemoval {
                slot_path: loc.slot_path.clone(),
                skill_name: name.clone(),
            });
            removals_by_slot
                .entry(loc.slot_path.clone())
                .or_default()
                .push(name.clone());
        }
    }

    for (slot_path, names) in &removals_by_slot {
        let preview = preview_delete_slot_skills(paths, slot_path, names)?;
        for w in &preview.warnings {
            if !warnings.iter().any(|x| x == w) {
                warnings.push(w.clone());
            }
        }
        delete_previews.push(preview);
    }

    Ok(DedupeCleanupPreview {
        skill_names: selected,
        keep_slots,
        keeps,
        remove,
        warnings,
        delete_previews,
    })
}

/// Execute the dedupe plan: delete extras; if the library already has the body,
/// reinstall onto keep slots. Does **not** import into the library.
pub fn cleanup_duplicates(
    paths: &OpenPaths,
    skill_names: &[String],
    keep_choices: &[DedupeKeepChoice],
) -> Result<(), OpenError> {
    let preview = preview_dedupe_cleanup(paths, skill_names, keep_choices)?;
    let profile = load_profile(&paths.config_dir)?;
    let also_reads = also_reads_by_agent(&profile.agents);
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
        .collect();
    let preferred = keep_map_from_choices(keep_choices);

    // Group removals by slot. Preview already omits keep slots.
    let mut by_slot: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for rem in &preview.remove {
        by_slot
            .entry(rem.slot_path.clone())
            .or_default()
            .push(rem.skill_name.clone());
    }
    for (slot, names) in by_slot {
        delete_slot_skills(paths, &slot, &names, false)?;
    }

    // When the library already had the body, reinstall onto keep slots so they
    // match the library after extras were deleted.
    for name in &preview.skill_names {
        let Some(group) = name_groups.get(name.as_str()) else {
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        if !in_library {
            continue;
        }
        for keep in resolve_keep_locations(group, preferred.get(name.as_str()).copied(), &also_reads)
        {
            install_skill(paths, &keep.slot_path, name)?;
        }
    }

    // Only adjust expected-install when the skill is already in the library.
    // Never create library/expected rows as a side effect of dedupe.
    // Converge agent list to keep agents; leave machines (安装范围) unchanged.
    let library = PathBuf::from(&profile.library_path);
    let existing_expected = load_expected_install(&library).unwrap_or_default();
    let mut keep_agents_by_skill: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for keep in &preview.keeps {
        let Some(group) = name_groups.get(keep.skill_name.as_str()) else {
            continue;
        };
        if !group.locations.iter().any(|l| l.in_library) {
            continue;
        }
        let Some(keep_loc) = group
            .locations
            .iter()
            .find(|l| l.slot_path == keep.slot_path)
        else {
            continue;
        };
        keep_agents_by_skill
            .entry(keep.skill_name.clone())
            .or_default()
            .insert(keep_loc.agent_id.clone());
    }
    for (skill_name, agent_ids) in keep_agents_by_skill {
        let machines = existing_expected
            .iter()
            .find(|e| e.name == skill_name)
            .map(|e| e.machines.clone())
            .unwrap_or_default();
        let agents: Vec<String> = agent_ids.into_iter().collect();
        set_expected_install(paths, &skill_name, &agents, &machines)?;
    }
    let _ = reconcile_expected_to_installed_agents(paths);

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{register_agent, AgentRegistration};
    use crate::open::OpenPaths;
    use crate::profile::MachineProfile;

    fn write_skill(slot: &Path, name: &str, body: &str) {
        let dir = slot.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), body).unwrap();
    }

    fn open_paths_in(config: &Path, program: &Path) -> OpenPaths {
        OpenPaths::new(config.to_path_buf(), program.to_path_buf())
    }

    #[test]
    fn finds_same_name_across_slots_and_cleans() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/shared")).unwrap();
        fs::write(library.join("skills/shared/SKILL.md"), "# shared lib\n").unwrap();

        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "shared", "# shared a\n");
        write_skill(slot_b.path(), "shared", "# shared b\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        // B is the read target; A also_reads B → load-set duplicate.
        register_agent(
            &paths,
            AgentRegistration {
                id: "b".into(),
                display_name: "B".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "a".into(),
                display_name: "A".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: Some(vec!["b".into()]),
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups.iter().any(|g| g.kind == "name" && g.key == "shared"));
        assert!(duplicate_skill_names(&groups).contains(&"shared".to_string()));

        let preview = preview_dedupe_cleanup(&paths, &["shared".into()], &[]).unwrap();
        let keep_b = slot_b.path().to_string_lossy().into_owned();
        assert_eq!(preview.keep_slots, vec![keep_b.clone()]);
        assert_eq!(preview.remove.len(), 1);
        assert_eq!(preview.remove[0].slot_path, slot_a.path().to_string_lossy());
        assert!(preview.warnings.iter().any(|w| {
            w.contains("保留「B」") && w.contains("库里已有正文")
        }));
        cleanup_duplicates(&paths, &["shared".into()], &[]).unwrap();
        // Read target kept and reinstalled from the library body.
        assert!(slot_b.path().join("shared/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(slot_b.path().join("shared/SKILL.md")).unwrap(),
            "# shared lib\n"
        );
        assert!(!slot_a.path().join("shared/SKILL.md").is_file());
        assert!(library.join("skills/shared/SKILL.md").is_file());
    }

    #[test]
    fn cleanup_can_keep_chosen_slot_and_prefers_general_by_default() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();

        let general = tempfile::tempdir().unwrap();
        let cursor = tempfile::tempdir().unwrap();
        write_skill(general.path(), "shared", "# general\n");
        write_skill(cursor.path(), "shared", "# cursor\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        // Register cursor first so "first writable" would be cursor without general preference.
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

        let default_preview =
            preview_dedupe_cleanup(&paths, &["shared".into()], &[]).unwrap();
        assert_eq!(
            default_preview.keeps[0].slot_path,
            general.path().to_string_lossy()
        );

        let keep_cursor = DedupeKeepChoice {
            skill_name: "shared".into(),
            slot_path: cursor.path().to_string_lossy().into_owned(),
        };
        cleanup_duplicates(&paths, &["shared".into()], &[keep_cursor]).unwrap();
        assert!(cursor.path().join("shared/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(cursor.path().join("shared/SKILL.md")).unwrap(),
            "# cursor\n"
        );
        assert!(!general.path().join("shared/SKILL.md").is_file());
        // Dedupe must not import into the library on its own.
        assert!(!library.join("skills/shared/SKILL.md").is_file());
        let expected = load_expected_install(&library).unwrap();
        assert!(expected.iter().all(|e| e.name != "shared"));
    }

    #[test]
    fn cleanup_without_library_only_deletes_extras() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();

        let general = tempfile::tempdir().unwrap();
        let cursor = tempfile::tempdir().unwrap();
        write_skill(general.path(), "shared", "# general\n");
        write_skill(cursor.path(), "shared", "# cursor\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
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

        let preview = preview_dedupe_cleanup(&paths, &["shared".into()], &[]).unwrap();
        assert!(preview.warnings.iter().any(|w| w.contains("不会自动收入库")));

        cleanup_duplicates(&paths, &["shared".into()], &[]).unwrap();
        assert!(general.path().join("shared/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(general.path().join("shared/SKILL.md")).unwrap(),
            "# general\n"
        );
        assert!(!cursor.path().join("shared/SKILL.md").is_file());
        assert!(!library.join("skills/shared/SKILL.md").is_file());
        let expected = load_expected_install(&library).unwrap();
        assert!(expected.iter().all(|e| e.name != "shared"));
    }

    #[test]
    fn cleanup_can_keep_second_slot_on_same_agent() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();

        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "shared", "# slot a\n");
        write_skill(slot_b.path(), "shared", "# slot b\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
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
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        let name_group = groups
            .iter()
            .find(|g| g.kind == "name" && g.key == "shared")
            .expect("same-name group across two slots");
        assert_eq!(name_group.locations.len(), 2);
        assert!(name_group.locations.iter().all(|l| l.agent_id == "cursor"));

        let keep_b = DedupeKeepChoice {
            skill_name: "shared".into(),
            slot_path: slot_b.path().to_string_lossy().into_owned(),
        };
        cleanup_duplicates(&paths, &["shared".into()], &[keep_b]).unwrap();
        assert!(!slot_a.path().join("shared/SKILL.md").is_file());
        assert!(slot_b.path().join("shared/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(slot_b.path().join("shared/SKILL.md")).unwrap(),
            "# slot b\n"
        );
    }

    #[test]
    fn finds_same_hash_different_names_only_in_load_set() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();

        let slot_a = tempfile::tempdir().unwrap();
        let slot_b = tempfile::tempdir().unwrap();
        write_skill(slot_a.path(), "one", "# same\n");
        write_skill(slot_b.path(), "two", "# same\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "b".into(),
                display_name: "B".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "a".into(),
                display_name: "A".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: Some(vec!["b".into()]),
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups.iter().any(|g| g.kind == "hash"));
    }

    #[test]
    fn general_plus_cursor_is_cleanup_duplicate() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/shared")).unwrap();
        fs::write(library.join("skills/shared/SKILL.md"), "# lib\n").unwrap();

        let general = tempfile::tempdir().unwrap();
        let cursor = tempfile::tempdir().unwrap();
        write_skill(general.path(), "shared", "# general changed\n");
        write_skill(cursor.path(), "shared", "# cursor changed\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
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
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: cursor.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None, // inherit preset → general
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups.iter().any(|g| g.kind == "name" && g.key == "shared"));
        assert!(!groups.iter().any(|g| g.kind == "multiInstall" && g.key == "shared"));

        let home = tempfile::tempdir().unwrap();
        let page = crate::agent::scan_skills(&paths, home.path(), "").unwrap();
        let lib = page
            .library_skills
            .iter()
            .find(|r| r.name == "shared")
            .unwrap();
        assert_eq!(
            lib.agent_statuses.get("general").map(String::as_str),
            Some("modified")
        );
        assert_eq!(
            lib.agent_statuses.get("cursor").map(String::as_str),
            Some("modified")
        );
    }

    #[test]
    fn general_plus_workbuddy_is_multi_install_not_cleanup() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/shared")).unwrap();
        fs::write(library.join("skills/shared/SKILL.md"), "# lib\n").unwrap();

        let general = tempfile::tempdir().unwrap();
        let workbuddy = tempfile::tempdir().unwrap();
        write_skill(general.path(), "shared", "# general changed\n");
        write_skill(workbuddy.path(), "shared", "# workbuddy changed\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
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
        register_agent(
            &paths,
            AgentRegistration {
                id: "workbuddy".into(),
                display_name: "WorkBuddy".into(),
                slot_path: workbuddy.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None, // preset empty
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups
            .iter()
            .any(|g| g.kind == "multiInstall" && g.key == "shared"));
        assert!(!groups.iter().any(|g| g.kind == "name" && g.key == "shared"));

        let preview = preview_dedupe_cleanup(&paths, &["shared".into()], &[]).unwrap();
        assert!(preview.remove.is_empty());
        assert!(preview.warnings.iter().any(|w| w.contains("多处安装")));
        assert!(general.path().join("shared/SKILL.md").is_file());
        assert!(workbuddy.path().join("shared/SKILL.md").is_file());

        let home = tempfile::tempdir().unwrap();
        let page = crate::agent::scan_skills(&paths, home.path(), "").unwrap();
        let lib = page
            .library_skills
            .iter()
            .find(|r| r.name == "shared")
            .unwrap();
        assert_eq!(
            lib.agent_statuses.get("general").map(String::as_str),
            Some("modified")
        );
        assert_eq!(
            lib.agent_statuses.get("workbuddy").map(String::as_str),
            Some("modified")
        );
    }
}
