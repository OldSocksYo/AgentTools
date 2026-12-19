//! Call pinned `npx skills@…` for external skill check/update. Inject a fake CLI in tests.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::open::{load_profile, OpenError, OpenPaths};
use crate::skill::list_library_skill_names;

/// Result of spawning `npx skills …`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkillsCliOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Process boundary so tests never call a real `npx`.
pub trait SkillsCli {
    fn run(&mut self, args: &[String]) -> Result<SkillsCliOutput, String>;
}

/// Pinned package for `npx --yes <pkg> <args…>`.
///
/// Keep a concrete version (not `@latest`). 1.10.x discovers unpromoted dirs
/// such as `in-progress/` / `misc/` that 1.3.7's ~27-skill set missed.
const SKILLS_NPX_PACKAGE: &str = "skills@1.10.1";

/// Marker relative to a skill dir that lock-tracked package installs often share
/// (e.g. Cursor/`npx skills` packages that ship `agents/openai.yaml`).
const TOOL_INSTALL_MARKER: &str = "agents/openai.yaml";

/// Real adapter: `npx --yes skills@1.10.1 <args…>`.
///
/// On Windows, `Command::new("npx")` cannot launch `npx.cmd`; go through `cmd /C`.
#[derive(Debug, Default)]
pub struct SystemSkillsCli;

impl SkillsCli for SystemSkillsCli {
    fn run(&mut self, args: &[String]) -> Result<SkillsCliOutput, String> {
        let mut cmd = npx_skills_command();
        for a in args {
            cmd.arg(a);
        }
        // Non-interactive; keep env except force UTF-8-ish output when possible.
        cmd.env("NO_COLOR", "1");
        match cmd.output() {
            Ok(out) => Ok(SkillsCliOutput {
                exit_code: out.status.code().unwrap_or(1),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(
                "本机未找到 npx（需要已安装 Node.js）。请安装 Node 后再检查/升级工具安装的 skill。".into(),
            ),
            Err(e) => Err(format!("无法启动 npx: {e}")),
        }
    }
}

fn npx_skills_command() -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // `npx` on Windows is typically `npx.cmd`; CreateProcess cannot run it directly.
        let mut cmd = Command::new("cmd");
        cmd.arg("/D");
        cmd.arg("/C");
        cmd.arg("npx");
        cmd.arg("--yes");
        cmd.arg(SKILLS_NPX_PACKAGE);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("npx");
        cmd.arg("--yes");
        cmd.arg(SKILLS_NPX_PACKAGE);
        cmd
    }
}

/// Outcome of `npx skills check` (global scope).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillUpdateCheck {
    pub upgradable: Vec<String>,
    /// CLI / audit warnings to show in the UI.
    pub warnings: Vec<String>,
    /// Combined stdout+stderr for the detail panel.
    pub message: String,
    /// How many library∩lock object entries were upserted into `skill-lock-entries.json`.
    #[serde(default)]
    pub lock_entries_captured: usize,
}

/// Outcome of `npx skills update -- <names> -g -y`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillUpgradeResult {
    /// Names the CLI reported as updated (not the request list).
    pub upgraded: Vec<String>,
    pub warnings: Vec<String>,
    pub message: String,
    /// Library already has a body with the same name — UI may ask to 采纳.
    pub library_same_names: Vec<String>,
}

/// Run `npx skills check -g` and parse upgradable skill names + warnings.
/// Exit code 1 with updates is normal for the CLI; only spawn failures are errors.
///
/// After a successful CLI check, also copies object lock entries for skills that
/// already exist in the library into `{library}/skill-lock-entries.json`.
pub fn check_skill_updates(
    paths: &OpenPaths,
    home: &Path,
    cli: &mut dyn SkillsCli,
) -> Result<SkillUpdateCheck, OpenError> {
    let args = vec!["check".into(), "-g".into()];
    let out = cli.run(&args).map_err(OpenError::Skill)?;
    let message = combine_output(&out);
    let (upgradable, mut warnings) = parse_check_output(&out.stdout, &out.stderr);
    if looks_like_missing_npx_package(&message) {
        return Err(OpenError::Skill(
            "无法运行 npx skills。请确认已安装 Node.js，并可执行 `npx skills --help`。".into(),
        ));
    }
    // Exit codes other than 0/1 with no parseable updates → surface as soft warning.
    if out.exit_code > 1 && upgradable.is_empty() {
        warnings.push(format!("npx skills check 退出码 {}", out.exit_code));
    }

    let lock_entries_captured = match sync_library_lock_entries_from_locks(paths, home) {
        Ok(n) => n,
        Err(e) => {
            warnings.push(format!("补齐库锁缓存失败：{e}"));
            0
        }
    };

    Ok(SkillUpdateCheck {
        upgradable,
        warnings,
        message,
        lock_entries_captured,
    })
}

/// Upsert into the library cache every object lock entry whose skill name is already
/// in `{library}/skills/`. Sources: global `.skill-lock.json`, then each registered
/// slot's `skills-lock.json`. Later sources overwrite earlier ones for the same name.
pub fn sync_library_lock_entries_from_locks(
    paths: &OpenPaths,
    home: &Path,
) -> Result<usize, OpenError> {
    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    if library.as_os_str().is_empty() {
        return Ok(0);
    }
    let library_names: HashSet<String> = list_library_skill_names(&library)?.into_iter().collect();
    if library_names.is_empty() {
        return Ok(0);
    }

    let mut by_name: std::collections::BTreeMap<String, serde_json::Value> =
        std::collections::BTreeMap::new();

    collect_matching_lock_entries(
        &global_skill_lock_path(home),
        &library_names,
        &mut by_name,
    );

    for agent in &profile.agents {
        for slot in &agent.slots {
            let slot_path = Path::new(slot.path.trim());
            if slot_path.as_os_str().is_empty() {
                continue;
            }
            // Global agents skills already covered via `.skill-lock.json`.
            if slot_matches_global(slot_path, &global_skills_dir(home)) {
                continue;
            }
            collect_matching_lock_entries(
                &slot_path.join("skills-lock.json"),
                &library_names,
                &mut by_name,
            );
        }
    }

    if by_name.is_empty() {
        return Ok(0);
    }
    let entries: Vec<(String, serde_json::Value)> = by_name.into_iter().collect();
    capture_lock_entries_to_library(&library, &entries)
}

fn collect_matching_lock_entries(
    lock_path: &Path,
    library_names: &HashSet<String>,
    into: &mut std::collections::BTreeMap<String, serde_json::Value>,
) {
    let Ok(text) = std::fs::read_to_string(lock_path) else {
        return;
    };
    let Ok(map) = read_skills_object_map(&text) else {
        return;
    };
    for name in library_names {
        if let Some(entry) = map.get(name) {
            if entry.is_object() {
                into.insert(name.clone(), entry.clone());
            }
        }
    }
}

