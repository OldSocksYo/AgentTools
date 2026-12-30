//! Register Agents on this machine and read-only scan their skill slots.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::open::{
    canonicalize_or_absolute, load_profile, save_profile, OpenError, OpenPaths,
};
use crate::profile::{AgentDirTemplate, RegisteredAgent, RegisteredSlot};

/// Built-in preset definitions. Paths are relative to the injected home directory.
#[derive(Debug, Clone, Copy)]
struct PresetDef {
    id: &'static str,
    display_name: &'static str,
    /// Relative to home.
    slot_rel: &'static str,
    /// Agent ids whose slots this preset also loads at runtime (direct edges only).
    also_reads: &'static [&'static str],
}

const PRESETS: &[PresetDef] = &[
    PresetDef {
        id: "cursor",
        display_name: "Grok Build",
        slot_rel: ".cursor/skills",
        also_reads: &["general"],
    },
    PresetDef {
        id: "general",
        display_name: "通用 Agent",
        slot_rel: ".agents/skills",
        also_reads: &[],
    },
    PresetDef {
        id: "claude",
        display_name: "Claude Code",
        slot_rel: ".claude/skills",
        also_reads: &[],
    },
    PresetDef {
        id: "codex",
        display_name: "Codex",
        // Legacy directory only. Not a writable home, and not created when missing.
        slot_rel: ".codex/skills",
        also_reads: &[],
    },
    PresetDef {
        id: "qoder",
        display_name: "Qoder",
        slot_rel: ".qoder/skills",
        also_reads: &["general"],
    },
    PresetDef {
        id: "workbuddy",
        display_name: "WorkBuddy",
        slot_rel: ".workbuddy/skills",
        also_reads: &[],
    },
];

/// Resolve direct also-reads for a registered agent (preset default when unset).
pub fn resolved_also_reads(agent: &RegisteredAgent) -> Vec<String> {
    match &agent.also_reads {
        Some(ids) => ids
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != &agent.id)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect(),
        None => preset_by_id(&agent.id)
            .map(|p| {
                p.also_reads
                    .iter()
                    .map(|s| (*s).to_string())
                    .filter(|s| s != &agent.id)
                    .collect()
            })
            .unwrap_or_default(),
    }
}

/// agent_id → direct also-reads targets.
pub(crate) fn also_reads_by_agent(
    agents: &[RegisteredAgent],
) -> HashMap<String, Vec<String>> {
    let registered: HashSet<&str> = agents.iter().map(|a| a.id.as_str()).collect();
    let mut map = HashMap::new();
    for agent in agents {
        let targets: Vec<String> = resolved_also_reads(agent)
            .into_iter()
            .filter(|id| registered.contains(id.as_str()))
            .collect();
        map.insert(agent.id.clone(), targets);
    }
    map
}

/// True when at least two distinct slots in `locs` co-occur in some reader's load set.
pub(crate) fn locs_share_load_set(
    locs: &[DuplicateLocRef<'_>],
    also_reads: &HashMap<String, Vec<String>>,
    registered_ids: &HashSet<String>,
) -> bool {
    if locs.len() < 2 {
        return false;
    }
    for reader_id in registered_ids {
        let mut load_agents: HashSet<&str> = HashSet::new();
        load_agents.insert(reader_id.as_str());
        if let Some(targets) = also_reads.get(reader_id) {
            for t in targets {
                load_agents.insert(t.as_str());
            }
        }
        let mut slots = HashSet::new();
        for loc in locs {
            if load_agents.contains(loc.agent_id) {
                slots.insert(loc.slot_path);
            }
        }
        if slots.len() >= 2 {
            return true;
        }
    }
    false
}

/// Borrowed location fields used by load-set checks (avoids depending on dedupe types).
#[derive(Debug, Clone, Copy)]
pub(crate) struct DuplicateLocRef<'a> {
    pub agent_id: &'a str,
    pub slot_path: &'a str,
}

fn preset_by_id(id: &str) -> Option<&'static PresetDef> {
    PRESETS.iter().find(|p| p.id == id)
}

/// Built-in Agent preset offered for registration (path may not exist yet).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PresetOffer {
    pub id: String,
    pub display_name: String,
    pub slot_path: String,
    pub writable: bool,
    /// Default also-reads targets for this preset (may be empty).
    pub also_reads_agent_ids: Vec<String>,
    /// Whether the default slot directory already exists on disk.
    pub slot_exists: bool,
}

/// Input for registering a preset or a custom Agent.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentRegistration {
    pub id: String,
    pub display_name: String,
    pub slot_path: String,
    /// true = 可管理, false = 只读.
    pub writable: bool,
    /// When `Some`, store as explicit also-reads (empty = none). `None` = leave / inherit preset.
    #[serde(default)]
    pub also_reads: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillPage {
    pub agents: Vec<AgentScan>,
    pub preset_offers: Vec<PresetOffer>,
    /// Library inventory. Present even when no Agent is registered.
    #[serde(default)]
    pub library_skills: Vec<LibrarySkillRow>,
    /// Set when a personal skill directory template is illegal. Empty matches stay `None`.
    #[serde(default)]
    pub skill_dir_error: Option<String>,
}

