//! Rule files live in `{library}/rules/`. Kind is the directory, not a field.
//! Frontmatter is title and tags only — no category, no copy counts.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::open::{prepare, OpenError, OpenPaths};
use crate::prompt::TextClipboard;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleSummary {
    pub file_name: String,
    pub title: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleDraft {
    #[serde(default)]
    pub file_name: Option<String>,
    pub title: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleDocument {
    pub file_name: String,
    pub title: String,
    pub tags: Vec<String>,
    pub body: String,
}

impl RuleDocument {
    pub fn summary(&self) -> RuleSummary {
        RuleSummary {
            file_name: self.file_name.clone(),
            title: self.title.clone(),
            tags: self.tags.clone(),
        }
    }
}

/// List rules sorted by title ascending. No copy-count ordering, no categories.
pub fn list_rules(paths: &OpenPaths) -> Result<Vec<RuleSummary>, OpenError> {
    let prepared = prepare(paths)?;
    Ok(list_rule_docs(Path::new(&prepared.library_path))?
        .into_iter()
        .map(|doc| doc.summary())
        .collect())
}

/// Search existing rule files by title, tags, or body. Empty query returns the full list.
pub fn search_rules(paths: &OpenPaths, query: &str) -> Result<Vec<RuleSummary>, OpenError> {
    let prepared = prepare(paths)?;
    let docs = list_rule_docs(Path::new(&prepared.library_path))?;
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(docs.into_iter().map(|doc| doc.summary()).collect());
    }
    Ok(docs
        .into_iter()
        .filter(|doc| rule_matches(doc, &q))
        .map(|doc| doc.summary())
        .collect())
}

pub fn save_rule(paths: &OpenPaths, draft: RuleDraft) -> Result<RuleSummary, OpenError> {
    let prepared = prepare(paths)?;
    let library = PathBuf::from(&prepared.library_path);
    let dir = library.join("rules");
    fs::create_dir_all(&dir)?;

    let file_name = resolve_file_name(&dir, &draft)?;
    let tags = clean_tags(&draft.tags);
    let body = normalize_lf(&draft.body);
    let text = render_rule(&draft.title, &tags, &body);
    if text.contains('\r') {
        return Err(OpenError::ProfileWrite(
            "refusing to write CR into a rule file".into(),
        ));
    }
    fs::write(dir.join(&file_name), &text)?;

    Ok(RuleSummary {
        file_name,
        title: draft.title,
        tags,
    })
}

pub fn read_rule(paths: &OpenPaths, file_name: String) -> Result<RuleDocument, OpenError> {
    let prepared = prepare(paths)?;
    let name = validate_file_name(&file_name)?;
    let path = PathBuf::from(&prepared.library_path)
        .join("rules")
        .join(&name);
    if !path.is_file() {
        return Err(OpenError::NotFound);
    }
    let raw = fs::read_to_string(&path)?;
    Ok(parse_rule_text(&name, &raw))
}

/// Copy only the rule body. Does not touch `prompt-counts.toml`.
pub fn copy_rule(
    paths: &OpenPaths,
    file_name: &str,
    clipboard: &mut dyn TextClipboard,
) -> Result<String, OpenError> {
    let prepared = prepare(paths)?;
    let name = validate_file_name(file_name)?;
    let library = PathBuf::from(&prepared.library_path);
    let path = library.join("rules").join(&name);
    if !path.is_file() {
        return Err(OpenError::NotFound);
    }
    let raw = fs::read_to_string(&path)?;
    let body = parse_rule_text(&name, &raw).body;

    clipboard
        .set_text(&body)
        .map_err(OpenError::Clipboard)?;

    Ok(body)
}

/// Move a prompt into `{library}/rules/`. Body stays; category is dropped.
/// Removes the prompt's key from `prompt-counts.toml`. Never writes to slots.
pub fn move_prompt_to_rule(
    paths: &OpenPaths,
    file_name: String,
) -> Result<RuleSummary, OpenError> {
    let prepared = prepare(paths)?;
    let library = PathBuf::from(&prepared.library_path);
    let name = validate_file_name(&file_name)?;
    let prompt_path = library.join("prompts").join(&name);
    if !prompt_path.is_file() {
        return Err(OpenError::NotFound);
    }

    let raw = fs::read_to_string(&prompt_path)?;
    let prompt = crate::prompt::parse_prompt_text(&name, &raw);

    let rules_dir = library.join("rules");
    fs::create_dir_all(&rules_dir)?;
    let dest_name = if !rules_dir.join(&name).exists() {
        name.clone()
    } else {
        let stem = Path::new(&name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("untitled");
        allocate_name(&rules_dir, stem)
    };

    let tags = clean_tags(&prompt.tags);
    let body = normalize_lf(&prompt.body);
    let text = render_rule(&prompt.title, &tags, &body);
    if text.contains('\r') {
        return Err(OpenError::ProfileWrite(
            "refusing to write CR into a rule file".into(),
        ));
    }
    fs::write(rules_dir.join(&dest_name), &text)?;
    fs::remove_file(&prompt_path)?;
    crate::counts::remove_count(&library, &name)?;

    Ok(RuleSummary {
        file_name: dest_name,
        title: prompt.title,
        tags,
    })
}

pub fn parse_rule_text(file_name: &str, raw: &str) -> RuleDocument {
    let normalized = normalize_lf(raw);
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);
    if let Some((front, body)) = split_frontmatter(&normalized) {
        let (title, tags) = parse_fields(front);
        RuleDocument {
            file_name: file_name.to_string(),
            title: title.unwrap_or_else(|| stem.to_string()),
            tags,
            body: body.to_string(),
        }
    } else {
        RuleDocument {
            file_name: file_name.to_string(),
            title: stem.to_string(),
            tags: Vec::new(),
            body: normalized,
        }
    }
}

fn list_rule_docs(library: &Path) -> Result<Vec<RuleDocument>, OpenError> {
    let rules_dir = library.join("rules");
    if !rules_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    for entry in fs::read_dir(&rules_dir)? {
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
        entries.push(parse_rule_text(name, &raw));
    }

    entries.sort_by(|a, b| a.title.cmp(&b.title));
    Ok(entries)
}

fn rule_matches(doc: &RuleDocument, query_lower: &str) -> bool {
    if doc.title.to_lowercase().contains(query_lower) {
        return true;
    }
    if doc.body.to_lowercase().contains(query_lower) {
        return true;
    }
    doc.tags
        .iter()
        .any(|tag| tag.to_lowercase().contains(query_lower))
}

fn resolve_file_name(dir: &Path, draft: &RuleDraft) -> Result<String, OpenError> {
    if let Some(name) = draft
        .file_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
    {
        return validate_file_name(name);
    }
    Ok(allocate_name(dir, &stem_from_title(&draft.title)))
}

fn validate_file_name(name: &str) -> Result<String, OpenError> {
    let path = Path::new(name);
    let mut components = path.components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(part)), None) => {
            let part = part.to_string_lossy();
            if part.to_ascii_lowercase().ends_with(".md") {
                Ok(part.into_owned())
            } else {
                Err(OpenError::InvalidFileName)
            }
        }
        _ => Err(OpenError::InvalidFileName),
    }
}

