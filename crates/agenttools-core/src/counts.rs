//! Copy counts live in `{library}/prompt-counts.toml`, keyed by prompt file name.
//! Missing key means 0. This file is not a prompt and is never listed.
//! When both sides change the file, merge by addition against the last aligned baseline
//! (ADR-0005): new = local + remote − base.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use crate::open::OpenError;

pub(crate) type PromptCounts = BTreeMap<String, u64>;

pub(crate) fn load_counts(library: &Path) -> Result<PromptCounts, OpenError> {
    let path = library.join("prompt-counts.toml");
    if !path.is_file() {
        return Ok(PromptCounts::new());
    }
    let text = fs::read_to_string(&path)?;
    parse_counts_toml(&text)
}

pub(crate) fn parse_counts_toml(text: &str) -> Result<PromptCounts, OpenError> {
    if text.trim().is_empty() {
        return Ok(PromptCounts::new());
    }
    toml::from_str(text).map_err(|e| OpenError::Counts(e.to_string()))
}

pub(crate) fn save_counts(library: &Path, counts: &PromptCounts) -> Result<(), OpenError> {
    let path = library.join("prompt-counts.toml");
    let text = toml::to_string_pretty(counts).map_err(|e| OpenError::Counts(e.to_string()))?;
    fs::write(path, text)?;
    Ok(())
}

/// Additive three-way merge. Missing keys count as 0.
pub(crate) fn merge_counts_by_addition(
    local: &PromptCounts,
    remote: &PromptCounts,
    base: &PromptCounts,
) -> PromptCounts {
    let mut keys = BTreeSet::new();
    keys.extend(local.keys().cloned());
    keys.extend(remote.keys().cloned());
    keys.extend(base.keys().cloned());
    let mut out = PromptCounts::new();
    for key in keys {
        let l = local.get(&key).copied().unwrap_or(0);
        let r = remote.get(&key).copied().unwrap_or(0);
        let b = base.get(&key).copied().unwrap_or(0);
        let merged = l.saturating_add(r).saturating_sub(b);
        if merged > 0 {
            out.insert(key, merged);
        }
    }
    out
}

/// Drop count keys whose prompt Markdown is no longer in `{library}/prompts/`.
pub(crate) fn retain_existing_prompt_keys(
    counts: &PromptCounts,
    library: &Path,
) -> Result<PromptCounts, OpenError> {
    let existing = existing_prompt_file_names(library)?;
    let mut out = PromptCounts::new();
    for (key, value) in counts {
        if existing.contains(key) {
            out.insert(key.clone(), *value);
        }
    }
    Ok(out)
}

fn existing_prompt_file_names(library: &Path) -> Result<BTreeSet<String>, OpenError> {
    let mut names = BTreeSet::new();
    let prompts_dir = library.join("prompts");
    if !prompts_dir.is_dir() {
        return Ok(names);
    }
    for entry in fs::read_dir(&prompts_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.to_ascii_lowercase().ends_with(".md") {
            names.insert(name.to_string());
        }
    }
    Ok(names)
}

pub(crate) fn count_for(counts: &PromptCounts, file_name: &str) -> u64 {
    counts.get(file_name).copied().unwrap_or(0)
}

pub(crate) fn increment_count(library: &Path, file_name: &str) -> Result<u64, OpenError> {
    let mut counts = load_counts(library)?;
    let entry = counts.entry(file_name.to_string()).or_insert(0);
    *entry = entry.saturating_add(1);
    let next = *entry;
    save_counts(library, &counts)?;
    Ok(next)
}

/// Drop a prompt's count key when the prompt is deleted or moved to rules.
pub(crate) fn remove_count(library: &Path, file_name: &str) -> Result<(), OpenError> {
    let mut counts = load_counts(library)?;
    if counts.remove(file_name).is_none() {
        return Ok(());
    }
    save_counts(library, &counts)
}