/// Run `npx skills update -- <names…> -g -y` (never `--bypass-audit`).
pub fn upgrade_skills(
    paths: &OpenPaths,
    cli: &mut dyn SkillsCli,
    skill_names: &[String],
) -> Result<SkillUpgradeResult, OpenError> {
    let mut names = Vec::new();
    for raw in skill_names {
        let n = raw.trim();
        if n.is_empty() {
            continue;
        }
        if n.starts_with('-') {
            return Err(OpenError::Skill(format!("invalid skill name `{n}`")));
        }
        if n.contains(['/', '\\']) || n == "." || n == ".." {
            return Err(OpenError::Skill(format!("invalid skill name `{n}`")));
        }
        if !names.iter().any(|x: &String| x == n) {
            names.push(n.to_string());
        }
    }
    if names.is_empty() {
        return Err(OpenError::Skill("skill names are required".into()));
    }

    // No `--` before names: `skills` treats a leading `--` as an unknown command.
    // Names are validated above not to start with `-`.
    let mut args = vec!["update".into()];
    args.extend(names.iter().cloned());
    args.push("-g".into());
    args.push("-y".into());

    let out = cli.run(&args).map_err(OpenError::Skill)?;
    let message = combine_output(&out);
    let warnings = extract_warnings(&out.stdout, &out.stderr);
    if out.exit_code != 0 {
        return Err(OpenError::Skill(format!(
            "升级失败（退出码 {}）：{}",
            out.exit_code,
            first_useful_line(&message).unwrap_or_else(|| "npx skills update 失败".into())
        )));
    }

    let upgraded = parse_updated_skill_names(&out.stdout, &out.stderr);

    let profile = load_profile(&paths.config_dir)?;
    let library = PathBuf::from(&profile.library_path);
    let library_names: HashSet<String> = if library.as_os_str().is_empty() {
        HashSet::new()
    } else {
        list_library_skill_names(&library)?.into_iter().collect()
    };
    let mut library_same_names = Vec::new();
    for n in &names {
        if library_names.contains(n) {
            library_same_names.push(n.clone());
        }
    }

    Ok(SkillUpgradeResult {
        upgraded,
        warnings,
        message,
        library_same_names,
    })
}

fn combine_output(out: &SkillsCliOutput) -> String {
    let mut parts = Vec::new();
    if !out.stdout.trim().is_empty() {
        parts.push(out.stdout.trim().to_string());
    }
    if !out.stderr.trim().is_empty() {
        parts.push(out.stderr.trim().to_string());
    }
    parts.join("\n")
}

fn looks_like_missing_npx_package(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("could not determine executable")
        || lower.contains("not found: skills")
        || lower.contains("command not found")
}

fn first_useful_line(message: &str) -> Option<String> {
    let cleaned = strip_ansi(message);
    let lines: Vec<&str> = cleaned
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    for line in &lines {
        let lower = line.to_ascii_lowercase();
        if lower.contains("no matching")
            || lower.contains("error")
            || lower.contains("failed")
            || lower.contains("not found")
            || line.starts_with('✗')
            || line.strip_prefix('x').is_some_and(|rest| rest.starts_with(' '))
        {
            return Some((*line).trim_start_matches(['x', '✗', ' ']).to_string());
        }
    }
    lines
        .into_iter()
        .find(|l| !is_cli_noise_line(l))
        .map(str::to_string)
}

fn is_cli_noise_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return true;
    }
    if trimmed.starts_with("Tip:") || trimmed.starts_with("T   skills") {
        return true;
    }
    // ASCII / block banner rows from the skills CLI splash.
    let alnum = trimmed.chars().filter(|c| c.is_ascii_alphanumeric()).count();
    if alnum == 0 {
        return true;
    }
    trimmed.contains('█') || trimmed.contains('╔') || trimmed.contains('╚')
}

/// Parse `No matching skills found for: a, b, c` from skills CLI output.
fn parse_no_matching_skills(message: &str) -> Option<Vec<String>> {
    let cleaned = strip_ansi(message);
    for line in cleaned.lines() {
        let trimmed = line.trim().trim_start_matches(['x', '✗', ' ', '|']);
        let lower = trimmed.to_ascii_lowercase();
        let Some(rest) = lower
            .find("no matching skills found for:")
            .map(|i| trimmed[i + "no matching skills found for:".len()..].trim())
        else {
            continue;
        };
        let names: Vec<String> = rest
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect();
        if !names.is_empty() {
            return Some(names);
        }
    }
    None
}

/// Names the CLI explicitly reported as updated (e.g. `Updated demo`).
fn parse_updated_skill_names(stdout: &str, stderr: &str) -> Vec<String> {
    let mut upgraded = Vec::new();
    for line in strip_ansi(stdout)
        .lines()
        .chain(strip_ansi(stderr).lines())
    {
        let trimmed = line.trim();
        if let Some(name) = parse_updated_marker_line(trimmed) {
            push_unique(&mut upgraded, name);
        }
    }
    upgraded
}

fn parse_updated_marker_line(line: &str) -> Option<String> {
    let rest = line.strip_prefix("Updated ")?;
    let name = rest.split_whitespace().next().unwrap_or("");
    if name.is_empty() {
        return None;
    }
    Some(name.to_string())
}

/// Parse check stdout/stderr into upgradable names and warning lines.
pub fn parse_check_output(stdout: &str, stderr: &str) -> (Vec<String>, Vec<String>) {
    let cleaned_out = strip_ansi(stdout);
    let cleaned_err = strip_ansi(stderr);
    let mut upgradable = Vec::new();
    let warnings = extract_warnings(&cleaned_out, &cleaned_err);

    if let Some(from_json) = try_parse_check_json(&cleaned_out) {
        for name in from_json {
            push_unique(&mut upgradable, name);
        }
        return (upgradable, warnings);
    }

    for line in cleaned_out.lines().chain(cleaned_err.lines()) {
        let trimmed = line.trim();
        if let Some(name) = parse_upgrade_marker_line(trimmed) {
            push_unique(&mut upgradable, name);
        }
    }
    (upgradable, warnings)
}

fn try_parse_check_json(stdout: &str) -> Option<Vec<String>> {
    let trimmed = stdout.trim();
    if !trimmed.starts_with('[') {
        return None;
    }
    #[derive(Deserialize)]
    struct Row {
        name: String,
    }
    let rows: Vec<Row> = serde_json::from_str(trimmed).ok()?;
    Some(rows.into_iter().map(|r| r.name).filter(|n| !n.is_empty()).collect())
}

fn parse_upgrade_marker_line(line: &str) -> Option<String> {
    // "↑ skill-name" or "↑  skill-name"
    let rest = line.strip_prefix('↑').or_else(|| line.strip_prefix("↑"))?;
    let name = rest.trim();
    if name.is_empty() || name.contains(' ') {
        // Take first token if "↑ name (extra)"
        let token = name.split_whitespace().next().unwrap_or("");
        if token.is_empty() || token == "source:" {
            return None;
        }
        return Some(token.to_string());
    }
    Some(name.to_string())
}

fn extract_warnings(stdout: &str, stderr: &str) -> Vec<String> {
    let mut warnings = Vec::new();
    for line in strip_ansi(stdout)
        .lines()
        .chain(strip_ansi(stderr).lines())
    {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.contains("warning")
            || lower.contains("warn")
            || lower.contains("audit")
            || trimmed.starts_with('✗')
            || lower.contains("could not check")
            || lower.contains("bypass-audit")
            || lower.contains("skills.sh")
        {
            push_unique(&mut warnings, trimmed.to_string());
        }
    }
    warnings
}

fn push_unique(list: &mut Vec<String>, value: String) {
    if !list.iter().any(|x| x == &value) {
        list.push(value);
    }
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(x) = chars.next() {
                    if x.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Load skill names from a project `skills-lock.json` or global `.skill-lock.json`.
pub fn load_lock_skill_names(lock_path: &Path) -> HashSet<String> {
    let Ok(text) = std::fs::read_to_string(lock_path) else {
        return HashSet::new();
    };
    parse_lock_skill_names(&text)
}

pub fn parse_lock_skill_names(text: &str) -> HashSet<String> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return HashSet::new();
    };
    let Some(skills) = value.get("skills") else {
        return HashSet::new();
    };
    match skills {
        serde_json::Value::Array(arr) => arr
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        serde_json::Value::Object(map) => map.keys().cloned().collect(),
        _ => HashSet::new(),
    }
}