fn stem_from_title(title: &str) -> String {
    const FORBIDDEN: [char; 9] = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
    let cleaned: String = title
        .chars()
        .filter(|c| !c.is_control() && !FORBIDDEN.contains(c))
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == ' ' || c == '.' || c == '\t');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

fn allocate_name(dir: &Path, stem: &str) -> String {
    let first = format!("{stem}.md");
    if !dir.join(&first).exists() {
        return first;
    }
    let mut n = 2u32;
    loop {
        let candidate = format!("{stem}-{n}.md");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
        n += 1;
    }
}

fn clean_tags(tags: &[String]) -> Vec<String> {
    tags.iter()
        .map(|tag| tag.trim().to_string())
        .filter(|tag| !tag.is_empty())
        .collect()
}

fn normalize_lf(value: &str) -> String {
    value.replace("\r\n", "\n").replace('\r', "\n")
}

fn render_rule(title: &str, tags: &[String], body: &str) -> String {
    let mut out = String::from("---\n");
    out.push_str("title: ");
    out.push_str(&yaml_quote(title));
    out.push('\n');
    if tags.is_empty() {
        out.push_str("tags: []\n");
    } else {
        out.push_str("tags:\n");
        for tag in tags {
            out.push_str("  - ");
            out.push_str(&yaml_quote(tag));
            out.push('\n');
        }
    }
    out.push_str("---\n");
    out.push_str(body);
    out
}