/// One library skill and how it sits on each registered Agent.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySkillRow {
    pub name: String,
    pub description: String,
    pub expected_agents: Vec<String>,
    pub expected_machines: Vec<String>,
    pub also_read_collision: bool,
    pub scope: String,
    pub scope_project: String,
    pub scope_note: String,
    pub scope_expires: String,
    pub starred: bool,
    /// Library `SKILL.md` mtime as Unix milliseconds. `0` when unknown.
    #[serde(default)]
    pub modified_at_ms: i64,
    /// agentId → source (`consistent` / `notInstalled` / …)
    pub agent_statuses: BTreeMap<String, String>,
    /// Highest-priority status across agents, or `libraryOnly` when none apply.
    pub summary_source: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentScan {
    pub id: String,
    pub display_name: String,
    pub slots: Vec<SlotScan>,
    /// Resolved direct also-reads (preset default when unset on the profile).
    #[serde(default)]
    pub also_reads_agent_ids: Vec<String>,
    /// Sidebar hint only. Skill rows stay in their own directory.
    pub also_reads_note: Option<String>,
    /// Templates entered while adding a skill directory. Settings shows the matches.
    #[serde(default)]
    pub dir_templates: Vec<DirTemplateScan>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirTemplateScan {
    pub template: String,
    pub writable: bool,
    pub matches: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SlotScan {
    pub path: String,
    pub writable: bool,
    pub groups: Vec<SkillGroup>,
    /// Missing lock entries in this directory. `None` when this slot has nothing to repair.
    pub lock_repair: Option<crate::skills_cli::SkillLockRepairPlan>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillGroup {
    /// `localOnly`, `external`, `upgradable`, `notInstalled`, `consistent`, or `modified`.
    pub source: String,
    pub skills: Vec<SkillEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub name: String,
    pub also_read_collision: bool,
    pub in_library: bool,
    pub expected_agents: Vec<String>,
    pub expected_machines: Vec<String>,
    /// `global` | `project` | `temp` from library `skill-meta.toml`.
    pub scope: String,
    pub scope_project: String,
    pub scope_note: String,
    pub scope_expires: String,
    /// Favorite from library `skill-meta.toml`.
    #[serde(default)]
    pub starred: bool,
    /// `SKILL.md` mtime as Unix milliseconds. `0` when unknown.
    #[serde(default)]
    pub modified_at_ms: i64,
    /// One-line `description` from SKILL.md frontmatter. Empty when absent.
    pub description: String,
    /// Local profile says this local-only skill should not be offered for import.
    #[serde(default)]
    pub ignored: bool,
}


/// All built-in Agent presets under `home`. Missing dirs are still offered so the
/// user can register Grok Build / Claude / Codex / Qoder before the folder exists.
/// Codex is offered against the legacy `.codex/skills` path and is never writable.
/// Does not write the machine profile.
pub fn preset_offers(home: &Path) -> Vec<PresetOffer> {
    let mut offers = Vec::new();
    for preset in PRESETS {
        let slot = home.join(preset.slot_rel);
        let slot_exists = slot.is_dir();
        let slot_path = match canonicalize_or_absolute(&slot) {
            Ok(p) => p.to_string_lossy().into_owned(),
            Err(_) => slot.to_string_lossy().into_owned(),
        };
        offers.push(PresetOffer {
            id: preset.id.to_string(),
            display_name: preset.display_name.to_string(),
            slot_path,
            writable: preset.id != "codex",
            also_reads_agent_ids: preset
                .also_reads
                .iter()
                .map(|s| (*s).to_string())
                .collect(),
            slot_exists,
        });
    }
    offers
}

/// Persist an Agent (preset or custom) into the machine profile.
///
/// New ids that start with `custom-` are replaced with a generated
/// `custom-{nanos}-{pid}` id. Updating an existing id keeps the caller's id.
/// Preset ids that do not start with `custom-` stay unchanged.
pub fn register_agent(paths: &OpenPaths, registration: AgentRegistration) -> Result<(), OpenError> {
    let id = registration.id.trim();
    let display_name = registration.display_name.trim();
    let slot_path_raw = registration.slot_path.trim();
    if id.is_empty() {
        return Err(OpenError::ProfileWrite("agent id is required".into()));
    }
    if display_name.is_empty() {
        return Err(OpenError::ProfileWrite("display name is required".into()));
    }
    if slot_path_raw.is_empty() {
        return Err(OpenError::ProfileWrite("slot path is required".into()));
    }

    let absolute = canonicalize_or_absolute(Path::new(slot_path_raw))?;
    let absolute_str = absolute.to_string_lossy().into_owned();

    let mut profile = load_profile(&paths.config_dir)?;
    let id = if id.starts_with("custom-") && !profile.agents.iter().any(|a| a.id == id) {
        generate_custom_agent_id()
    } else {
        id.to_string()
    };
    // Missing legacy Codex dir is not created and is not stored as a slot.
    let legacy = is_codex_legacy_slot(&absolute_str);
    let skip_slot = id == "codex" && legacy && !Path::new(&absolute_str).is_dir();
    let writable = if legacy { false } else { registration.writable };

    if !skip_slot {
        if let Some(owner) = profile.agents.iter().find(|a| {
            a.id != id
                && a.slots
                    .iter()
                    .any(|s| paths_equal(&s.path, &absolute_str))
        }) {
            return Err(OpenError::ProfileWrite(format!(
                "这个目录已经属于「{}」",
                owner.display_name
            )));
        }
    }

    let also_reads = registration.also_reads.as_ref().map(|ids| {
        ids.iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != &id)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
    });

    if let Some(existing) = profile.agents.iter_mut().find(|a| a.id == id) {
        existing.display_name = display_name.to_string();
        if let Some(ids) = also_reads {
            existing.also_reads = Some(ids);
        }
        if !skip_slot {
            if let Some(slot) = existing.slots.iter_mut().find(|s| paths_equal(&s.path, &absolute_str))
            {
                slot.writable = writable;
            } else {
                existing.slots.push(RegisteredSlot {
                    path: absolute_str,
                    writable,
                });
            }
        }
    } else if skip_slot {
        profile.agents.push(RegisteredAgent {
            id,
            display_name: display_name.to_string(),
            slots: vec![],
            also_reads,
        });
    } else {
        profile.agents.push(RegisteredAgent {
            id,
            display_name: display_name.to_string(),
            slots: vec![RegisteredSlot {
                path: absolute_str,
                writable,
            }],
            also_reads,
        });
    }

    save_profile(&paths.config_dir, &profile)
}

/// Set explicit also-reads for a registered agent. Empty clears all edges.
///
/// Targets must be other registered agents. Stored as `Some(...)` so an empty
/// list stays distinct from "inherit preset default".
pub fn set_agent_also_reads(
    paths: &OpenPaths,
    agent_id: &str,
    also_reads: &[String],
) -> Result<(), OpenError> {
    let agent_id = agent_id.trim();
    if agent_id.is_empty() {
        return Err(OpenError::ProfileWrite("agent id is required".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    let registered: HashSet<String> = profile.agents.iter().map(|a| a.id.clone()).collect();
    if !registered.contains(agent_id) {
        return Err(OpenError::ProfileWrite(format!(
            "unknown agent id `{agent_id}`"
        )));
    }
    let mut cleaned = BTreeSet::new();
    for raw in also_reads {
        let id = raw.trim();
        if id.is_empty() || id == agent_id {
            continue;
        }
        if !registered.contains(id) {
            return Err(OpenError::ProfileWrite(format!(
                "也会读取的目标「{id}」尚未登记"
            )));
        }
        cleaned.insert(id.to_string());
    }
    let Some(agent) = profile.agents.iter_mut().find(|a| a.id == agent_id) else {
        return Err(OpenError::ProfileWrite(format!(
            "unknown agent id `{agent_id}`"
        )));
    };
    agent.also_reads = Some(cleaned.into_iter().collect());
    save_profile(&paths.config_dir, &profile)
}

/// Drop one skill directory from an agent. Does not delete files.
///
/// The last directory unregisters the agent, except Codex, which stays with
/// zero slots so the sidebar can say its skills live on 通用 Agent.
pub fn remove_agent_slot(
    paths: &OpenPaths,
    agent_id: &str,
    slot_path: &str,
) -> Result<(), OpenError> {
    let agent_id = agent_id.trim();
    let slot_path_raw = slot_path.trim();
    if agent_id.is_empty() {
        return Err(OpenError::ProfileWrite("agent id is required".into()));
    }
    if slot_path_raw.is_empty() {
        return Err(OpenError::ProfileWrite("slot path is required".into()));
    }
    let absolute = canonicalize_or_absolute(Path::new(slot_path_raw))?;
    let absolute_str = absolute.to_string_lossy().into_owned();

    let mut profile = load_profile(&paths.config_dir)?;
    let Some(agent) = profile.agents.iter_mut().find(|a| a.id == agent_id) else {
        return Err(OpenError::ProfileWrite(format!(
            "unknown agent id `{agent_id}`"
        )));
    };
    let before = agent.slots.len();
    agent.slots.retain(|s| {
        !paths_equal(&s.path, &absolute_str) && !paths_equal(&s.path, slot_path_raw)
    });
    if agent.slots.len() == before {
        return Err(OpenError::ProfileWrite(
            "没有这个技能目录".into(),
        ));
    }
    let drop_agent = agent.slots.is_empty() && agent_id != "codex";
    if drop_agent {
        profile.agents.retain(|a| a.id != agent_id);
        profile
            .agent_dir_templates
            .retain(|row| row.agent_id != agent_id);
    }
    save_profile(&paths.config_dir, &profile)
}

/// Rewrite saved Cursor labels, keep Codex's legacy slot read-only, and make
/// sure 通用 Agent exists when Codex is registered. Does not copy skill files
/// and does not create `.codex/skills`.
pub(crate) fn reconcile_machine_profile(paths: &OpenPaths, home: &Path) -> Result<(), OpenError> {
    let mut profile = load_profile(&paths.config_dir)?;
    let mut dirty = false;

    for agent in &mut profile.agents {
        if agent.id == "cursor" && agent.display_name != "Grok Build" {
            agent.display_name = "Grok Build".into();
            dirty = true;
        }
    }
    for client in &mut profile.mcp_clients {
        if client.id == "cursor" && client.display_name != "Grok Build" {
            client.display_name = "Grok Build".into();
            dirty = true;
        }
    }

    if let Some(codex) = profile.agents.iter_mut().find(|a| a.id == "codex") {
        let mut next = Vec::new();
        for slot in codex.slots.drain(..) {
            if !is_codex_legacy_slot(&slot.path) {
                next.push(slot);
                continue;
            }
            if !Path::new(&slot.path).is_dir() {
                dirty = true;
                continue;
            }
            if slot.writable {
                dirty = true;
                next.push(RegisteredSlot {
                    path: slot.path,
                    writable: false,
                });
            } else {
                next.push(slot);
            }
        }
        codex.slots = next;
    }

    if ensure_general_for_codex(&mut profile, home)? {
        dirty = true;
    }

    if dirty {
        save_profile(&paths.config_dir, &profile)?;
    }
    Ok(())
}

/// When Codex is registered and 通用 Agent is not, register `~/.agents/skills`,
/// creating the empty directory if needed. A path already owned by someone else
/// is left alone.
fn ensure_general_for_codex(profile: &mut crate::profile::MachineProfile, home: &Path) -> Result<bool, OpenError> {
    if !profile.agents.iter().any(|a| a.id == "codex") {
        return Ok(false);
    }
    if profile.agents.iter().any(|a| a.id == "general") {
        return Ok(false);
    }
    let dir = home.join(".agents").join("skills");
    fs::create_dir_all(&dir)?;
    let absolute = canonicalize_or_absolute(&dir)?;
    let absolute_str = absolute.to_string_lossy().into_owned();
    if profile.agents.iter().any(|a| {
        a.slots
            .iter()
            .any(|s| paths_equal(&s.path, &absolute_str))
    }) {
        return Ok(false);
    }
    profile.agents.push(RegisteredAgent {
        id: "general".into(),
        display_name: "通用 Agent".into(),
        slots: vec![RegisteredSlot {
            path: absolute_str,
            writable: true,
        }],
        also_reads: None,
    });
    Ok(true)
}

fn is_codex_legacy_slot(path: &str) -> bool {
    let norm = path
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase();
    norm.ends_with("/.codex/skills") || norm == ".codex/skills"
}

fn sidebar_note(
    agent_id: &str,
    slot_paths: &[String],
    also_reads: &[String],
    agents: &[RegisteredAgent],
) -> Option<String> {
    if agent_id == "codex" && !slot_paths.iter().any(|p| is_codex_legacy_slot(p)) {
        return Some("技能在通用 Agent".into());
    }
    if also_reads.is_empty() {
        return None;
    }
    let labels: Vec<String> = also_reads
        .iter()
        .map(|id| {
            agents
                .iter()
                .find(|a| a.id == *id)
                .map(|a| a.display_name.clone())
                .unwrap_or_else(|| id.clone())
        })
        .collect();
    if labels.len() == 1 && also_reads[0] == "general" {
        return Some("也会加载通用 Agent".into());
    }
    Some(format!("也会加载 {}", labels.join("、")))
}

/// Remove an Agent from the machine profile only. Does not delete slot
/// directories or library skills. Unknown id is an error.
pub fn unregister_agent(paths: &OpenPaths, agent_id: &str) -> Result<(), OpenError> {
    let agent_id = agent_id.trim();
    if agent_id.is_empty() {
        return Err(OpenError::ProfileWrite("agent id is required".into()));
    }

    let mut profile = load_profile(&paths.config_dir)?;
    let before = profile.agents.len();
    profile.agents.retain(|a| a.id != agent_id);
    if profile.agents.len() == before {
        return Err(OpenError::ProfileWrite(format!(
            "unknown agent id `{agent_id}`"
        )));
    }
    profile
        .agent_dir_templates
        .retain(|row| row.agent_id != agent_id);
    save_profile(&paths.config_dir, &profile)
}

fn generate_custom_agent_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    format!("custom-{nanos}-{pid}")
}

/// Personal skill directory templates plus the directories they match right now.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillDirTemplateStatus {
    pub templates: Vec<String>,
    pub matches: Vec<String>,
    /// Set when a line is illegal. Matches stay empty so a bad template is not "no hits".
    pub error: Option<String>,
}

fn template_status(home: &Path, templates: &[String]) -> SkillDirTemplateStatus {
    match crate::skill_dir::resolve_skill_dir_templates(home, templates) {
        Ok(matches) => SkillDirTemplateStatus {
            templates: templates.to_vec(),
            matches,
            error: None,
        },
        Err(err) => SkillDirTemplateStatus {
            templates: templates.to_vec(),
            matches: Vec::new(),
            error: Some(err),
        },
    }
}

/// Read the legacy global template list. Does not seed a default and does not register slots.
pub fn skill_dir_template_status(
    paths: &OpenPaths,
    home: &Path,
) -> Result<SkillDirTemplateStatus, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let lines = profile.skill_dir_templates.clone().unwrap_or_default();
    Ok(template_status(home, &lines))
}

/// Save templates. An illegal line is not written; the error is returned on the status.
pub fn set_skill_dir_templates(
    paths: &OpenPaths,
    home: &Path,
    lines: Vec<String>,
) -> Result<SkillDirTemplateStatus, OpenError> {
    let cleaned: Vec<String> = lines
        .into_iter()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect();
    let status = template_status(home, &cleaned);
    if status.error.is_some() {
        return Ok(status);
    }
    let mut profile = load_profile(&paths.config_dir)?;
    profile.skill_dir_templates = Some(cleaned);
    save_profile(&paths.config_dir, &profile)?;
    Ok(status)
}

/// Save a path template on this agent and add the directories it matches now.
/// Does not create directories. A later scan adds new matches and keeps old slots.
pub fn add_agent_dir_template(
    paths: &OpenPaths,
    home: &Path,
    registration: AgentRegistration,
) -> Result<(), OpenError> {
    let id = registration.id.trim();
    let display_name = registration.display_name.trim();
    let template = registration.slot_path.trim();
    if id.is_empty() {
        return Err(OpenError::ProfileWrite("agent id is required".into()));
    }
    if display_name.is_empty() {
        return Err(OpenError::ProfileWrite("display name is required".into()));
    }
    if template.is_empty() {
        return Err(OpenError::ProfileWrite("slot path is required".into()));
    }
    let matched =
        crate::skill_dir::resolve_dir_template(home, template).map_err(OpenError::ProfileWrite)?;

    let mut profile = load_profile(&paths.config_dir)?;
    let id = if id.starts_with("custom-") && !profile.agents.iter().any(|agent| agent.id == id) {
        generate_custom_agent_id()
    } else {
        id.to_string()
    };
    let writable = registration.writable;
    if let Some(existing) = profile.agents.iter_mut().find(|agent| agent.id == id) {
        existing.display_name = display_name.to_string();
    } else {
        profile.agents.push(RegisteredAgent {
            id: id.clone(),
            display_name: display_name.to_string(),
            slots: vec![],
            also_reads: None,
        });
    }
    if let Some(row) = profile
        .agent_dir_templates
        .iter_mut()
        .find(|row| row.agent_id == id && row.template == template)
    {
        row.writable = writable;
    } else {
        profile.agent_dir_templates.push(AgentDirTemplate {
            agent_id: id.clone(),
            template: template.to_string(),
            writable,
        });
    }
    let agent_idx = profile
        .agents
        .iter()
        .position(|agent| agent.id == id)
        .ok_or_else(|| OpenError::ProfileWrite("agent id is required".into()))?;
    for path in matched {
        push_new_slot(&mut profile, agent_idx, path, writable);
    }
    save_profile(&paths.config_dir, &profile)
}

/// Forget one template and drop this agent's directories that the template matches.
/// A directory still matched by another template on the same agent stays.
/// Does not delete the folders on disk.
pub fn remove_agent_dir_template(
    paths: &OpenPaths,
    home: &Path,
    agent_id: &str,
    template: &str,
) -> Result<(), OpenError> {
    let agent_id = agent_id.trim();
    let template = template.trim();
    if agent_id.is_empty() || template.is_empty() {
        return Err(OpenError::ProfileWrite("没有这条模板".into()));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    let before = profile.agent_dir_templates.len();
    profile
        .agent_dir_templates
        .retain(|row| !(row.agent_id == agent_id && row.template == template));
    if profile.agent_dir_templates.len() == before {
        return Err(OpenError::ProfileWrite("没有这条模板".into()));
    }
    let still: Vec<String> = profile
        .agent_dir_templates
        .iter()
        .filter(|row| row.agent_id == agent_id)
        .map(|row| row.template.clone())
        .collect();
    if let Some(agent) = profile.agents.iter_mut().find(|agent| agent.id == agent_id) {
        agent.slots.retain(|slot| {
            let claimed = crate::skill_dir::slot_matches_template(home, template, &slot.path)
                .unwrap_or(false);
            if !claimed {
                return true;
            }
            still.iter().any(|other| {
                crate::skill_dir::slot_matches_template(home, other, &slot.path).unwrap_or(false)
            })
        });
    }
    let templates_left = profile
        .agent_dir_templates
        .iter()
        .any(|row| row.agent_id == agent_id);
    let drop_agent = !templates_left
        && profile
            .agents
            .iter()
            .find(|agent| agent.id == agent_id)
            .is_some_and(|agent| agent.slots.is_empty() && agent_id != "codex");
    if drop_agent {
        profile.agents.retain(|agent| agent.id != agent_id);
        profile
            .agent_dir_templates
            .retain(|row| row.agent_id != agent_id);
    }
    save_profile(&paths.config_dir, &profile)
}

/// Move a leftover global template onto Grok Build, then add newly matched directories.
/// Does not create agents or directories, and does not remove slots that no longer match.
pub fn attach_discovered_skill_slots(
    paths: &OpenPaths,
    home: &Path,
) -> Result<Option<String>, OpenError> {
    let mut profile = load_profile(&paths.config_dir)?;
    let mut changed = migrate_global_skill_dir_templates(&mut profile);
    let mut first_error = None;
    let rows = profile.agent_dir_templates.clone();
    for row in rows {
        let Some(agent_idx) = profile.agents.iter().position(|agent| agent.id == row.agent_id)
        else {
            continue;
        };
        let matched = match crate::skill_dir::resolve_dir_template(home, &row.template) {
            Ok(paths) => paths,
            Err(err) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
                continue;
            }
        };
        for path in matched {
            if push_new_slot(&mut profile, agent_idx, path, row.writable) {
                changed = true;
            }
        }
    }
    if changed {
        save_profile(&paths.config_dir, &profile)?;
    }
    Ok(first_error)
}

fn migrate_global_skill_dir_templates(profile: &mut crate::profile::MachineProfile) -> bool {
    let Some(lines) = profile.skill_dir_templates.clone() else {
        return false;
    };
    let lines: Vec<String> = lines
        .into_iter()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect();
    if lines.is_empty() || !profile.agents.iter().any(|agent| agent.id == "cursor") {
        return false;
    }
    for line in lines {
        if !profile
            .agent_dir_templates
            .iter()
            .any(|row| row.agent_id == "cursor" && row.template == line)
        {
            profile.agent_dir_templates.push(AgentDirTemplate {
                agent_id: "cursor".into(),
                template: line,
                writable: true,
            });
        }
    }
    profile.skill_dir_templates = Some(Vec::new());
    true
}

fn push_new_slot(
    profile: &mut crate::profile::MachineProfile,
    agent_idx: usize,
    path: String,
    writable: bool,
) -> bool {
    let taken_elsewhere = profile.agents.iter().enumerate().any(|(index, agent)| {
        index != agent_idx && agent.slots.iter().any(|slot| paths_equal(&slot.path, &path))
    });
    if taken_elsewhere {
        return false;
    }
    if profile.agents[agent_idx]
        .slots
        .iter()
        .any(|slot| paths_equal(&slot.path, &path))
    {
        return false;
    }
    profile.agents[agent_idx].slots.push(RegisteredSlot { path, writable });
    true
}

/// Scan registered slots. Optional `name_query` filters skill names and descriptions
/// (case-insensitive substring). Does not create or delete skill directories.
/// May add slots for directories a saved path template already matches.
/// Does not seed a template by itself.
/// May rewrite saved display names and a Codex legacy slot before reading.
pub fn scan_skills(paths: &OpenPaths, home: &Path, name_query: &str) -> Result<SkillPage, OpenError> {
    reconcile_machine_profile(paths, home)?;
    let skill_dir_error = attach_discovered_skill_slots(paths, home)?;
    let profile = load_profile(&paths.config_dir)?;
    let query = name_query.trim().to_ascii_lowercase();
    let library = Path::new(&profile.library_path);
    // Do not rewrite expected-install.toml on every scan. That file is library-synced;
    // each machine's slots differ, so auto-retargeting agents (e.g. general ↔ cursor)
    // fights across Nutstore and looks like endless delete/rewrite. Phantom「未安装」
    // after dedupe is fixed in dedupe cleanup only.
    let expected = crate::skill::load_expected_install(library)?;
    let skill_meta = crate::skill::load_skill_meta(library)?;
    let library_names: HashSet<String> = crate::skill::list_library_skill_names(library)?
        .into_iter()
        .collect();
    let mut library_hashes: HashMap<String, String> = HashMap::new();
    for name in &library_names {
        let hash = crate::skill::content_hash(&library.join("skills").join(name))?;
        library_hashes.insert(name.clone(), hash);
    }

    // Map agent id -> skill names present in its slots (before filter).
    let mut names_by_agent: HashMap<String, HashSet<String>> = HashMap::new();
    // skill name -> slot locations (for load-set collision).
    let mut name_locations: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for agent in &profile.agents {
        let mut names = HashSet::new();
        for slot in &agent.slots {
            for name in list_skill_names(Path::new(&slot.path))? {
                names.insert(name.clone());
                name_locations
                    .entry(name)
                    .or_default()
                    .push((agent.id.clone(), slot.path.clone()));
            }
        }
        names_by_agent.insert(agent.id.clone(), names);
    }
    let also_reads_map = also_reads_by_agent(&profile.agents);
    let registered_ids: HashSet<String> = profile.agents.iter().map(|a| a.id.clone()).collect();
    let cleanup_collision_names: HashSet<String> = name_locations
        .iter()
        .filter_map(|(name, locs)| {
            let refs: Vec<DuplicateLocRef<'_>> = locs
                .iter()
                .map(|(agent_id, slot_path)| DuplicateLocRef {
                    agent_id: agent_id.as_str(),
                    slot_path: slot_path.as_str(),
                })
                .collect();
            if locs_share_load_set(&refs, &also_reads_map, &registered_ids) {
                Some(name.clone())
            } else {
                None
            }
        })
        .collect();

    let mut agents = Vec::new();
    for agent in &profile.agents {
        let also_reads_ids = also_reads_map
            .get(&agent.id)
            .cloned()
            .unwrap_or_default();
        let also_reads_note = sidebar_note(
            &agent.id,
            &agent
                .slots
                .iter()
                .map(|s| s.path.clone())
                .collect::<Vec<_>>(),
            &also_reads_ids,
            &profile.agents,
        );

        let mine = names_by_agent.get(&agent.id).expect("agent names");
        let collision_names: HashSet<String> = mine
            .iter()
            .filter(|name| cleanup_collision_names.contains(*name))
            .cloned()
            .collect();

        let ignored_names: HashSet<String> = profile
            .ignored_skills
            .iter()
            .filter(|row| row.agent_id == agent.id)
            .map(|row| row.name.clone())
            .collect();

        let mut slots = Vec::new();
        for slot in &agent.slots {
            let scanned = scan_slot(
                Path::new(&slot.path),
                home,
                library,
                &query,
                &collision_names,
                &agent.id,
                &profile.machine_name,
                &expected,
                &skill_meta,
                &library_names,
                &library_hashes,
                &ignored_names,
                names_by_agent.get(&agent.id).expect("agent names"),
            )?;
            let lock_repair = crate::skills_cli::plan_skill_lock_repair(
                home,
                &agent.id,
                Path::new(&slot.path),
            );
            slots.push(SlotScan {
                path: slot.path.clone(),
                writable: slot.writable,
                groups: scanned,
                lock_repair,
            });
        }

        let dir_templates = profile
            .agent_dir_templates
            .iter()
            .filter(|row| row.agent_id == agent.id)
            .map(|row| match crate::skill_dir::resolve_dir_template(home, &row.template) {
                Ok(matches) => DirTemplateScan {
                    template: row.template.clone(),
                    writable: row.writable,
                    matches,
                    error: None,
                },
                Err(err) => DirTemplateScan {
                    template: row.template.clone(),
                    writable: row.writable,
                    matches: Vec::new(),
                    error: Some(err),
                },
            })
            .collect();

        agents.push(AgentScan {
            id: agent.id.clone(),
            display_name: agent.display_name.clone(),
            slots,
            also_reads_agent_ids: also_reads_ids,
            also_reads_note,
            dir_templates,
        });
    }

    let library_skills = build_library_skill_rows(
        library,
        &library_names,
        &expected,
        &skill_meta,
        &agents,
        &names_by_agent,
        &profile.machine_name,
        &query,
    );

    Ok(SkillPage {
        agents,
        // Hide presets already registered by id, or whose default slot is already owned
        // (e.g. a custom Agent pointing at ~/.workbuddy/skills must suppress WorkBuddy).
        preset_offers: available_preset_offers(home, &profile.agents),
        library_skills,
        skill_dir_error,
    })
}

/// Preset offers not yet taken: id free, and default slot path not owned by anyone.
pub fn available_preset_offers(home: &Path, agents: &[RegisteredAgent]) -> Vec<PresetOffer> {
    let registered_ids: HashSet<&str> = agents.iter().map(|a| a.id.as_str()).collect();
    preset_offers(home)
        .into_iter()
        .filter(|offer| {
            if registered_ids.contains(offer.id.as_str()) {
                return false;
            }
            !agents.iter().any(|agent| {
                agent
                    .slots
                    .iter()
                    .any(|slot| paths_equal(&slot.path, &offer.slot_path))
            })
        })
        .collect()
}

fn pick_library_summary(sources: &[String]) -> String {
    const ORDER: &[&str] = &[
        "upgradable",
        "modified",
        "notInstalled",
        "localOnly",
        "external",
        "consistent",
    ];
    for key in ORDER {
        if sources.iter().any(|s| s == key) {
            return (*key).to_string();
        }
    }
    "libraryOnly".to_string()
}

fn agent_status_for_library_skill(agent: &AgentScan, name: &str) -> Option<String> {
    const ORDER: &[&str] = &[
        "upgradable",
        "modified",
        "notInstalled",
        "localOnly",
        "external",
        "consistent",
    ];
    let mut sources = Vec::new();
    for slot in &agent.slots {
        for group in &slot.groups {
            if group.skills.iter().any(|skill| skill.name == name) {
                sources.push(group.source.clone());
            }
        }
    }
    if sources.is_empty() {
        return None;
    }
    for key in ORDER {
        if sources.iter().any(|s| s == key) {
            return Some((*key).to_string());
        }
    }
    sources.into_iter().next()
}

fn build_library_skill_rows(
    library: &Path,
    library_names: &HashSet<String>,
    expected: &[crate::skill::ExpectedSkill],
    skill_meta: &[crate::skill::SkillMeta],
    agents: &[AgentScan],
    names_by_agent: &HashMap<String, HashSet<String>>,
    machine_name: &str,
    query: &str,
) -> Vec<LibrarySkillRow> {
    let mut names: Vec<String> = library_names.iter().cloned().collect();
    names.sort();
    let mut rows = Vec::new();
    for name in names {
        let description = skill_blurb(&library.join("skills").join(&name));
        if !query.is_empty()
            && !name.to_ascii_lowercase().contains(query)
            && !description.to_ascii_lowercase().contains(query)
        {
            continue;
        }
        let expected_row = expected.iter().find(|row| row.name == name);
        let expected_agents = expected_row
            .map(|row| row.agents.clone())
            .unwrap_or_default();
        let expected_machines = expected_row
            .map(|row| row.machines.clone())
            .unwrap_or_default();
        let meta = crate::skill::skill_meta_for(skill_meta, &name);
        let mut agent_statuses = BTreeMap::new();
        let mut also_read_collision = false;
        for agent in agents {
            if let Some(status) = agent_status_for_library_skill(agent, &name) {
                agent_statuses.insert(agent.id.clone(), status);
            } else if let Some(row) = expected_row {
                if crate::skill::is_expected_on_machine(row, &agent.id, machine_name) {
                    agent_statuses.insert(agent.id.clone(), "notInstalled".to_string());
                }
            }
            for slot in &agent.slots {
                for group in &slot.groups {
                    if group
                        .skills
                        .iter()
                        .any(|skill| skill.name == name && skill.also_read_collision)
                    {
                        also_read_collision = true;
                    }
                }
            }
        }
        let _ = names_by_agent;
        let summary_source = pick_library_summary(
            &agent_statuses.values().cloned().collect::<Vec<_>>(),
        );
        let skill_dir = library.join("skills").join(&name);
        rows.push(LibrarySkillRow {
            name,
            description,
            expected_agents,
            expected_machines,
            also_read_collision,
            scope: meta.scope,
            scope_project: meta.project,
            scope_note: meta.note,
            scope_expires: meta.expires,
            starred: meta.starred,
            modified_at_ms: skill_md_modified_ms(&skill_dir),
            agent_statuses,
            summary_source,
        });
    }
    rows
}

/// Registered skill directory for this agent.
///
/// Callers pass the directory that is open. This does not fall back to another slot,
/// and it does not create a directory or a lock file.
pub fn agent_slot_path(
    paths: &OpenPaths,
    agent_id: &str,
    slot_path: &str,
) -> Result<std::path::PathBuf, OpenError> {
    let agent_id = agent_id.trim();
    let raw = slot_path.trim();
    if agent_id.is_empty() {
        return Err(OpenError::Skill("未登记 Agent「」".into()));
    }
    if raw.is_empty() {
        return Err(OpenError::Skill(format!(
            "Agent「{agent_id}」没有技能目录"
        )));
    }
    let profile = load_profile(&paths.config_dir)?;
    let agent = profile
        .agents
        .iter()
        .find(|a| a.id == agent_id)
        .ok_or_else(|| OpenError::Skill(format!("未登记 Agent「{agent_id}」")))?;
    let absolute = canonicalize_or_absolute(Path::new(raw))?;
    let absolute_str = absolute.to_string_lossy().into_owned();
    let slot = agent
        .slots
        .iter()
        .find(|s| paths_equal(&s.path, &absolute_str) || paths_equal(&s.path, raw))
        .ok_or_else(|| OpenError::Skill("没有这个技能目录".into()))?;
    Ok(std::path::PathBuf::from(&slot.path))
}

fn paths_equal(a: &str, b: &str) -> bool {
    Path::new(a) == Path::new(b)
        || a.replace('/', "\\").eq_ignore_ascii_case(&b.replace('/', "\\"))
}

fn list_skill_names(slot: &Path) -> Result<BTreeSet<String>, OpenError> {
    let mut names = BTreeSet::new();
    if !slot.is_dir() {
        return Ok(names);
    }
    for entry in fs::read_dir(slot)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if path.join("SKILL.md").is_file() {
            names.insert(name.to_string());
        }
    }
    Ok(names)
}

/// Slot `skills-lock.json` plus, for the global agents skills dir, `~/.agents/.skill-lock.json`.
/// When the global lock tracks tool sources, also include sibling dirs that share the
/// same install marker as lock-tracked skills (no hardcoded skill names).
fn load_lock_names(slot: &Path, home: &Path) -> HashSet<String> {
    crate::skills_cli::slot_lock_skill_names(slot, home)
}

fn apply_skill_meta(entry: &mut SkillEntry, meta_rows: &[crate::skill::SkillMeta]) {
    let meta = crate::skill::skill_meta_for(meta_rows, &entry.name);
    entry.scope = meta.scope;
    entry.scope_project = meta.project;
    entry.scope_note = meta.note;
    entry.scope_expires = meta.expires;
    entry.starred = meta.starred;
}

fn skill_md_modified_ms(dir: &Path) -> i64 {
    fs::metadata(dir.join("SKILL.md"))
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn cmp_skill_entry_list(a: &SkillEntry, b: &SkillEntry) -> std::cmp::Ordering {
    b.starred
        .cmp(&a.starred)
        .then_with(|| b.modified_at_ms.cmp(&a.modified_at_ms))
        .then_with(|| a.name.cmp(&b.name))
}

/// First `description:` inside SKILL.md YAML frontmatter (single-line or `>` / `|` block).
fn skill_blurb(dir: &Path) -> String {
    let Ok(text) = fs::read_to_string(dir.join("SKILL.md")) else {
        return String::new();
    };
    let text = text.trim_start_matches('\u{feff}');
    let Some(rest) = text.strip_prefix("---") else {
        return String::new();
    };
    let rest = rest.trim_start_matches(['\r', '\n']);
    let Some(end) = rest.find("\n---") else {
        return String::new();
    };
    let lines: Vec<&str> = rest[..end].lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();
        let Some(value) = line.strip_prefix("description:") else {
            i += 1;
            continue;
        };
        let value = value.trim();
        if matches!(value, ">" | "|" | ">-" | "|-" | ">+" | "|+") {
            let folded = value.starts_with('>');
            let mut parts = Vec::new();
            i += 1;
            while i < lines.len() {
                let next = lines[i];
                if next.is_empty() || next.starts_with(' ') || next.starts_with('\t') {
                    parts.push(next.trim());
                    i += 1;
                } else {
                    break;
                }
            }
            let text = if folded {
                parts
                    .into_iter()
                    .filter(|part| !part.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ")
            } else {
                parts.join("\n")
            };
            return text.chars().take(160).collect();
        }
        let value = value.trim_matches('"').trim_matches('\'');
        if value.is_empty() {
            return String::new();
        }
        return value.chars().take(160).collect();
    }
    String::new()
}

fn scan_slot(
    slot: &Path,
    home: &Path,
    library: &Path,
    query: &str,
    collision_names: &HashSet<String>,
    agent_id: &str,
    machine_name: &str,
    expected: &[crate::skill::ExpectedSkill],
    skill_meta: &[crate::skill::SkillMeta],
    library_names: &HashSet<String>,
    library_hashes: &HashMap<String, String>,
    ignored_names: &HashSet<String>,
    agent_names: &HashSet<String>,
) -> Result<Vec<SkillGroup>, OpenError> {
    let lock_names = load_lock_names(slot, home);
    let mut local_only = Vec::new();
    let mut external = Vec::new();
    let mut consistent = Vec::new();
    let mut modified = Vec::new();
    let mut not_installed = Vec::new();

    if slot.is_dir() {
        for entry in fs::read_dir(slot)? {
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
            let library_dir = library.join("skills").join(&name);
            let description = skill_blurb(if library_names.contains(&name) {
                &library_dir
            } else {
                &path
            });
            if !query.is_empty()
                && !name.to_ascii_lowercase().contains(query)
                && !description.to_ascii_lowercase().contains(query)
            {
                continue;
            }
            let expected_row = crate::skill::expected_for(expected, &name);
            let mut entry = SkillEntry {
                also_read_collision: collision_names.contains(&name),
                name: name.clone(),
                in_library: library_names.contains(&name),
                expected_agents: expected_row
                    .map(|e| e.agents.clone())
                    .unwrap_or_default(),
                expected_machines: expected_row
                    .map(|e| e.machines.clone())
                    .unwrap_or_default(),
                scope: crate::skill::SKILL_SCOPE_GLOBAL.to_string(),
                scope_project: String::new(),
                scope_note: String::new(),
                scope_expires: String::new(),
                starred: false,
                modified_at_ms: skill_md_modified_ms(&path),
                description,
                ignored: false,
            };
            if entry.in_library {
                apply_skill_meta(&mut entry, skill_meta);
            }
            // Lock-tracked tool installs still compare to library when both exist:
            // same → consistent, different → modified (more actionable than only "npx 安装").
            // Only pure tool installs (in lock, not in library) stay `external`.
            if library_names.contains(&name) {
                let slot_hash = crate::skill::content_hash(&path)?;
                let lib_hash = library_hashes.get(&name).map(String::as_str).unwrap_or("");
                if slot_hash == lib_hash {
                    consistent.push(entry);
                } else {
                    modified.push(entry);
                }
            } else if lock_names.contains(&name) {
                external.push(entry);
            } else {
                entry.ignored = ignored_names.contains(&name);
                local_only.push(entry);
            }
        }
    }

    for row in expected {
        if !crate::skill::is_expected_on_machine(row, agent_id, machine_name) {
            continue;
        }
        // Expected install names the agent. Any of its directories counts as installed.
        if agent_names.contains(&row.name) {
            continue;
        }
        if !library_names.contains(&row.name) {
            continue;
        }
        let description = skill_blurb(&library.join("skills").join(&row.name));
        if !query.is_empty()
            && !row.name.to_ascii_lowercase().contains(query)
            && !description.to_ascii_lowercase().contains(query)
        {
            continue;
        }
        let lib_dir = library.join("skills").join(&row.name);
        let mut entry = SkillEntry {
            name: row.name.clone(),
            also_read_collision: collision_names.contains(&row.name),
            in_library: true,
            expected_agents: row.agents.clone(),
            expected_machines: row.machines.clone(),
            scope: crate::skill::SKILL_SCOPE_GLOBAL.to_string(),
            scope_project: String::new(),
            scope_note: String::new(),
            scope_expires: String::new(),
            starred: false,
            modified_at_ms: skill_md_modified_ms(&lib_dir),
            description,
            ignored: false,
        };
        apply_skill_meta(&mut entry, skill_meta);
        not_installed.push(entry);
    }

    local_only.sort_by(cmp_skill_entry_list);
    external.sort_by(cmp_skill_entry_list);
    consistent.sort_by(cmp_skill_entry_list);
    modified.sort_by(cmp_skill_entry_list);
    not_installed.sort_by(cmp_skill_entry_list);

    Ok(vec![
        SkillGroup {
            source: "notInstalled".to_string(),
            skills: not_installed,
        },
        SkillGroup {
            source: "modified".to_string(),
            skills: modified,
        },
        SkillGroup {
            source: "consistent".to_string(),
            skills: consistent,
        },
        SkillGroup {
            source: "localOnly".to_string(),
            skills: local_only,
        },
        SkillGroup {
            source: "external".to_string(),
            skills: external,
        },
        SkillGroup {
            source: "upgradable".to_string(),
            skills: Vec::new(),
        },
    ])
}

/// Move matching lock-tracked skills into the `upgradable` group.
///
/// Sources that may hold them: `external` (not in library), or `consistent` /
/// `modified` after library compare. `upgradable` stays distinct from `modified`.
pub fn apply_upgradable(page: &mut SkillPage, upgradable_names: &[String]) {
    let want: HashSet<&str> = upgradable_names.iter().map(String::as_str).collect();
    if want.is_empty() {
        return;
    }
    for agent in &mut page.agents {
        for slot in &mut agent.slots {
            let mut moving = Vec::new();
            for group in &mut slot.groups {
                if group.source != "external"
                    && group.source != "consistent"
                    && group.source != "modified"
                {
                    continue;
                }
                group.skills.retain(|s| {
                    if want.contains(s.name.as_str()) {
                        moving.push(s.clone());
                        false
                    } else {
                        true
                    }
                });
            }
            if moving.is_empty() {
                continue;
            }
            if let Some(up) = slot.groups.iter_mut().find(|g| g.source == "upgradable") {
                up.skills.extend(moving);
                up.skills.sort_by(|a, b| a.name.cmp(&b.name));
            } else {
                moving.sort_by(|a, b| a.name.cmp(&b.name));
                slot.groups.push(SkillGroup {
                    source: "upgradable".into(),
                    skills: moving,
                });
            }
        }
    }
    for row in &mut page.library_skills {
        if !want.contains(row.name.as_str()) {
            continue;
        }
        for status in row.agent_statuses.values_mut() {
            if status == "external" || status == "consistent" || status == "modified" {
                *status = "upgradable".to_string();
            }
        }
        row.summary_source = pick_library_summary(
            &row.agent_statuses.values().cloned().collect::<Vec<_>>(),
        );
    }
}

/// Register built-in agents whose slot directory already exists. Runs once per machine.
///
/// Missing preset directories are left uncreated. Later unregisters stay gone because
/// `presets_seeded` is set even when nothing was added.
pub fn seed_existing_agent_presets(paths: &OpenPaths, home: &Path) -> Result<(), OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    if profile.presets_seeded {
        return Ok(());
    }
    if profile.agents.is_empty() {
        for offer in preset_offers(home) {
            if !offer.slot_exists {
                continue;
            }
            register_agent(
                paths,
                AgentRegistration {
                    id: offer.id,
                    display_name: offer.display_name,
                    slot_path: offer.slot_path,
                    writable: offer.writable,
                    also_reads: None,
                },
            )?;
        }
    }
    let mut profile = load_profile(&paths.config_dir)?;
    profile.presets_seeded = true;
    save_profile(&paths.config_dir, &profile)
}

/// Collect every regular file under `root` with its bytes (for read-only scan tests).
#[cfg(test)]
fn snapshot_tree_bytes(
    root: &Path,
) -> Result<std::collections::BTreeMap<std::path::PathBuf, Vec<u8>>, OpenError> {
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    let mut map = BTreeMap::new();
    if !root.exists() {
        return Ok(map);
    }
    fn walk(dir: &Path, map: &mut BTreeMap<PathBuf, Vec<u8>>) -> Result<(), OpenError> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.is_dir() {
                walk(&path, map)?;
            } else if path.is_file() {
                map.insert(path.clone(), fs::read(&path)?);
            }
        }
        Ok(())
    }
    walk(root, &mut map)?;
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::MachineProfile;
    use std::io::Write;

    fn write_skill(slot: &Path, name: &str, body: &str) {
        let dir = slot.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), body).unwrap();
    }

    fn write_marked(slot: &Path, name: &str) {
        write_skill(slot, name, &format!("# {name}\n"));
        let marker = slot.join(name).join("agents");
        fs::create_dir_all(&marker).unwrap();
        fs::write(marker.join("openai.yaml"), "x\n").unwrap();
    }

    fn open_paths_in(config: &Path, program: &Path) -> OpenPaths {
        OpenPaths::new(config.to_path_buf(), program.to_path_buf())
    }

    #[test]
    fn preset_offers_all_built_ins_even_if_missing() {
        let home = tempfile::tempdir().unwrap();
        write_skill(&home.path().join(".cursor/skills"), "a", "# a\n");
        write_skill(&home.path().join(".agents/skills"), "b", "# b\n");
        fs::create_dir_all(home.path().join(".claude/skills")).unwrap();
        // Codex / Qoder missing → still offered
        write_skill(&home.path().join(".cursor/skills-cursor"), "bundled", "# x\n");

        let offers = preset_offers(home.path());
        let ids: Vec<_> = offers.iter().map(|o| o.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "cursor",
                "general",
                "claude",
                "codex",
                "qoder",
                "workbuddy"
            ]
        );
        let cursor = offers.iter().find(|o| o.id == "cursor").unwrap();
        assert!(cursor.slot_exists);
        assert_eq!(cursor.display_name, "Grok Build");
        assert_eq!(cursor.also_reads_agent_ids, vec!["general".to_string()]);
        let workbuddy = offers.iter().find(|o| o.id == "workbuddy").unwrap();
        assert!(workbuddy.also_reads_agent_ids.is_empty());
        let codex = offers.iter().find(|o| o.id == "codex").unwrap();
        assert!(!codex.slot_exists);
        assert!(!codex.writable);
        assert!(codex.slot_path.replace('\\', "/").ends_with("/.codex/skills"));
    }

    #[test]
    fn available_preset_hides_when_custom_owns_same_slot_path() {
        let home = tempfile::tempdir().unwrap();
        let workbuddy_slot = home.path().join(".workbuddy/skills");
        fs::create_dir_all(&workbuddy_slot).unwrap();
        let offers = preset_offers(home.path());
        let workbuddy = offers.iter().find(|o| o.id == "workbuddy").unwrap();
        assert!(workbuddy.slot_exists);

        let custom = RegisteredAgent {
            id: "custom-old-workbuddy".into(),
            display_name: "WorkBuddy".into(),
            slots: vec![RegisteredSlot {
                path: workbuddy.slot_path.clone(),
                writable: true,
            }],
            also_reads: None,
        };
        let available = available_preset_offers(home.path(), &[custom]);
        assert!(available.iter().all(|o| o.id != "workbuddy"));
        assert!(available.iter().any(|o| o.id == "cursor"));
    }

    #[test]
    fn custom_register_then_scan_keeps_readonly_and_sees_skill() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "mine", "# mine\n");

        // Seed profile with machine fields so register does not drop them.
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: program.path().join("data").to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "custom-1".into(),
                display_name: "My Tool".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: false,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert_eq!(page.agents.len(), 1);
        assert_eq!(page.agents[0].display_name, "My Tool");
        assert_eq!(page.agents[0].slots.len(), 1);
        assert!(!page.agents[0].slots[0].writable);

        let local = page.agents[0].slots[0]
            .groups
            .iter()
            .find(|g| g.source == "localOnly")
            .unwrap();
        assert_eq!(local.skills.len(), 1);
        assert_eq!(local.skills[0].name, "mine");

        // machine_name / library_path preserved
        let saved = load_profile(config.path()).unwrap();
        assert_eq!(saved.machine_name, "box");
        assert_eq!(saved.library_path, profile.library_path);
    }

    #[test]
    fn lock_file_names_are_external_others_local_only() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "locked", "# locked\n");
        write_skill(slot.path(), "local", "# local\n");
        fs::write(
            slot.path().join("skills-lock.json"),
            r#"{"skills":["locked"]}"#,
        )
        .unwrap();

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "x".into(),
                display_name: "X".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let groups = &page.agents[0].slots[0].groups;
        let external = groups.iter().find(|g| g.source == "external").unwrap();
        let local = groups.iter().find(|g| g.source == "localOnly").unwrap();
        assert_eq!(external.skills.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["locked"]);
        assert_eq!(local.skills.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["local"]);
    }

    #[test]
    fn global_skill_lock_marks_agents_skills_external() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        write_skill(&slot, "from-global", "# g\n");
        write_skill(&slot, "local", "# l\n");
        fs::create_dir_all(home.path().join(".agents")).unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"from-global":{"skillFolderHash":"abc"}}}"#,
        )
        .unwrap();

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用 Agent".into(),
                slot_path: slot.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let groups = &page.agents[0].slots[0].groups;
        let external = groups.iter().find(|g| g.source == "external").unwrap();
        let local = groups.iter().find(|g| g.source == "localOnly").unwrap();
        assert!(external.skills.iter().any(|s| s.name == "from-global"));
        assert!(local.skills.iter().any(|s| s.name == "local"));
    }

    #[test]
    fn global_lock_source_kin_marks_sibling_tool_skills_external() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        write_skill(&slot, "locked", "# locked\n");
        write_skill(&slot, "kin", "# kin\n");
        write_skill(&slot, "mine", "# mine\n");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(home.path().join(".agents")).unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"locked":{"source":"mattpocock/skills","sourceType":"github"}}}"#,
        )
        .unwrap();

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用 Agent".into(),
                slot_path: slot.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let groups = &page.agents[0].slots[0].groups;
        let external = groups.iter().find(|g| g.source == "external").unwrap();
        let local = groups.iter().find(|g| g.source == "localOnly").unwrap();
        let external_names: Vec<_> = external.skills.iter().map(|s| s.name.as_str()).collect();
        assert!(external_names.contains(&"locked"));
        assert!(external_names.contains(&"kin"));
        assert!(local.skills.iter().any(|s| s.name == "mine"));
        let plan = page.agents[0].slots[0].lock_repair.as_ref().unwrap();
        assert_eq!(plan.skill_names, vec!["kin".to_string()]);
    }

    #[test]
    fn lock_repair_follows_second_slot_when_only_that_slot_is_missing() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let first = home.path().join(".cursor/skills");
        let second = tempfile::tempdir().unwrap();
        write_skill(&first, "only-first", "# first\n");
        write_marked(second.path(), "locked");
        write_marked(second.path(), "kin");
        fs::create_dir_all(home.path().join(".agents")).unwrap();
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"locked":{"source":"owner/repo"}}}"#,
        )
        .unwrap();

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: first.to_string_lossy().into_owned(),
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
                slot_path: second.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let agent = page.agents.iter().find(|a| a.id == "cursor").unwrap();
        assert_eq!(agent.slots.len(), 2);
        assert!(agent.slots[0].path.replace('\\', "/").ends_with("/.cursor/skills"));
        assert!(agent.slots[0].lock_repair.is_none());
        let plan = agent.slots[1].lock_repair.as_ref().unwrap();
        assert_eq!(plan.skill_names, vec!["kin".to_string()]);

        let open = agent_slot_path(&paths, "cursor", &agent.slots[1].path).unwrap();
        assert_eq!(open, std::path::PathBuf::from(&agent.slots[1].path));
        assert_ne!(open, std::path::PathBuf::from(&agent.slots[0].path));
        let foreign = tempfile::tempdir().unwrap();
        assert!(agent_slot_path(&paths, "cursor", &foreign.path().to_string_lossy()).is_err());

        let merge_target = crate::skills_cli::lock_file_for_slot(home.path(), &open);
        assert_eq!(merge_target, open.join("skills-lock.json"));
        assert_ne!(
            merge_target,
            crate::skills_cli::lock_file_for_slot(home.path(), Path::new(&agent.slots[0].path))
        );

        struct RewriteLockCli {
            lock_path: std::path::PathBuf,
            calls: Vec<Vec<String>>,
        }
        impl crate::skills_cli::SkillsCli for RewriteLockCli {
            fn run(
                &mut self,
                args: &[String],
            ) -> Result<crate::skills_cli::SkillsCliOutput, String> {
                self.calls.push(args.to_vec());
                fs::write(
                    &self.lock_path,
                    r#"{"version":3,"skills":{"locked":{"source":"owner/repo"},"kin":{"source":"owner/repo"}}}"#,
                )
                .unwrap();
                Ok(crate::skills_cli::SkillsCliOutput {
                    exit_code: 0,
                    stdout: "Added kin\n".into(),
                    stderr: String::new(),
                })
            }
        }

        let mut cli = RewriteLockCli {
            lock_path: lock_path.clone(),
            calls: Vec::new(),
        };
        let err = crate::skills_cli::repair_skill_lock(
            home.path(),
            &mut cli,
            "cursor",
            Path::new(&agent.slots[0].path),
            &[],
        )
        .unwrap_err();
        assert!(err.to_string().contains("没有需要补全"), "{err}");
        assert!(cli.calls.is_empty());

        let result = crate::skills_cli::repair_skill_lock(
            home.path(),
            &mut cli,
            "cursor",
            &open,
            &plan.skill_names,
        )
        .unwrap();
        assert_eq!(result.repaired, vec!["kin".to_string()]);
        assert!(result.still_missing.is_empty());
        assert!(cli.calls[0].windows(2).any(|w| w == ["-s", "kin"]));
        assert!(cli.calls[0].windows(2).any(|w| w == ["-a", "cursor"]));
        assert!(!cli.calls[0].iter().any(|a| a == "only-first"));
    }

    #[test]
    fn apply_upgradable_moves_external_not_modified() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "locked", "# locked\n");
        fs::write(
            slot.path().join("skills-lock.json"),
            r#"{"skills":["locked"]}"#,
        )
        .unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/libby")).unwrap();
        fs::write(library.join("skills/libby/SKILL.md"), "# lib\n").unwrap();
        write_skill(slot.path(), "libby", "# slot different\n");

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
                id: "x".into(),
                display_name: "X".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let mut page = scan_skills(&paths, home.path(), "").unwrap();
        apply_upgradable(&mut page, &["locked".into()]);
        let groups = &page.agents[0].slots[0].groups;
        let upgradable = groups.iter().find(|g| g.source == "upgradable").unwrap();
        let external = groups.iter().find(|g| g.source == "external").unwrap();
        let modified = groups.iter().find(|g| g.source == "modified").unwrap();
        assert!(upgradable.skills.iter().any(|s| s.name == "locked"));
        assert!(!external.skills.iter().any(|s| s.name == "locked"));
        assert!(modified.skills.iter().any(|s| s.name == "libby"));
    }

    #[test]
    fn lock_and_library_compare_to_consistent_or_modified() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "same", "# same\n");
        write_skill(slot.path(), "diff", "# slot\n");
        write_skill(slot.path(), "tool-only", "# tool\n");
        fs::write(
            slot.path().join("skills-lock.json"),
            r#"{"skills":["same","diff","tool-only"]}"#,
        )
        .unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/same")).unwrap();
        fs::write(library.join("skills/same/SKILL.md"), "# same\n").unwrap();
        fs::create_dir_all(library.join("skills/diff")).unwrap();
        fs::write(library.join("skills/diff/SKILL.md"), "# lib\n").unwrap();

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
                id: "x".into(),
                display_name: "X".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let mut page = scan_skills(&paths, home.path(), "").unwrap();
        let groups = &page.agents[0].slots[0].groups;
        let consistent = groups.iter().find(|g| g.source == "consistent").unwrap();
        let modified = groups.iter().find(|g| g.source == "modified").unwrap();
        let external = groups.iter().find(|g| g.source == "external").unwrap();
        assert!(consistent.skills.iter().any(|s| s.name == "same"));
        assert!(modified.skills.iter().any(|s| s.name == "diff"));
        assert!(external.skills.iter().any(|s| s.name == "tool-only"));
        assert!(!external.skills.iter().any(|s| s.name == "same"));
        assert!(!external.skills.iter().any(|s| s.name == "diff"));

        apply_upgradable(&mut page, &["same".into(), "diff".into()]);
        let groups = &page.agents[0].slots[0].groups;
        let upgradable = groups.iter().find(|g| g.source == "upgradable").unwrap();
        let up_names: Vec<_> = upgradable.skills.iter().map(|s| s.name.as_str()).collect();
        assert!(up_names.contains(&"same"));
        assert!(up_names.contains(&"diff"));
    }

    #[test]
    fn scan_does_not_change_slot_bytes() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "s", "# s\n");
        let mut lock = fs::File::create(slot.path().join("skills-lock.json")).unwrap();
        lock.write_all(br#"{"skills":[]}"#).unwrap();

        let before = snapshot_tree_bytes(slot.path()).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "y".into(),
                display_name: "Y".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let _ = scan_skills(&paths, home.path(), "").unwrap();
        let after = snapshot_tree_bytes(slot.path()).unwrap();
        assert_eq!(before, after);
    }

    #[test]
    fn cursor_also_reads_and_collision_mark() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();

        let cursor_slot = home.path().join(".cursor/skills");
        let general_slot = home.path().join(".agents/skills");
        write_skill(&cursor_slot, "shared", "# c\n");
        write_skill(&cursor_slot, "only-cursor", "# oc\n");
        write_skill(&general_slot, "shared", "# g\n");
        write_skill(&general_slot, "only-general", "# og\n");

        let paths = open_paths_in(config.path(), program.path());
        for offer in preset_offers(home.path()) {
            register_agent(
                &paths,
                AgentRegistration {
                    id: offer.id,
                    display_name: offer.display_name,
                    slot_path: offer.slot_path,
                    writable: offer.writable,
                    also_reads: None,
                },
            )
            .unwrap();
        }

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let cursor = page.agents.iter().find(|a| a.id == "cursor").unwrap();
        let general = page.agents.iter().find(|a| a.id == "general").unwrap();
        assert_eq!(
            cursor.also_reads_note.as_deref(),
            Some("也会加载通用 Agent")
        );
        assert!(general.also_reads_note.is_none());
        let codex = page.agents.iter().find(|a| a.id == "codex").unwrap();
        assert!(codex.slots.is_empty());
        assert_eq!(codex.also_reads_note.as_deref(), Some("技能在通用 Agent"));
        assert!(!home.path().join(".codex/skills").exists());
        let qoder = page.agents.iter().find(|a| a.id == "qoder").unwrap();
        assert_eq!(
            qoder.also_reads_note.as_deref(),
            Some("也会加载通用 Agent")
        );
        assert_eq!(qoder.also_reads_agent_ids, vec!["general".to_string()]);

        let cursor_skills: Vec<_> = cursor.slots[0]
            .groups
            .iter()
            .flat_map(|g| g.skills.iter())
            .collect();
        let shared_c = cursor_skills.iter().find(|s| s.name == "shared").unwrap();
        let only_c = cursor_skills.iter().find(|s| s.name == "only-cursor").unwrap();
        assert!(shared_c.also_read_collision);
        assert!(!only_c.also_read_collision);

        let general_skills: Vec<_> = general.slots[0]
            .groups
            .iter()
            .flat_map(|g| g.skills.iter())
            .collect();
        let shared_g = general_skills.iter().find(|s| s.name == "shared").unwrap();
        assert!(shared_g.also_read_collision);
    }

    #[test]
    fn scan_only_registered_slots_not_project_skills() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let registered = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        write_skill(registered.path(), "reg", "# r\n");
        write_skill(&project.path().join("repo/.cursor/skills"), "proj", "# p\n");

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "only".into(),
                display_name: "Only".into(),
                slot_path: registered.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let names: Vec<_> = page.agents[0].slots[0]
            .groups
            .iter()
            .flat_map(|g| g.skills.iter().map(|s| s.name.as_str()))
            .collect();
        assert_eq!(names, vec!["reg"]);
        assert!(!names.contains(&"proj"));
    }

    #[test]
    fn name_filter_narrows_current_slot_skills() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "alpha", "# a\n");
        write_skill(slot.path(), "beta", "# b\n");

        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "f".into(),
                display_name: "F".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "alp").unwrap();
        let names: Vec<_> = page.agents[0].slots[0]
            .groups
            .iter()
            .flat_map(|g| g.skills.iter().map(|s| s.name.clone()))
            .collect();
        assert_eq!(names, vec!["alpha"]);
    }

    #[test]
    fn open_app_does_not_auto_register_presets() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        write_skill(&home.path().join(".cursor/skills"), "a", "# a\n");

        let paths = open_paths_in(config.path(), program.path());
        let _ = crate::open_app(&paths).unwrap();
        let profile = load_profile(config.path()).unwrap();
        assert!(profile.agents.is_empty());
        // Offers still available for the UI
        assert!(!preset_offers(home.path()).is_empty());
    }

    #[test]
    fn unregister_removes_agent_and_leaves_slot_directory() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "keep-me", "# keep\n");

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: program.path().join("data").to_string_lossy().into_owned(),
            agents: vec![],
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
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        unregister_agent(&paths, "cursor").unwrap();

        let saved = load_profile(config.path()).unwrap();
        assert!(saved.agents.is_empty());
        assert!(slot.path().is_dir());
        assert!(slot.path().join("keep-me/SKILL.md").is_file());

        let err = unregister_agent(&paths, "cursor").unwrap_err();
        assert!(
            err.to_string().contains("unknown agent id"),
            "expected clear unknown-id error, got {err}"
        );
    }

    #[test]
    fn new_custom_id_is_replaced_update_keeps_caller_id() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        fs::create_dir_all(slot.path()).unwrap();

        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: program.path().join("data").to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();

        let paths = open_paths_in(config.path(), program.path());
        let caller_id = "custom-placeholder";
        register_agent(
            &paths,
            AgentRegistration {
                id: caller_id.into(),
                display_name: "Mine".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let saved = load_profile(config.path()).unwrap();
        assert_eq!(saved.agents.len(), 1);
        let generated = &saved.agents[0].id;
        assert!(generated.starts_with("custom-"));
        assert_ne!(generated, caller_id);
        // nanos + pid, not millisecond-only: more digits than ms since epoch (~13).
        let rest = generated.strip_prefix("custom-").unwrap();
        let parts: Vec<_> = rest.split('-').collect();
        assert_eq!(parts.len(), 2, "expected custom-{{nanos}}-{{pid}}, got {generated}");
        assert!(
            parts[0].len() > 13,
            "nanos stamp should be finer than milliseconds: {generated}"
        );
        assert_eq!(parts[1], std::process::id().to_string());

        register_agent(
            &paths,
            AgentRegistration {
                id: generated.clone(),
                display_name: "Mine Updated".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: false,
                also_reads: None,
            },
        )
        .unwrap();
        let updated = load_profile(config.path()).unwrap();
        assert_eq!(updated.agents.len(), 1);
        assert_eq!(updated.agents[0].id, *generated);
        assert_eq!(updated.agents[0].display_name, "Mine Updated");
        assert!(!updated.agents[0].slots[0].writable);

        // Preset ids without custom- prefix stay unchanged.
        let preset_slot = tempfile::tempdir().unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "claude".into(),
                display_name: "Claude Code".into(),
                slot_path: preset_slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let with_preset = load_profile(config.path()).unwrap();
        assert!(with_preset.agents.iter().any(|a| a.id == "claude"));
    }

    #[test]
    fn seed_registers_only_preset_dirs_that_already_exist() {
        let home = tempfile::tempdir().unwrap();
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        fs::create_dir_all(home.path().join(".cursor/skills")).unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        crate::open::open_app(&paths).unwrap();

        seed_existing_agent_presets(&paths, home.path()).unwrap();

        let profile = load_profile(config.path()).unwrap();
        assert!(profile.presets_seeded);
        assert_eq!(
            profile.agents.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(),
            vec!["cursor"]
        );
        assert!(!home.path().join(".agents/skills").exists());
        assert!(!home.path().join(".claude/skills").exists());

        unregister_agent(&paths, "cursor").unwrap();
        seed_existing_agent_presets(&paths, home.path()).unwrap();
        let again = load_profile(config.path()).unwrap();
        assert!(again.agents.is_empty());
        assert!(again.presets_seeded);
    }

    #[test]
    fn seed_leaves_an_existing_agent_list_unchanged() {
        let home = tempfile::tempdir().unwrap();
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        fs::create_dir_all(home.path().join(".cursor/skills")).unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        crate::open::open_app(&paths).unwrap();
        let slot = tempfile::tempdir().unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "claude".into(),
                display_name: "Claude Code".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        seed_existing_agent_presets(&paths, home.path()).unwrap();

        let profile = load_profile(config.path()).unwrap();
        assert!(profile.presets_seeded);
        assert_eq!(profile.agents.len(), 1);
        assert_eq!(profile.agents[0].id, "claude");
    }

    #[test]
    fn scan_reads_description_and_matches_it() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(
            slot.path(),
            "demo",
            "---\nname: demo\ndescription: Reviews pull requests\n---\n# demo\n",
        );
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: program.path().join("data").to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "custom-1".into(),
                display_name: "My Tool".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "pull requests").unwrap();
        let local = page.agents[0].slots[0]
            .groups
            .iter()
            .find(|g| g.source == "localOnly")
            .unwrap();
        assert_eq!(local.skills.len(), 1);
        assert_eq!(local.skills[0].description, "Reviews pull requests");

        let miss = scan_skills(&paths, home.path(), "unrelated").unwrap();
        let local = miss.agents[0].slots[0]
            .groups
            .iter()
            .find(|g| g.source == "localOnly")
            .unwrap();
        assert!(local.skills.is_empty());
    }

    #[test]
    fn scan_folds_block_scalar_description() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(
            slot.path(),
            "demo",
            "---\nname: demo\ndescription: >-\n  Reviews pull requests\n  with care.\n---\n# demo\n",
        );
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: program.path().join("data").to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "custom-1".into(),
                display_name: "My Tool".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let local = page.agents[0].slots[0]
            .groups
            .iter()
            .find(|g| g.source == "localOnly")
            .unwrap();
        assert_eq!(
            local.skills[0].description,
            "Reviews pull requests with care."
        );
    }

    #[test]
    fn scan_rewrites_saved_cursor_names_and_readonly_codex_legacy() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let legacy = home.path().join(".codex/skills");
        write_skill(&legacy, "old", "# old\n");
        let cursor_slot = home.path().join(".cursor/skills");
        write_skill(&cursor_slot, "c", "# c\n");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Cursor".into(),
                slot_path: cursor_slot.to_string_lossy().into_owned(),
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
                slot_path: legacy.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let mcp_path = home.path().join(".cursor/mcp.json");
        let mut saved = load_profile(config.path()).unwrap();
        saved
            .agents
            .iter_mut()
            .find(|a| a.id == "cursor")
            .unwrap()
            .display_name = "Cursor".into();
        saved
            .agents
            .iter_mut()
            .find(|a| a.id == "codex")
            .unwrap()
            .slots[0]
            .writable = true;
        saved.mcp_clients.push(crate::profile::RegisteredMcpClient {
            id: "cursor".into(),
            display_name: "Cursor".into(),
            config_path: mcp_path.to_string_lossy().into_owned(),
            format: "json".into(),
            writable: true,
        });
        crate::open::save_profile(config.path(), &saved).unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let cursor = page.agents.iter().find(|a| a.id == "cursor").unwrap();
        assert_eq!(cursor.display_name, "Grok Build");
        assert!(cursor.slots[0].writable);
        let codex = page.agents.iter().find(|a| a.id == "codex").unwrap();
        assert_eq!(codex.slots.len(), 1);
        assert!(!codex.slots[0].writable);
        assert!(codex.also_reads_note.is_none());
        let names: Vec<_> = codex.slots[0]
            .groups
            .iter()
            .flat_map(|g| g.skills.iter().map(|s| s.name.as_str()))
            .collect();
        assert_eq!(names, vec!["old"]);
        assert!(page.agents.iter().any(|a| a.id == "general"));
        assert!(home.path().join(".agents/skills").is_dir());
        assert!(!home.path().join(".agents/skills/old").exists());
        let profile = load_profile(config.path()).unwrap();
        assert_eq!(profile.mcp_clients[0].display_name, "Grok Build");
        assert_eq!(profile.mcp_clients[0].id, "cursor");
        assert!(profile.mcp_clients[0]
            .config_path
            .replace('\\', "/")
            .ends_with("/.cursor/mcp.json"));

        remove_agent_slot(&paths, "codex", &codex.slots[0].path).unwrap();
        let again = scan_skills(&paths, home.path(), "").unwrap();
        let codex = again.agents.iter().find(|a| a.id == "codex").unwrap();
        assert!(codex.slots.is_empty());
        assert_eq!(codex.also_reads_note.as_deref(), Some("技能在通用 Agent"));
        assert!(legacy.join("old/SKILL.md").is_file());
    }

    #[test]
    fn codex_without_legacy_dir_stays_registered() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let paths = open_paths_in(config.path(), program.path());
        let missing = home.path().join(".codex/skills");
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: missing.to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let page = scan_skills(&paths, home.path(), "").unwrap();
        let codex = page.agents.iter().find(|a| a.id == "codex").unwrap();
        assert!(codex.slots.is_empty());
        assert_eq!(codex.also_reads_note.as_deref(), Some("技能在通用 Agent"));
        assert!(page.agents.iter().any(|a| a.id == "general"));
        assert!(home.path().join(".agents/skills").is_dir());
        assert!(!missing.exists());
        assert!(agent_slot_path(&paths, "codex", &missing.to_string_lossy()).is_err());
        assert!(!home.path().join(".agents/.skill-lock.json").exists());
    }

    #[test]
    fn remove_last_slot_unregisters_unless_codex() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "keep", "# k\n");
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "claude".into(),
                display_name: "Claude Code".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        remove_agent_slot(&paths, "claude", &slot.path().to_string_lossy()).unwrap();
        assert!(load_profile(config.path()).unwrap().agents.is_empty());
        assert!(slot.path().join("keep/SKILL.md").is_file());

        let extra = tempfile::tempdir().unwrap();
        register_agent(
            &paths,
            AgentRegistration {
                id: "codex".into(),
                display_name: "Codex".into(),
                slot_path: extra.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        remove_agent_slot(&paths, "codex", &extra.path().to_string_lossy()).unwrap();
        let codex = load_profile(config.path())
            .unwrap()
            .agents
            .into_iter()
            .find(|a| a.id == "codex")
            .unwrap();
        assert!(codex.slots.is_empty());
        assert!(extra.path().is_dir());
    }

    #[test]
    fn register_rejects_path_owned_by_another_agent() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        fs::create_dir_all(slot.path()).unwrap();
        let paths = open_paths_in(config.path(), program.path());
        register_agent(
            &paths,
            AgentRegistration {
                id: "general".into(),
                display_name: "通用 Agent".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let err = register_agent(
            &paths,
            AgentRegistration {
                id: "claude".into(),
                display_name: "Claude Code".into(),
                slot_path: slot.path().to_string_lossy().into_owned(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap_err();
        assert!(
            err.to_string().contains("通用 Agent"),
            "expected owner name, got {err}"
        );
        let saved = load_profile(config.path()).unwrap();
        assert_eq!(saved.agents.len(), 1);
        assert_eq!(saved.agents[0].id, "general");
    }

    #[test]
    fn scan_adds_personal_skill_dir_and_drops_it_when_the_template_is_removed() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let slot = tempfile::tempdir().unwrap();
        write_skill(slot.path(), "local", "# local\n");
        let personal = home
            .path()
            .join(".grok")
            .join("agent-host-daemon")
            .join("cursor_agent_stores")
            .join("u1")
            .join("files")
            .join("skills");
        write_skill(&personal, "stored", "# stored\n");
        let session = home
            .path()
            .join(".grok")
            .join("agent-host-daemon")
            .join("cursor_agent_stores")
            .join("abcd-session")
            .join("files")
            .join("skills");
        write_skill(&session, "nope", "# nope\n");

        let paths = open_paths_in(config.path(), program.path());
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        fs::create_dir_all(config.path()).unwrap();
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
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
        let mut saved = load_profile(config.path()).unwrap();
        saved.skill_dir_templates =
            Some(vec![crate::skill_dir::DEFAULT_SKILL_DIR_TEMPLATE.to_string()]);
        crate::open::save_profile(&paths.config_dir, &saved).unwrap();

        let page = scan_skills(&paths, home.path(), "").unwrap();
        let cursor = page.agents.iter().find(|agent| agent.id == "cursor").unwrap();
        assert_eq!(cursor.slots.len(), 2);
        assert!(cursor.slots.iter().any(|slot| {
            slot.writable && slot.path.replace('\\', "/").ends_with("/u1/files/skills")
        }));
        assert!(!cursor.slots.iter().any(|slot| slot.path.contains("abcd-session")));
        assert_eq!(cursor.dir_templates.len(), 1);
        let names: Vec<_> = cursor
            .slots
            .iter()
            .flat_map(|slot| slot.groups.iter())
            .flat_map(|group| group.skills.iter())
            .map(|skill| skill.name.as_str())
            .collect();
        assert!(names.contains(&"stored"));
        let saved = load_profile(config.path()).unwrap();
        assert!(saved.skill_dir_templates.unwrap().is_empty());

        remove_agent_dir_template(
            &paths,
            home.path(),
            "cursor",
            crate::skill_dir::DEFAULT_SKILL_DIR_TEMPLATE,
        )
        .unwrap();
        let saved = load_profile(config.path()).unwrap();
        let cursor = saved.agents.iter().find(|agent| agent.id == "cursor").unwrap();
        assert_eq!(cursor.slots.len(), 1);
        assert!(!cursor.slots[0]
            .path
            .replace('\\', "/")
            .contains("/u1/files/skills"));
        add_agent_dir_template(
            &paths,
            home.path(),
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: r"{home}\missing\u*\skills".into(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap();
        let page = scan_skills(&paths, home.path(), "").unwrap();
        let cursor = page.agents.iter().find(|agent| agent.id == "cursor").unwrap();
        assert_eq!(cursor.slots.len(), 1);
        assert_eq!(cursor.dir_templates.len(), 1);
        assert!(cursor.dir_templates[0].matches.is_empty());

        let bad = add_agent_dir_template(
            &paths,
            home.path(),
            AgentRegistration {
                id: "cursor".into(),
                display_name: "Grok Build".into(),
                slot_path: r"{home}\u*s\skills".into(),
                writable: true,
                also_reads: None,
            },
        )
        .unwrap_err();
        assert!(bad.to_string().contains("* 后面不能再写字"), "{bad}");
        let saved = load_profile(config.path()).unwrap();
        let templates: Vec<_> = saved
            .agent_dir_templates
            .iter()
            .filter(|row| row.agent_id == "cursor")
            .map(|row| row.template.as_str())
            .collect();
        assert_eq!(templates, vec![r"{home}\missing\u*\skills"]);
    }

    #[test]
    fn scan_lists_library_skills_when_no_agent_is_registered() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills").join("solo")).unwrap();
        fs::write(
            library.join("skills").join("solo").join("SKILL.md"),
            "---\nname: solo\ndescription: Only in the library\n---\n# solo\n",
        )
        .unwrap();
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            agents: vec![],
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = open_paths_in(config.path(), program.path());

        let page = scan_skills(&paths, home.path(), "").unwrap();
        assert!(page.agents.is_empty());
        assert_eq!(page.library_skills.len(), 1);
        assert_eq!(page.library_skills[0].name, "solo");
        assert_eq!(page.library_skills[0].description, "Only in the library");
        assert_eq!(page.library_skills[0].summary_source, "libraryOnly");
        assert!(page.library_skills[0].agent_statuses.is_empty());
    }
}