/// True when the lock object form records at least one entry with a `source` field.
pub fn lock_has_tool_sources(text: &str) -> bool {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    let Some(serde_json::Value::Object(map)) = value.get("skills") else {
        return false;
    };
    map.values().any(|entry| {
        entry
            .get("source")
            .and_then(|s| s.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    })
}

fn skill_has_tool_install_marker(skill_dir: &Path) -> bool {
    skill_dir.join(TOOL_INSTALL_MARKER).is_file()
}

/// When the lock tracks tool sources, also treat sibling skill dirs that share the
/// same install marker as lock-tracked ones as tool-installed — without hardcoding names.
///
/// Example: lock lists `tdd` from `mattpocock/skills` and that dir has
/// `agents/openai.yaml`; then `ask-matt` with the same marker is recognized too.
pub fn expand_tool_installed_by_lock_kin(
    slot: &Path,
    lock_names: &HashSet<String>,
    lock_text: &str,
) -> HashSet<String> {
    let mut out = HashSet::new();
    if lock_names.is_empty() || !lock_has_tool_sources(lock_text) {
        return out;
    }
    let locked_has_marker = lock_names.iter().any(|name| {
        skill_has_tool_install_marker(&slot.join(name))
    });
    if !locked_has_marker {
        return out;
    }
    let Ok(entries) = std::fs::read_dir(slot) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        if lock_names.contains(&name) {
            continue;
        }
        if !path.join("SKILL.md").is_file() {
            continue;
        }
        if skill_has_tool_install_marker(&path) {
            out.insert(name);
        }
    }
    out
}

/// Skill names this slot treats as tool-installed (npx), same rule as the skill scan.
///
/// Slot `skills-lock.json`, plus the global `~/.agents/.skill-lock.json` when `slot`
/// is the global agents skills directory. Global locks that record a tool `source`
/// also cover sibling dirs that share the install marker.
pub fn slot_lock_skill_names(slot: &Path, home: &Path) -> HashSet<String> {
    let mut names = load_lock_skill_names(&slot.join("skills-lock.json"));
    if paths_equal_path(slot, &global_skills_dir(home)) {
        let global_lock = global_skill_lock_path(home);
        let lock_text = std::fs::read_to_string(&global_lock).unwrap_or_default();
        let locked = parse_lock_skill_names(&lock_text);
        names.extend(locked.iter().cloned());
        names.extend(expand_tool_installed_by_lock_kin(slot, &locked, &lock_text));
    }
    names
}

fn paths_equal_path(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (crate::open::canonicalize_or_absolute(a), crate::open::canonicalize_or_absolute(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => {
            let left = a.to_string_lossy().replace('/', "\\");
            let right = b.to_string_lossy().replace('/', "\\");
            left.eq_ignore_ascii_case(&right)
        }
    }
}

/// Path to the global agents lock file under `home`.
pub fn global_skill_lock_path(home: &Path) -> PathBuf {
    home.join(".agents").join(".skill-lock.json")
}

/// Global agents skills directory under `home`.
pub fn global_skills_dir(home: &Path) -> PathBuf {
    home.join(".agents").join("skills")
}

/// Candidates for repairing an incomplete skill lock for one Agent slot.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLockRepairPlan {
    /// AgentTools agent id this plan was scanned for (`general`, `cursor`, …).
    pub agent_id: String,
    /// `npx skills add -a` value that writes only to this agent's global skills dir.
    pub cli_agent: String,
    /// Package/source to pass to `npx skills add` (from lock-tracked kin).
    pub source: String,
    /// Skill dirs present in this slot with the install marker but missing from the lock.
    pub skill_names: Vec<String>,
}

/// Result of running lock repair via `npx skills add`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillLockRepairResult {
    pub agent_id: String,
    pub cli_agent: String,
    pub source: String,
    /// Names now present in the lock after repair.
    pub repaired: Vec<String>,
    /// Still missing from the lock after the CLI run.
    pub still_missing: Vec<String>,
    pub warnings: Vec<String>,
    pub message: String,
}

/// Map AgentTools preset / registered agent id → `npx skills --agent` value.
///
/// Only ids with a known 1:1 global skills directory mapping are returned, so
/// repair never fans out to every detected agent (e.g. Cursor).
pub fn skills_cli_agent_for(agent_id: &str) -> Option<&'static str> {
    match agent_id.trim() {
        // skills CLI `codex`/`cline`/… global path is `~/.agents/skills` (= 通用 Agent).
        "general" => Some("codex"),
        "cursor" => Some("cursor"),
        "claude" => Some("claude-code"),
        "qoder" => Some("qoder"),
        // AgentTools `codex` does not own `~/.agents/skills` (that is 通用 Agent).
        // Skip CLI repair so it never writes a Codex skill tree.
        _ => None,
    }
}

/// Prefer the lock source that already tracks the most marker-bearing skills.
fn primary_marker_source(lock_text: &str, slot: &Path, locked: &HashSet<String>) -> Option<String> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(lock_text) else {
        return None;
    };
    let Some(serde_json::Value::Object(map)) = value.get("skills") else {
        return None;
    };
    let mut counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (name, entry) in map {
        if !locked.contains(name) {
            continue;
        }
        let Some(source) = entry
            .get("source")
            .and_then(|s| s.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if skill_has_tool_install_marker(&slot.join(name)) {
            *counts.entry(source.to_string()).or_insert(0) += 1;
        }
    }
    counts.into_iter().max_by_key(|(_, n)| *n).map(|(source, _)| source)
}

/// Plan lock repair for one Agent slot when kin-expanded skills are missing from the lock.
///
/// Scans `slot` only (the currently selected Agent). Uses the global
/// `~/.agents/.skill-lock.json` as the lock source of truth for tool installs.
pub fn plan_skill_lock_repair(home: &Path, agent_id: &str, slot: &Path) -> Option<SkillLockRepairPlan> {
    let cli_agent = skills_cli_agent_for(agent_id)?.to_string();
    let lock_path = global_skill_lock_path(home);
    let lock_text = std::fs::read_to_string(&lock_path).ok()?;
    let locked = parse_lock_skill_names(&lock_text);
    let mut missing: Vec<String> = expand_tool_installed_by_lock_kin(slot, &locked, &lock_text)
        .into_iter()
        .collect();
    if missing.is_empty() {
        return None;
    }
    missing.sort();
    // Prefer sources evidenced by markers in the canonical global dir, then this slot.
    let source = primary_marker_source(&lock_text, &global_skills_dir(home), &locked)
        .or_else(|| primary_marker_source(&lock_text, slot, &locked))?;
    Some(SkillLockRepairPlan {
        agent_id: agent_id.to_string(),
        cli_agent,
        source,
        skill_names: missing,
    })
}