fn yaml_quote(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn split_frontmatter(text: &str) -> Option<(&str, &str)> {
    let rest = text.strip_prefix("---\n")?;
    rest.split_once("\n---\n")
}

fn parse_fields(front: &str) -> (Option<String>, Vec<String>) {
    let mut title = None;
    let mut tags = Vec::new();
    let mut in_tags = false;
    for line in front.lines() {
        if in_tags {
            if let Some(item) = line.strip_prefix("  - ").or_else(|| line.strip_prefix("- ")) {
                tags.push(unquote(item.trim()));
                continue;
            }
        }
        in_tags = false;
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key {
            "title" => title = Some(unquote(value)),
            "tags" => {
                if value == "[]" || value.is_empty() {
                    in_tags = value.is_empty();
                }
            }
            // category (and anything else) is ignored — kind is the directory.
            _ => {}
        }
    }
    (title, tags)
}

fn unquote(value: &str) -> String {
    let value = value.trim();
    if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') {
        let inner = &value[1..value.len() - 1];
        let mut out = String::new();
        let mut chars = inner.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some(other) => out.push(other),
                    None => out.push('\\'),
                }
            } else {
                out.push(c);
            }
        }
        out
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open::open_app;
    use crate::prompt::{copy_prompt, save_prompt, PromptDraft};

    fn paths() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        (config, program, paths)
    }

    struct OkClipboard {
        last: Option<String>,
    }

    impl TextClipboard for OkClipboard {
        fn set_text(&mut self, text: &str) -> Result<(), String> {
            self.last = Some(text.to_string());
            Ok(())
        }
    }

    #[test]
    fn save_lists_title_tags_writes_lf_no_category() {
        let (_config, _program, paths) = paths();
        let saved = save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "风格".into(),
                tags: vec![" 简洁 ".into(), String::new(), "中文".into()],
                body: "第一行\r\n第二行\r第三行".into(),
            },
        )
        .unwrap();

        assert_eq!(saved.file_name, "风格.md");
        assert_eq!(saved.tags, vec!["简洁", "中文"]);

        let opened = open_app(&paths).unwrap();
        let file = PathBuf::from(&opened.library_path)
            .join("rules")
            .join("风格.md");
        let bytes = fs::read(&file).unwrap();
        assert!(!bytes.contains(&b'\r'));
        let text = String::from_utf8(bytes).unwrap();
        assert!(text.contains("第一行\n第二行\n第三行"));
        assert!(!text.contains("category:"));
        assert!(text.contains("title:"));
        assert!(text.contains("tags:"));

        // Rules never appear in the prompt list.
        assert!(opened.prompts.is_empty());

        let listed = list_rules(&paths).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].title, "风格");
        assert_eq!(listed[0].tags, vec!["简洁", "中文"]);

        let doc = read_rule(&paths, saved.file_name).unwrap();
        assert_eq!(doc.body, "第一行\n第二行\n第三行");
    }

    #[test]
    fn list_sorts_by_title_not_counts() {
        let (_config, _program, paths) = paths();
        save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "Beta".into(),
                tags: vec![],
                body: "b".into(),
            },
        )
        .unwrap();
        save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "Alpha".into(),
                tags: vec![],
                body: "a".into(),
            },
        )
        .unwrap();

        let listed = list_rules(&paths).unwrap();
        assert_eq!(
            listed
                .iter()
                .map(|r| r.title.as_str())
                .collect::<Vec<_>>(),
            vec!["Alpha", "Beta"]
        );
    }

    #[test]
    fn copy_puts_body_only_and_leaves_counts_unchanged() {
        let (_config, _program, paths) = paths();
        // Seed a prompt count file so we can assert it stays put.
        let prompt = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "提示".into(),
                category: "通用".into(),
                tags: vec![],
                body: "提示正文".into(),
            },
        )
        .unwrap();
        let mut clip = OkClipboard { last: None };
        copy_prompt(&paths, &prompt.file_name, &mut clip).unwrap();

        let saved = save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "规则".into(),
                tags: vec!["t".into()],
                body: "规则正文".into(),
            },
        )
        .unwrap();

        let opened = open_app(&paths).unwrap();
        let counts_path = PathBuf::from(&opened.library_path).join("prompt-counts.toml");
        let before = fs::read_to_string(&counts_path).unwrap();

        clip.last = None;
        let body = copy_rule(&paths, &saved.file_name, &mut clip).unwrap();
        assert_eq!(body, "规则正文");
        assert_eq!(clip.last.as_deref(), Some("规则正文"));
        assert_eq!(fs::read_to_string(&counts_path).unwrap(), before);
    }

    #[test]
    fn search_matches_body_title_and_tags() {
        let (_config, _program, paths) = paths();
        save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "命名".into(),
                tags: vec!["约定".into()],
                body: "使用 camelCase".into(),
            },
        )
        .unwrap();
        save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "其他".into(),
                tags: vec![],
                body: "无关".into(),
            },
        )
        .unwrap();

        let by_body = search_rules(&paths, "camelCase").unwrap();
        assert_eq!(by_body.len(), 1);
        assert_eq!(by_body[0].title, "命名");

        let by_tag = search_rules(&paths, "约定").unwrap();
        assert_eq!(by_tag.len(), 1);

        let by_title = search_rules(&paths, "命名").unwrap();
        assert_eq!(by_title.len(), 1);

        let all = search_rules(&paths, "  ").unwrap();
        assert_eq!(all.len(), 2);
    }

    #[test]
    fn move_prompt_to_rule_keeps_body_drops_from_prompts_and_counts() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "收纳".into(),
                category: "项目".into(),
                tags: vec!["旧".into()],
                body: "保持这段正文".into(),
            },
        )
        .unwrap();
        let mut clip = OkClipboard { last: None };
        copy_prompt(&paths, &saved.file_name, &mut clip).unwrap();
        copy_prompt(&paths, &saved.file_name, &mut clip).unwrap();

        let opened = open_app(&paths).unwrap();
        assert_eq!(opened.prompts.len(), 1);
        let counts_path = PathBuf::from(&opened.library_path).join("prompt-counts.toml");
        let counts_before: crate::counts::PromptCounts =
            toml::from_str(&fs::read_to_string(&counts_path).unwrap()).unwrap();
        assert_eq!(counts_before.get("收纳.md").copied(), Some(2));

        let moved = move_prompt_to_rule(&paths, saved.file_name.clone()).unwrap();
        assert_eq!(moved.file_name, "收纳.md");
        assert_eq!(moved.title, "收纳");
        assert_eq!(moved.tags, vec!["旧"]);

        let after = open_app(&paths).unwrap();
        assert!(after.prompts.is_empty());

        let counts_text = fs::read_to_string(&counts_path).unwrap_or_default();
        if !counts_text.trim().is_empty() {
            let counts: crate::counts::PromptCounts = toml::from_str(&counts_text).unwrap();
            assert!(!counts.contains_key("收纳.md"));
        }

        let doc = read_rule(&paths, moved.file_name).unwrap();
        assert_eq!(doc.body, "保持这段正文");
        let rule_text = fs::read_to_string(
            PathBuf::from(&after.library_path)
                .join("rules")
                .join("收纳.md"),
        )
        .unwrap();
        assert!(!rule_text.contains("category:"));
        assert!(!PathBuf::from(&after.library_path)
            .join("prompts")
            .join("收纳.md")
            .exists());
    }

    #[test]
    fn rule_ops_only_write_under_library_rules_never_slots() {
        let (_config, _program, paths) = paths();
        let slot = tempfile::tempdir().unwrap();
        let slot_before = snapshot_tree(slot.path());

        let saved = save_rule(
            &paths,
            RuleDraft {
                file_name: None,
                title: "本地".into(),
                tags: vec![],
                body: "正文".into(),
            },
        )
        .unwrap();
        let mut clip = OkClipboard { last: None };
        copy_rule(&paths, &saved.file_name, &mut clip).unwrap();

        let opened = open_app(&paths).unwrap();
        let library = PathBuf::from(&opened.library_path);
        assert!(library.join("rules").join("本地.md").is_file());
        // No install-into-slot API exists; rule ops must not touch a foreign slot tree.
        assert_eq!(snapshot_tree(slot.path()), slot_before);
    }

    fn snapshot_tree(root: &Path) -> Vec<(String, Vec<u8>)> {
        let mut out = Vec::new();
        if !root.exists() {
            return out;
        }
        fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, Vec<u8>)>) {
            for entry in fs::read_dir(dir).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                if path.is_dir() {
                    walk(&path, base, out);
                } else {
                    out.push((rel, fs::read(&path).unwrap()));
                }
            }
        }
        walk(root, root, &mut out);
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }
}
