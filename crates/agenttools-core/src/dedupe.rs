//! Cross-slot skill dedupe: discover same-name / same-hash copies and clean up.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::open::{load_profile, OpenError, OpenPaths};
use crate::skill::{
    content_hash, delete_slot_skills, import_skill, install_skill, list_library_skill_names,
    preview_delete_slot_skills, DeleteSkillsPreview,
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

/// Plan shown before cleaning selected name-duplicates.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DedupeCleanupPreview {
    pub skill_names: Vec<String>,
    /// Slot paths that keep an installed copy (first writable location when present).
    pub keep_slots: Vec<String>,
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
pub fn duplicate_skill_names(groups: &[DuplicateGroup]) -> Vec<String> {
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
/// Strategy: always keep the first writable slot when one exists. If the library
/// already has the body, that slot is retained and later reinstalled from the
/// library; otherwise it is imported into the library. Remove the skill from
/// every other registered writable slot. Read-only slots stay untouched.
pub fn preview_dedupe_cleanup(
    paths: &OpenPaths,
    skill_names: &[String],
) -> Result<DedupeCleanupPreview, OpenError> {
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
        .collect();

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
    let mut remove = Vec::new();
    let mut warnings = Vec::new();
    let mut delete_previews = Vec::new();
    let mut removals_by_slot: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for name in &selected {
        let Some(group) = name_groups.get(name.as_str()) else {
            warnings.push(format!("「{name}」不是跨槽同名重复，已跳过。"));
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        // Same keep-slot rule whether or not the library already has the body:
        // first writable location in the group (or none if all are read-only).
        let keep_slot = group
            .locations
            .iter()
            .find(|l| l.writable)
            .map(|l| l.slot_path.clone());
        if let Some(ref slot) = keep_slot {
            if !keep_slots.iter().any(|s| s == slot) {
                keep_slots.push(slot.clone());
            }
            if in_library {
                warnings.push(format!(
                    "「{name}」保留库正文与槽位 `{slot}`，卸其它可写槽位，再从库重装到保留槽位。"
                ));
            } else {
                warnings.push(format!(
                    "「{name}」库中无正文；将保留槽位 `{slot}` 并收入库，再卸其它槽位。"
                ));
            }
        }

        for loc in &group.locations {
            if !loc.writable {
                warnings.push(format!(
                    "「{name}」在只读槽位 {} 上，无法自动删除。",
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
        remove,
        warnings,
        delete_previews,
    })
}

/// Execute the dedupe plan: optional import from keep slot, delete extras, install from library
/// onto keep slot when library already had the body.
pub fn cleanup_duplicates(
    paths: &OpenPaths,
    skill_names: &[String],
) -> Result<(), OpenError> {
    let preview = preview_dedupe_cleanup(paths, skill_names)?;
    let groups = find_skill_duplicates(paths)?;
    let name_groups: HashMap<&str, &DuplicateGroup> = groups
        .iter()
        .filter(|g| g.kind == "name")
        .map(|g| (g.key.as_str(), g))
        .collect();

    for name in &preview.skill_names {
        let Some(group) = name_groups.get(name.as_str()) else {
            continue;
        };
        let in_library = group.locations.iter().any(|l| l.in_library);
        if !in_library {
            let Some(keep) = group.locations.iter().find(|l| l.writable) else {
                return Err(OpenError::Skill(format!(
                    "「{name}」没有可写槽位可用于收入库"
                )));
            };
            let agent_ids: Vec<String> = group
                .locations
                .iter()
                .map(|l| l.agent_id.clone())
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            import_skill(paths, &keep.slot_path, name, &agent_ids)?;
        }
    }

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
        let Some(keep) = group.locations.iter().find(|l| l.writable) else {
            // No writable slot: leave read-only copies alone; do not invent a slot.
            continue;
        };
        install_skill(paths, &keep.slot_path, name)?;
    }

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

        let preview = preview_dedupe_cleanup(&paths, &["shared".into()]).unwrap();
        let keep_a = slot_a.path().to_string_lossy().into_owned();
        assert_eq!(preview.keep_slots, vec![keep_a.clone()]);
        assert_eq!(preview.remove.len(), 1);
        assert_eq!(preview.remove[0].slot_path, slot_b.path().to_string_lossy());
        assert!(preview.warnings.iter().any(|w| {
            w.contains("保留库正文") && w.contains(&keep_a) && w.contains("从库重装")
        }));
        cleanup_duplicates(&paths, &["shared".into()]).unwrap();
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