/// Repair the skill lock for one Agent by re-adding missing kin skills through `npx skills add`.
///
/// Always passes `-a <cli_agent>` so the CLI only writes that agent's directory
/// (e.g. 通用 → `~/.agents/skills`, Cursor → `~/.cursor/skills`), never every detected agent.
///
/// When `skill_names` is empty, repairs the full plan. Otherwise only the requested
/// names that are still missing from the lock. May refresh local files from the source.
pub fn repair_skill_lock(
    home: &Path,
    cli: &mut dyn SkillsCli,
    agent_id: &str,
    slot: &Path,
    skill_names: &[String],
) -> Result<SkillLockRepairResult, OpenError> {
    let Some(plan) = plan_skill_lock_repair(home, agent_id, slot) else {
        return Err(OpenError::Skill("没有需要补全的锁项".into()));
    };
    if plan.source.trim().is_empty()
        || plan.source.contains(['\\', '\n', '\r'])
        || plan.source.starts_with('-')
    {
        return Err(OpenError::Skill(format!(
            "invalid skill source `{}`",
            plan.source
        )));
    }
    if plan.cli_agent.trim().is_empty()
        || plan.cli_agent.contains(['\\', '\n', '\r', ' '])
        || plan.cli_agent.starts_with('-')
    {
        return Err(OpenError::Skill(format!(
            "invalid skills CLI agent `{}`",
            plan.cli_agent
        )));
    }

    let missing: HashSet<&str> = plan.skill_names.iter().map(String::as_str).collect();
    let mut selected = Vec::new();
    if skill_names.is_empty() {
        selected = plan.skill_names.clone();
    } else {
        for raw in skill_names {
            let n = raw.trim();
            if n.is_empty() {
                continue;
            }
            if !missing.contains(n) {
                return Err(OpenError::Skill(format!(
                    "「{n}」不在缺锁列表中，或已写入锁"
                )));
            }
            if n.starts_with('-') || n.contains(['/', '\\']) || n == "." || n == ".." {
                return Err(OpenError::Skill(format!("invalid skill name `{n}`")));
            }
            if !selected.iter().any(|x: &String| x == n) {
                selected.push(n.to_string());
            }
        }
        if selected.is_empty() {
            return Err(OpenError::Skill("请选择要补全的 skill".into()));
        }
        selected.sort();
    }
    for name in &selected {
        let n = name.trim();
        if n.is_empty() || n.starts_with('-') || n.contains(['/', '\\']) || n == "." || n == ".." {
            return Err(OpenError::Skill(format!("invalid skill name `{name}`")));
        }
    }

    let mut args = vec![
        "add".into(),
        plan.source.clone(),
        "-g".into(),
        "-a".into(),
        plan.cli_agent.clone(),
        "-y".into(),
    ];
    for name in &selected {
        args.push("-s".into());
        args.push(name.clone());
    }

    let out = cli.run(&args).map_err(OpenError::Skill)?;
    let message = combine_output(&out);
    let mut warnings = extract_warnings(&out.stdout, &out.stderr);
    if looks_like_missing_npx_package(&message) {
        return Err(OpenError::Skill(
            "无法运行 npx skills。请确认已安装 Node.js，并可执行 `npx skills --help`。".into(),
        ));
    }
    if out.exit_code != 0 {
        if let Some(names) = parse_no_matching_skills(&message) {
            let shown = if names.len() > 8 {
                format!("{} 等 {} 个", names[..8].join("、"), names.len())
            } else {
                names.join("、")
            };
            return Err(OpenError::Skill(format!(
                "补全锁失败：当前 skills CLI（{SKILLS_NPX_PACKAGE}）在来源 {} 的发现集里找不到（{}）。它们可能仍在未晋升目录、需更新 CLI，或应从对端合并锁，而不是本机拼写锁条目。",
                plan.source, shown
            )));
        }
        return Err(OpenError::Skill(format!(
            "补全锁失败（退出码 {}）：{}",
            out.exit_code,
            first_useful_line(&message).unwrap_or_else(|| "npx skills add 失败".into())
        )));
    }

    let lock_path = global_skill_lock_path(home);
    let lock_text = std::fs::read_to_string(&lock_path).unwrap_or_default();
    let locked = parse_lock_skill_names(&lock_text);
    let mut repaired = Vec::new();
    let mut still_missing = Vec::new();
    for name in &selected {
        if locked.contains(name) {
            repaired.push(name.clone());
        } else {
            still_missing.push(name.clone());
        }
    }
    if !still_missing.is_empty() {
        warnings.push(format!(
            "仍有 {} 个未写入锁：{}",
            still_missing.len(),
            still_missing.join("、")
        ));
    }

    Ok(SkillLockRepairResult {
        agent_id: plan.agent_id,
        cli_agent: plan.cli_agent,
        source: plan.source,
        repaired,
        still_missing,
        warnings,
        message,
    })
}

/// Library-side cache of real lock entries, synced with the skill library.
pub const LIBRARY_LOCK_ENTRIES_FILE: &str = "skill-lock-entries.json";

/// `{library}/skill-lock-entries.json`
pub fn library_lock_entries_path(library: &Path) -> PathBuf {
    library.join(LIBRARY_LOCK_ENTRIES_FILE)
}

/// Which lock file receives merges for this slot: global agents lock, else slot `skills-lock.json`.
pub fn lock_file_for_slot(home: &Path, slot: &Path) -> PathBuf {
    let global = global_skills_dir(home);
    if slot_matches_global(slot, &global) {
        global_skill_lock_path(home)
    } else {
        slot.join("skills-lock.json")
    }
}

/// Same as [`lock_file_for_slot`] when the slot path is `…/.agents/skills` (home inferred).
/// Otherwise `slot/skills-lock.json`. Used by install/adopt so callers need not pass home.
pub fn lock_file_for_slot_path(slot: &Path) -> PathBuf {
    if let Some(home) = infer_home_from_agents_skills_slot(slot) {
        global_skill_lock_path(&home)
    } else {
        slot.join("skills-lock.json")
    }
}

/// If `slot` is `home/.agents/skills`, return `home`.
fn infer_home_from_agents_skills_slot(slot: &Path) -> Option<PathBuf> {
    let slot = crate::open::canonicalize_or_absolute(slot).ok()?;
    let skills_name = slot.file_name()?.to_str()?;
    if !skills_name.eq_ignore_ascii_case("skills") {
        return None;
    }
    let agents = slot.parent()?;
    let agents_name = agents.file_name()?.to_str()?;
    if !agents_name.eq_ignore_ascii_case(".agents") {
        return None;
    }
    agents.parent().map(Path::to_path_buf)
}

fn empty_library_lock_entries() -> serde_json::Value {
    serde_json::json!({
        "version": 1,
        "skills": {}
    })
}

/// Read one object entry from a lock (or library cache) JSON file.
pub fn read_lock_entry(lock_path: &Path, skill_name: &str) -> Option<serde_json::Value> {
    let text = std::fs::read_to_string(lock_path).ok()?;
    let map = read_skills_object_map(&text).ok()?;
    let entry = map.get(skill_name)?.clone();
    if entry.is_object() {
        Some(entry)
    } else {
        None
    }
}

