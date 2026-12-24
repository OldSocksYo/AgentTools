//! Cross-slot skill dedupe: discover same-name / same-hash copies and clean up.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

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

/// Prefer 通用 Agent when present; otherwise the first writable location.
fn default_keep_location(group: &DuplicateGroup) -> Option<&DuplicateLocation> {
    group
        .locations
        .iter()
        .find(|l| l.writable && l.agent_id == "general")
        .or_else(|| group.locations.iter().find(|l| l.writable))
}

fn resolve_keep_location<'a>(
    group: &'a DuplicateGroup,
    preferred_slot: Option<&str>,
) -> Option<&'a DuplicateLocation> {
    if let Some(slot) = preferred_slot.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(loc) = group
            .locations
            .iter()
            .find(|l| l.writable && l.slot_path == slot)
        {
            return Some(loc);
        }
    }
    default_keep_location(group)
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

/// Discover same-name (across registered slots) and same-hash duplicates.
pub fn find_skill_duplicates(paths: &OpenPaths) -> Result<Vec<DuplicateGroup>, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let library_names: HashSet<String> = if library.as_os_str().is_empty() {
        HashSet::new()
    } else {
        list_library_skill_names(&library)?.into_iter().collect()
    };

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
        groups.push(DuplicateGroup {
            kind: "name".into(),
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
        // Skip pure name-duplicates already covered (same name everywhere).
        let names: HashSet<&str> = locs.iter().map(|l| l.skill_name.as_str()).collect();
        if names.len() == 1 {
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

/// Preview cleanup for selected skill names that are cross-slot name duplicates.
///
/// Keep slot: use `keep_choices` when provided and valid; otherwise prefer 通用
/// Agent, then the first writable location. Other writable copies are removed;
/// read-only slots stay untouched. Never imports into the library — 收入库 stays
/// an explicit user action.
pub fn preview_dedupe_cleanup(
    paths: &OpenPaths,
    skill_names: &[String],
    keep_choices: &[DedupeKeepChoice],
) -> Result<DedupeCleanupPreview, OpenError> {
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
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
        let Some(group) = name_groups.get(name.as_str()) else {
            warnings.push(format!("「{name}」不是多个 Agent 里的同名重复，已跳过。"));
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        let preferred_slot = preferred.get(name.as_str()).copied();
        let keep_loc = match preferred_slot {
            Some(slot)
                if group
                    .locations
                    .iter()
                    .any(|l| l.writable && l.slot_path == slot) =>
            {
                group
                    .locations
                    .iter()
                    .find(|l| l.writable && l.slot_path == slot)
            }
            Some(_) => {
                warnings.push(format!(
                    "「{name}」指定要保留的 Agent 无效或只读，已改用默认保留规则。"
                ));
                default_keep_location(group)
            }
            None => default_keep_location(group),
        };
        let keep_slot = keep_loc.map(|l| l.slot_path.clone());
        if let Some(keep) = keep_loc {
            if !keep_slots.iter().any(|s| s == &keep.slot_path) {
                keep_slots.push(keep.slot_path.clone());
            }
            keeps.push(DedupeKeepChoice {
                skill_name: name.clone(),
                slot_path: keep.slot_path.clone(),
            });
            let keep_label = &keep.agent_display_name;
            if in_library {
                warnings.push(format!(
                    "「{name}」保留「{keep_label}」，卸掉其它可写的 Agent；库里已有正文时，会用库里的版本对齐保留的那一份。"
                ));
            } else {
                warnings.push(format!(
                    "「{name}」库里没有正文；只保留「{keep_label}」上的这一份，卸掉其它 Agent，不会自动收入库。"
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
            if keep_slot.as_ref().is_some_and(|s| s == &loc.slot_path) {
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
/// reinstall onto the keep slot. Does **not** import into the library.
pub fn cleanup_duplicates(
    paths: &OpenPaths,
    skill_names: &[String],
    keep_choices: &[DedupeKeepChoice],
) -> Result<(), OpenError> {
    let preview = preview_dedupe_cleanup(paths, skill_names, keep_choices)?;
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
        .collect();
    let keep_by_name: HashMap<&str, &str> = preview
        .keeps
        .iter()
        .map(|k| (k.skill_name.as_str(), k.slot_path.as_str()))
        .collect();

    // Group removals by slot. Preview already omits the keep slot.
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

    // When the library already had the body, reinstall onto the keep slot so it
    // matches the library after extras were deleted.
    for name in &preview.skill_names {
        let Some(group) = name_groups.get(name.as_str()) else {
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        if !in_library {
            continue;
        }
        let Some(keep) = resolve_keep_location(group, keep_by_name.get(name.as_str()).copied())
        else {
            continue;
        };
        install_skill(paths, &keep.slot_path, name)?;
    }

    // Only adjust expected-install when the skill is already in the library.
    // Never create library/expected rows as a side effect of dedupe.
    let library = {
        let profile = load_profile(&paths.config_dir)?;
        PathBuf::from(&profile.library_path)
    };
    let existing_expected = load_expected_install(&library).unwrap_or_default();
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
        let machines = existing_expected
            .iter()
            .find(|e| e.name == keep.skill_name)
            .map(|e| e.machines.clone())
            .unwrap_or_default();
        set_expected_install(paths, &keep.skill_name, &[keep_loc.agent_id.clone()], &machines)?;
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
        register_agent(
            &paths,
            AgentRegistration {
                id: "a".into(),
                display_name: "A".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "b".into(),
                display_name: "B".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups.iter().any(|g| g.kind == "name" && g.key == "shared"));
        assert!(duplicate_skill_names(&groups).contains(&"shared".to_string()));

        let preview = preview_dedupe_cleanup(&paths, &["shared".into()], &[]).unwrap();
        let keep_a = slot_a.path().to_string_lossy().into_owned();
        assert_eq!(preview.keep_slots, vec![keep_a.clone()]);
        assert_eq!(preview.remove.len(), 1);
        assert_eq!(preview.remove[0].slot_path, slot_b.path().to_string_lossy());
        assert!(preview.warnings.iter().any(|w| {
            w.contains("保留「A」") && w.contains("库里已有正文")
        }));
        cleanup_duplicates(&paths, &["shared".into()], &[]).unwrap();
        // First writable slot is kept and reinstalled from the library body.
        assert!(slot_a.path().join("shared/SKILL.md").is_file());
        assert_eq!(
            fs::read_to_string(slot_a.path().join("shared/SKILL.md")).unwrap(),
            "# shared lib\n"
        );
        assert!(!slot_b.path().join("shared/SKILL.md").is_file());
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
    fn finds_same_hash_different_names() {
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
                id: "a".into(),
                display_name: "A".into(),
                slot_path: slot_a.path().to_string_lossy().into_owned(),
                writable: true,
            },
        )
        .unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "b".into(),
                display_name: "B".into(),
                slot_path: slot_b.path().to_string_lossy().into_owned(),
                writable: true,
            },
        )
        .unwrap();

        let groups = find_skill_duplicates(&paths).unwrap();
        assert!(groups.iter().any(|g| g.kind == "hash"));
    }
}