/// Upsert object entries into `{library}/skill-lock-entries.json` by skill name.
pub fn capture_lock_entries_to_library(
    library: &Path,
    entries: &[(String, serde_json::Value)],
) -> Result<usize, OpenError> {
    if entries.is_empty() {
        return Ok(0);
    }
    let path = library_lock_entries_path(library);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let mut doc = if text.trim().is_empty() {
        empty_library_lock_entries()
    } else {
        serde_json::from_str(&text).map_err(|e| {
            OpenError::Skill(format!("库锁缓存不是合法 JSON：{e}"))
        })?
    };
    if !doc.get("skills").map(|s| s.is_object()).unwrap_or(false) {
        doc = empty_library_lock_entries();
    }
    let Some(serde_json::Value::Object(skills)) = doc.get_mut("skills") else {
        return Err(OpenError::Skill("库锁缓存缺少 skills 对象".into()));
    };
    let mut written = 0usize;
    for (name, entry) in entries {
        if !entry.is_object() {
            continue;
        }
        skills.insert(name.clone(), entry.clone());
        written += 1;
    }
    if written == 0 {
        return Ok(0);
    }
    std::fs::create_dir_all(library).map_err(|e| {
        OpenError::Skill(format!("无法创建库目录：{e}"))
    })?;
    let pretty = serde_json::to_string_pretty(&doc).map_err(|e| {
        OpenError::Skill(format!("无法序列化库锁缓存：{e}"))
    })?;
    std::fs::write(&path, pretty).map_err(|e| {
        OpenError::Skill(format!("无法写入库锁缓存：{e}"))
    })?;
    Ok(written)
}

/// Copy the slot lock object entry for `skill_name` into the library cache (no-op if missing).
pub fn capture_skill_lock_to_library(
    slot: &Path,
    library: &Path,
    skill_name: &str,
) -> Result<bool, OpenError> {
    let lock_path = lock_file_for_slot_path(slot);
    let Some(entry) = read_lock_entry(&lock_path, skill_name) else {
        return Ok(false);
    };
    let n = capture_lock_entries_to_library(library, &[(skill_name.to_string(), entry)])?;
    Ok(n > 0)
}

/// Load one cached lock entry from the library, if present.
pub fn load_library_lock_entry(library: &Path, skill_name: &str) -> Option<serde_json::Value> {
    read_lock_entry(&library_lock_entries_path(library), skill_name)
}

/// Upsert object entries into this slot's lock file by name. Never replaces the whole file.
pub fn upsert_lock_entries(
    slot: &Path,
    entries: &[(String, serde_json::Value)],
) -> Result<usize, OpenError> {
    if entries.is_empty() {
        return Ok(0);
    }
    let local_path = lock_file_for_slot_path(slot);
    let local_text = std::fs::read_to_string(&local_path).unwrap_or_default();
    let mut local_doc = if local_text.trim().is_empty() {
        empty_lock_document()
    } else {
        serde_json::from_str(&local_text).map_err(|e| {
            OpenError::Skill(format!("本机锁文件不是合法 JSON：{e}"))
        })?
    };
    if !local_doc.get("skills").map(|s| s.is_object()).unwrap_or(false) {
        if local_doc.get("skills").map(|s| s.is_array()).unwrap_or(false) {
            return Err(OpenError::Skill(
                "本机锁是旧版数组格式，无法按条目合并。请先备份后换成带 skills 对象的锁文件。".into(),
            ));
        }
        local_doc = empty_lock_document();
    }
    let Some(serde_json::Value::Object(local_skills)) = local_doc.get_mut("skills") else {
        return Err(OpenError::Skill("本机锁缺少 skills 对象".into()));
    };

    let mut written = 0usize;
    for (name, entry) in entries {
        if !entry.is_object() {
            continue;
        }
        local_skills.insert(name.clone(), entry.clone());
        written += 1;
    }
    if written == 0 {
        return Ok(0);
    }

    if let Some(parent) = local_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            OpenError::Skill(format!("无法创建锁目录：{e}"))
        })?;
    }
    let pretty = serde_json::to_string_pretty(&local_doc).map_err(|e| {
        OpenError::Skill(format!("无法序列化锁文件：{e}"))
    })?;
    std::fs::write(&local_path, pretty).map_err(|e| {
        OpenError::Skill(format!("无法写入锁文件：{e}"))
    })?;
    Ok(written)
}

/// After install/overwrite: merge the library cache entry into the slot lock if present.
pub fn apply_library_lock_entry(
    slot: &Path,
    library: &Path,
    skill_name: &str,
) -> Result<bool, OpenError> {
    let Some(entry) = load_library_lock_entry(library, skill_name) else {
        return Ok(false);
    };
    let n = upsert_lock_entries(slot, &[(skill_name.to_string(), entry)])?;
    Ok(n > 0)
}

fn slot_matches_global(slot: &Path, global: &Path) -> bool {
    if slot == global {
        return true;
    }
    match (std::fs::canonicalize(slot), std::fs::canonicalize(global)) {
        (Ok(a), Ok(b)) => a == b,
        _ => {
            let a = slot.to_string_lossy();
            let b = global.to_string_lossy();
            !a.is_empty() && a.eq_ignore_ascii_case(&b)
        }
    }
}

fn read_skills_object_map(text: &str) -> Result<serde_json::Map<String, serde_json::Value>, OpenError> {
    let value: serde_json::Value = serde_json::from_str(text).map_err(|e| {
        OpenError::Skill(format!("锁文件不是合法 JSON：{e}"))
    })?;
    match value.get("skills") {
        Some(serde_json::Value::Object(map)) => Ok(map.clone()),
        Some(serde_json::Value::Array(_)) => Err(OpenError::Skill(
            "对端锁是旧版数组格式，缺少可合并的条目详情。请换用带 skills 对象的 `.skill-lock.json`。".into(),
        )),
        _ => Err(OpenError::Skill("锁文件缺少 skills 对象".into())),
    }
}

fn empty_lock_document() -> serde_json::Value {
    serde_json::json!({
        "version": 3,
        "skills": {}
    })
}

/// Merge selected skill lock entries from a peer lock file into this slot's lock.
///
/// Only upserts the requested names that exist on the peer. Never overwrites the whole
/// lock file, and never invents entries that the peer does not have.
pub fn merge_skill_lock_from_peer(
    home: &Path,
    agent_id: &str,
    slot: &Path,
    peer_lock_path: &Path,
    skill_names: &[String],
) -> Result<SkillLockRepairResult, OpenError> {
    let Some(plan) = plan_skill_lock_repair(home, agent_id, slot) else {
        return Err(OpenError::Skill("没有需要补全的锁项".into()));
    };
    let missing: HashSet<&str> = plan.skill_names.iter().map(String::as_str).collect();
    let mut selected = Vec::new();
    if skill_names.is_empty() {
        selected = plan.skill_names.clone();
    } else {
        for raw in skill_names {
            let n = raw.trim();
            if n.is_empty() {
                continue;
            }
            if !missing.contains(n) {
                return Err(OpenError::Skill(format!(
                    "「{n}」不在缺锁列表中，或已写入锁"
                )));
            }
            if n.starts_with('-') || n.contains(['/', '\\']) || n == "." || n == ".." {
                return Err(OpenError::Skill(format!("invalid skill name `{n}`")));
            }
            if !selected.iter().any(|x: &String| x == n) {
                selected.push(n.to_string());
            }
        }
        if selected.is_empty() {
            return Err(OpenError::Skill("请选择要补全的 skill".into()));
        }
        selected.sort();
    }

    let peer_text = std::fs::read_to_string(peer_lock_path).map_err(|e| {
        OpenError::Skill(format!("无法读取对端锁文件：{e}"))
    })?;
    let peer_skills = read_skills_object_map(&peer_text)?;

    let local_path = lock_file_for_slot(home, slot);
    let local_text = std::fs::read_to_string(&local_path).unwrap_or_default();
    let mut local_doc = if local_text.trim().is_empty() {
        empty_lock_document()
    } else {
        serde_json::from_str(&local_text).map_err(|e| {
            OpenError::Skill(format!("本机锁文件不是合法 JSON：{e}"))
        })?
    };
    if !local_doc.get("skills").map(|s| s.is_object()).unwrap_or(false) {
        if local_doc.get("skills").map(|s| s.is_array()).unwrap_or(false) {
            return Err(OpenError::Skill(
                "本机锁是旧版数组格式，无法按条目合并。请先备份后换成带 skills 对象的锁文件。".into(),
            ));
        }
        local_doc = empty_lock_document();
    }
    let Some(serde_json::Value::Object(local_skills)) = local_doc.get_mut("skills") else {
        return Err(OpenError::Skill("本机锁缺少 skills 对象".into()));
    };

    let mut repaired = Vec::new();
    let mut still_missing = Vec::new();
    let mut warnings = Vec::new();
    for name in &selected {
        match peer_skills.get(name) {
            Some(entry) if entry.is_object() => {
                local_skills.insert(name.clone(), entry.clone());
                repaired.push(name.clone());
            }
            Some(_) => {
                still_missing.push(name.clone());
                warnings.push(format!("对端「{name}」不是对象条目，已跳过"));
            }
            None => still_missing.push(name.clone()),
        }
    }
    if repaired.is_empty() {
        return Err(OpenError::Skill(format!(
            "对端锁里没有这些缺锁项（{}）。请换一台装过它们的机器上的锁文件，或改用 CLI 按名安装。",
            selected.join("、")
        )));
    }

    if let Some(parent) = local_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            OpenError::Skill(format!("无法创建锁目录：{e}"))
        })?;
    }
    let pretty = serde_json::to_string_pretty(&local_doc).map_err(|e| {
        OpenError::Skill(format!("无法序列化锁文件：{e}"))
    })?;
    std::fs::write(&local_path, pretty).map_err(|e| {
        OpenError::Skill(format!("无法写入锁文件：{e}"))
    })?;

    if !still_missing.is_empty() {
        warnings.push(format!(
            "对端没有、仍未入锁 {} 个：{}",
            still_missing.len(),
            still_missing.join("、")
        ));
    }

    let repaired_count = repaired.len();
    Ok(SkillLockRepairResult {
        agent_id: plan.agent_id,
        cli_agent: plan.cli_agent,
        source: plan.source,
        repaired,
        still_missing,
        warnings,
        message: format!(
            "已从对端合并 {repaired_count} 个锁条目到 {}",
            local_path.display()
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open::OpenPaths;
    use crate::profile::MachineProfile;
    use std::collections::VecDeque;
    use std::fs;

    #[derive(Default)]
    struct FakeCli {
        calls: Vec<Vec<String>>,
        responses: VecDeque<Result<SkillsCliOutput, String>>,
    }

    impl FakeCli {
        fn push_ok(mut self, exit: i32, stdout: &str, stderr: &str) -> Self {
            self.responses.push_back(Ok(SkillsCliOutput {
                exit_code: exit,
                stdout: stdout.into(),
                stderr: stderr.into(),
            }));
            self
        }

        fn push_err(mut self, msg: &str) -> Self {
            self.responses.push_back(Err(msg.into()));
            self
        }
    }

    impl SkillsCli for FakeCli {
        fn run(&mut self, args: &[String]) -> Result<SkillsCliOutput, String> {
            self.calls.push(args.to_vec());
            self.responses
                .pop_front()
                .unwrap_or_else(|| Ok(SkillsCliOutput {
                    exit_code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                }))
        }
    }

    #[test]
    fn parse_arrow_and_json_check_output() {
        let (names, _) = parse_check_output(
            "2 update(s) available:\n\n  ↑ apollo-mcp-server\n    source: x\n  ↑ rust-best\n",
            "",
        );
        assert_eq!(names, vec!["apollo-mcp-server", "rust-best"]);

        let (names, _) = parse_check_output(
            r#"[{"name":"a"},{"name":"b"}]"#,
            "warning: audit flagged something",
        );
        assert_eq!(names, vec!["a", "b"]);
    }

    fn empty_check_paths() -> (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(&library).unwrap();
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        (config, program, home, paths)
    }

    #[test]
    fn check_uses_global_flag_and_records_warnings() {
        let (_c, _p, home, paths) = empty_check_paths();
        let mut cli = FakeCli::default().push_ok(
            1,
            "↑ demo-skill\n",
            "Warning: skills.sh audit medium risk\n",
        );
        let result = check_skill_updates(&paths, home.path(), &mut cli).unwrap();
        assert_eq!(
            cli.calls,
            vec![vec!["check".to_string(), "-g".to_string()]]
        );
        assert_eq!(result.upgradable, vec!["demo-skill"]);
        assert!(result.warnings.iter().any(|w| w.to_ascii_lowercase().contains("audit")));
        assert_eq!(result.lock_entries_captured, 0);
    }

    #[test]
    fn missing_npx_is_friendly_error() {
        let (_c, _p, home, paths) = empty_check_paths();
        let mut cli = FakeCli::default().push_err(
            "本机未找到 npx（需要已安装 Node.js）。请安装 Node 后再检查/升级工具安装的 skill。",
        );
        let err = check_skill_updates(&paths, home.path(), &mut cli)
            .unwrap_err()
            .to_string();
        assert!(err.contains("npx"));
    }

    #[test]
    fn check_captures_library_lock_entries_from_global_lock() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        fs::create_dir_all(library.join("skills/local-only")).unwrap();
        fs::write(library.join("skills/local-only/SKILL.md"), "# local\n").unwrap();
        fs::create_dir_all(home.path().join(".agents")).unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"demo":{"commit":"c1","source":"mattpocock/skills"},"not-in-lib":{"source":"x"}}}"#,
        )
        .unwrap();
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());

        let mut cli = FakeCli::default().push_ok(0, "All skills up to date\n", "");
        let result = check_skill_updates(&paths, home.path(), &mut cli).unwrap();
        assert_eq!(result.lock_entries_captured, 1);
        let cached = load_library_lock_entry(&library, "demo").unwrap();
        assert_eq!(cached["commit"], "c1");
        assert!(load_library_lock_entry(&library, "local-only").is_none());
        assert!(load_library_lock_entry(&library, "not-in-lib").is_none());
    }

    #[test]
    fn upgrade_passes_g_y_without_bypass_audit() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let library = program.path().join("data");
        fs::create_dir_all(library.join("skills/demo")).unwrap();
        fs::write(library.join("skills/demo/SKILL.md"), "# demo\n").unwrap();
        let profile = MachineProfile {
            machine_name: "box".into(),
            library_path: library.to_string_lossy().into_owned(),
            ..Default::default()
        };
        fs::create_dir_all(config.path()).unwrap();
        crate::open::write_profile(&config.path().join("profile.toml"), &profile).unwrap();

        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let mut cli = FakeCli::default().push_ok(0, "Updated demo\n", "Warning: kept audit\n");
        let result = upgrade_skills(&paths, &mut cli, &["demo".into()]).unwrap();
        assert_eq!(
            cli.calls[0],
            vec![
                "update".to_string(),
                "demo".to_string(),
                "-g".to_string(),
                "-y".to_string()
            ]
        );
        assert!(!cli.calls[0].iter().any(|a| a.contains("bypass")));
        assert_eq!(result.upgraded, vec!["demo"]);
        assert_eq!(result.library_same_names, vec!["demo"]);
        assert!(!result.warnings.is_empty());
    }

    #[test]
    fn upgrade_rejects_name_starting_with_dash() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let mut cli = FakeCli::default();
        let err = upgrade_skills(&paths, &mut cli, &["-g".into()])
            .unwrap_err()
            .to_string();
        assert!(err.contains("invalid skill name"));
        assert!(cli.calls.is_empty());
    }

    #[test]
    fn upgrade_nonzero_exit_with_vague_message_is_error() {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let mut cli = FakeCli::default().push_ok(1, "please try again later\n", "");
        let err = upgrade_skills(&paths, &mut cli, &["demo".into()])
            .unwrap_err()
            .to_string();
        assert!(err.contains("升级失败"));
        assert!(err.contains("退出码 1"));
    }

    #[test]
    fn lock_parser_accepts_array_and_object() {
        let a = parse_lock_skill_names(r#"{"skills":["x","y"]}"#);
        assert!(a.contains("x") && a.contains("y"));
        let b = parse_lock_skill_names(r#"{"version":3,"skills":{"z":{"skillFolderHash":"abc"}}}"#);
        assert!(b.contains("z"));
    }

    #[test]
    fn first_useful_line_skips_ansi_banner() {
        let msg = "\u{1b}[38;5;250m███████╗██╗\u{1b}[0m\n\nTip: use --yes\nx  No matching skills found for: loop-me, writing-beats\n";
        let line = first_useful_line(msg).unwrap();
        assert!(line.contains("No matching skills found for: loop-me"));
        assert!(!line.contains('█'));
        assert!(!line.contains("[38;5"));
    }

    #[test]
    fn parse_no_matching_skills_reads_cli_line() {
        let msg = "\u{1b}[38;5;250mbanner\u{1b}[0m\nx  No matching skills found for: chief-of-staff, loop-me\n|  Available skills:\n";
        let names = parse_no_matching_skills(msg).unwrap();
        assert_eq!(names, vec!["chief-of-staff", "loop-me"]);
    }

    #[test]
    fn lock_has_tool_sources_requires_source_field() {
        assert!(!lock_has_tool_sources(r#"{"skills":["a"]}"#));
        assert!(!lock_has_tool_sources(
            r#"{"version":3,"skills":{"a":{"skillFolderHash":"x"}}}"#,
        ));
        assert!(lock_has_tool_sources(
            r#"{"version":3,"skills":{"a":{"source":"mattpocock/skills"}}}"#,
        ));
    }

    #[test]
    fn expand_by_lock_kin_uses_shared_marker_not_name_list() {
        let slot = tempfile::tempdir().unwrap();
        let locked = slot.path().join("locked");
        let kin = slot.path().join("kin");
        let mine = slot.path().join("mine");
        fs::create_dir_all(locked.join("agents")).unwrap();
        fs::write(locked.join("SKILL.md"), "# locked\n").unwrap();
        fs::write(locked.join("agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(kin.join("agents")).unwrap();
        fs::write(kin.join("SKILL.md"), "# kin\n").unwrap();
        fs::write(kin.join("agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(&mine).unwrap();
        fs::write(mine.join("SKILL.md"), "# mine\n").unwrap();

        let lock_names = HashSet::from(["locked".into()]);
        let lock_text = r#"{"version":3,"skills":{"locked":{"source":"owner/repo"}}}"#;
        let expanded = expand_tool_installed_by_lock_kin(slot.path(), &lock_names, lock_text);
        assert!(expanded.contains("kin"));
        assert!(!expanded.contains("mine"));
        assert!(!expanded.contains("locked"));
    }

    #[test]
    fn expand_by_lock_kin_skips_when_lock_has_no_sources() {
        let slot = tempfile::tempdir().unwrap();
        let locked = slot.path().join("locked");
        let kin = slot.path().join("kin");
        fs::create_dir_all(locked.join("agents")).unwrap();
        fs::write(locked.join("SKILL.md"), "# locked\n").unwrap();
        fs::write(locked.join("agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(kin.join("agents")).unwrap();
        fs::write(kin.join("SKILL.md"), "# kin\n").unwrap();
        fs::write(kin.join("agents/openai.yaml"), "x\n").unwrap();

        let lock_names = HashSet::from(["locked".into()]);
        let expanded = expand_tool_installed_by_lock_kin(
            slot.path(),
            &lock_names,
            r#"{"skills":["locked"]}"#,
        );
        assert!(expanded.is_empty());
    }

    #[test]
    fn plan_skill_lock_repair_lists_missing_kin() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("mine")).unwrap();
        fs::write(slot.join("mine/SKILL.md"), "# mine\n").unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"locked":{"source":"owner/repo","sourceType":"github"}}}"#,
        )
        .unwrap();

        let plan = plan_skill_lock_repair(home.path(), "general", &slot).unwrap();
        assert_eq!(plan.source, "owner/repo");
        assert_eq!(plan.cli_agent, "codex");
        assert_eq!(plan.agent_id, "general");
        assert_eq!(plan.skill_names, vec!["kin".to_string()]);
    }

    #[test]
    fn plan_skill_lock_repair_scopes_to_selected_slot() {
        let home = tempfile::tempdir().unwrap();
        let general = home.path().join(".agents/skills");
        let cursor = home.path().join(".cursor/skills");
        fs::create_dir_all(general.join("locked/agents")).unwrap();
        fs::write(general.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(general.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(general.join("kin/agents")).unwrap();
        fs::write(general.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(general.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(cursor.join("locked/agents")).unwrap();
        fs::write(cursor.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(cursor.join("locked/agents/openai.yaml"), "x\n").unwrap();
        // Cursor has no kin → no repair plan for cursor even though general does.
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"locked":{"source":"owner/repo"}}}"#,
        )
        .unwrap();

        let general_plan = plan_skill_lock_repair(home.path(), "general", &general).unwrap();
        assert_eq!(general_plan.skill_names, vec!["kin".to_string()]);
        assert!(plan_skill_lock_repair(home.path(), "cursor", &cursor).is_none());
    }

    #[test]
    fn repair_skill_lock_runs_add_and_checks_lock() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"locked":{"source":"owner/repo"}}}"#,
        )
        .unwrap();

        struct RewriteCli {
            lock_path: PathBuf,
            inner: FakeCli,
        }
        impl SkillsCli for RewriteCli {
            fn run(&mut self, args: &[String]) -> Result<SkillsCliOutput, String> {
                let out = self.inner.run(args)?;
                fs::write(
                    &self.lock_path,
                    r#"{"version":3,"skills":{"locked":{"source":"owner/repo"},"kin":{"source":"owner/repo"}}}"#,
                )
                .unwrap();
                Ok(out)
            }
        }

        let mut cli = RewriteCli {
            lock_path: lock_path.clone(),
            inner: FakeCli::default().push_ok(0, "Added kin\n", ""),
        };
        let result = repair_skill_lock(home.path(), &mut cli, "general", &slot, &[]).unwrap();
        assert_eq!(result.source, "owner/repo");
        assert_eq!(result.cli_agent, "codex");
        assert_eq!(result.repaired, vec!["kin".to_string()]);
        assert!(result.still_missing.is_empty());
        assert_eq!(
            cli.inner.calls[0],
            vec![
                "add".to_string(),
                "owner/repo".to_string(),
                "-g".to_string(),
                "-a".to_string(),
                "codex".to_string(),
                "-y".to_string(),
                "-s".to_string(),
                "kin".to_string(),
            ]
        );
    }

    #[test]
    fn repair_skill_lock_explains_no_matching_skills() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"locked":{"source":"mattpocock/skills"}}}"#,
        )
        .unwrap();

        let mut cli = FakeCli::default().push_ok(
            1,
            "\u{1b}[38;5;250m███████╗\u{1b}[0m\nx  No matching skills found for: kin\n",
            "",
        );
        let err = repair_skill_lock(home.path(), &mut cli, "general", &slot, &[])
            .unwrap_err()
            .to_string();
        assert!(err.contains("发现集里找不到"), "{err}");
        assert!(err.contains("mattpocock/skills"), "{err}");
        assert!(err.contains("kin"), "{err}");
        assert!(err.contains("对端合并锁"), "{err}");
        assert!(!err.contains("[38;5"), "{err}");
    }

    #[test]
    fn merge_skill_lock_from_peer_upserts_only_requested_names() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("other/agents")).unwrap();
        fs::write(slot.join("other/SKILL.md"), "# other\n").unwrap();
        fs::write(slot.join("other/agents/openai.yaml"), "x\n").unwrap();
        let local_lock = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &local_lock,
            r#"{"version":3,"skills":{"locked":{"source":"mattpocock/skills","keep":true},"stranger":{"source":"vercel-labs/skills"}}}"#,
        )
        .unwrap();
        let peer = tempfile::NamedTempFile::new().unwrap();
        fs::write(
            peer.path(),
            r#"{"version":3,"skills":{"kin":{"source":"mattpocock/skills","skillPath":"skills/in-progress/kin/SKILL.md"},"other":{"source":"mattpocock/skills"},"extra":{"source":"nope"}}}"#,
        )
        .unwrap();

        let result = merge_skill_lock_from_peer(
            home.path(),
            "general",
            &slot,
            peer.path(),
            &["kin".into()],
        )
        .unwrap();
        assert_eq!(result.repaired, vec!["kin".to_string()]);
        assert!(result.still_missing.is_empty());

        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&local_lock).unwrap()).unwrap();
        let skills = after.get("skills").unwrap().as_object().unwrap();
        assert!(skills.contains_key("locked"));
        assert!(skills.contains_key("stranger"));
        assert!(skills.contains_key("kin"));
        assert!(!skills.contains_key("other"));
        assert!(!skills.contains_key("extra"));
        assert_eq!(
            skills["kin"]["skillPath"],
            "skills/in-progress/kin/SKILL.md"
        );
    }

    #[test]
    fn merge_skill_lock_from_peer_errors_when_peer_lacks_names() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::write(
            home.path().join(".agents/.skill-lock.json"),
            r#"{"version":3,"skills":{"locked":{"source":"mattpocock/skills"}}}"#,
        )
        .unwrap();
        let peer = tempfile::NamedTempFile::new().unwrap();
        fs::write(peer.path(), r#"{"version":3,"skills":{"unrelated":{"source":"x"}}}"#).unwrap();

        let err = merge_skill_lock_from_peer(home.path(), "general", &slot, peer.path(), &[])
            .unwrap_err()
            .to_string();
        assert!(err.contains("对端锁里没有"), "{err}");
    }

    #[test]
    fn repair_skill_lock_can_target_one_name() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("locked/agents")).unwrap();
        fs::write(slot.join("locked/SKILL.md"), "# locked\n").unwrap();
        fs::write(slot.join("locked/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("kin/agents")).unwrap();
        fs::write(slot.join("kin/SKILL.md"), "# kin\n").unwrap();
        fs::write(slot.join("kin/agents/openai.yaml"), "x\n").unwrap();
        fs::create_dir_all(slot.join("other/agents")).unwrap();
        fs::write(slot.join("other/SKILL.md"), "# other\n").unwrap();
        fs::write(slot.join("other/agents/openai.yaml"), "x\n").unwrap();
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"locked":{"source":"owner/repo"}}}"#,
        )
        .unwrap();

        struct RewriteCli {
            lock_path: PathBuf,
            inner: FakeCli,
        }
        impl SkillsCli for RewriteCli {
            fn run(&mut self, args: &[String]) -> Result<SkillsCliOutput, String> {
                let out = self.inner.run(args)?;
                fs::write(
                    &self.lock_path,
                    r#"{"version":3,"skills":{"locked":{"source":"owner/repo"},"kin":{"source":"owner/repo"}}}"#,
                )
                .unwrap();
                Ok(out)
            }
        }

        let mut cli = RewriteCli {
            lock_path: lock_path.clone(),
            inner: FakeCli::default().push_ok(0, "Added kin\n", ""),
        };
        let result =
            repair_skill_lock(home.path(), &mut cli, "cursor", &slot, &["kin".into()]).unwrap();
        assert_eq!(result.repaired, vec!["kin".to_string()]);
        assert_eq!(result.cli_agent, "cursor");
        assert!(cli.inner.calls[0].iter().any(|a| a == "kin"));
        assert!(cli.inner.calls[0].windows(2).any(|w| w == ["-a", "cursor"]));
        assert!(!cli.inner.calls[0].iter().any(|a| a == "other"));
    }

    #[test]
    fn capture_and_apply_library_lock_entry_round_trip() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(slot.join("demo")).unwrap();
        fs::write(slot.join("demo/SKILL.md"), "# demo\n").unwrap();
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"demo":{"commit":"abc123","source":"mattpocock/skills","skillFolderHash":"hash1"}}}"#,
        )
        .unwrap();

        let library = tempfile::tempdir().unwrap();
        assert!(capture_skill_lock_to_library(&slot, library.path(), "demo").unwrap());
        let cache = library_lock_entries_path(library.path());
        assert!(cache.is_file());
        let cached = load_library_lock_entry(library.path(), "demo").unwrap();
        assert_eq!(cached["commit"], "abc123");
        assert_eq!(cached["source"], "mattpocock/skills");

        // Stale lock on another machine: old commit.
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"demo":{"commit":"old","source":"mattpocock/skills"},"keep":{"source":"other"}}}"#,
        )
        .unwrap();
        assert!(apply_library_lock_entry(&slot, library.path(), "demo").unwrap());

        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&lock_path).unwrap()).unwrap();
        let skills = after.get("skills").unwrap().as_object().unwrap();
        assert_eq!(skills["demo"]["commit"], "abc123");
        assert_eq!(skills["demo"]["skillFolderHash"], "hash1");
        assert!(skills.contains_key("keep"));
    }

    #[test]
    fn apply_library_lock_entry_noop_without_cache() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(&slot).unwrap();
        let lock_path = home.path().join(".agents/.skill-lock.json");
        fs::write(
            &lock_path,
            r#"{"version":3,"skills":{"demo":{"commit":"old","source":"x"}}}"#,
        )
        .unwrap();
        let library = tempfile::tempdir().unwrap();
        assert!(!apply_library_lock_entry(&slot, library.path(), "demo").unwrap());
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&lock_path).unwrap()).unwrap();
        assert_eq!(after["skills"]["demo"]["commit"], "old");
    }

    #[test]
    fn lock_file_for_slot_path_infers_global_agents_lock() {
        let home = tempfile::tempdir().unwrap();
        let slot = home.path().join(".agents/skills");
        fs::create_dir_all(&slot).unwrap();
        assert_eq!(
            lock_file_for_slot_path(&slot),
            home.path().join(".agents/.skill-lock.json")
        );

        let project = tempfile::tempdir().unwrap();
        assert_eq!(
            lock_file_for_slot_path(project.path()),
            project.path().join("skills-lock.json")
        );
    }
}
