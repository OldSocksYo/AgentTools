//! Prompt files live in `{library}/prompts/`. Kind is the directory, not a field.
//! A new file name comes from the title; a later title edit keeps that name.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::open::{prepare, OpenError, OpenPaths, PromptSummary};
use crate::search_index;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptDraft {
    #[serde(default)]
    pub file_name: Option<String>,
    pub title: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptDocument {
    pub file_name: String,
    pub title: String,
    pub category: String,
    pub tags: Vec<String>,
    pub body: String,
}

impl PromptDocument {
    pub fn summary(&self) -> PromptSummary {
        PromptSummary {
            file_name: self.file_name.clone(),
            title: self.title.clone(),
            category: self.category.clone(),
            tags: self.tags.clone(),
            copy_count: 0,
        }
    }
}

/// Filtered prompt list plus the category chips (always from the full library).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptList {
    pub categories: Vec<String>,
    pub prompts: Vec<PromptSummary>,
}

/// List prompts with optional category filter and full-text search.
/// `category` empty or「全部」means no category filter. Empty `query` means no search.
/// Categories always come from every prompt in the library (tags never appear there).
pub fn list_prompts(
    paths: &OpenPaths,
    category: &str,
    query: &str,
) -> Result<PromptList, OpenError> {
    let prepared = prepare(paths)?;
    let library = PathBuf::from(&prepared.library_path);
    let docs = load_prompt_documents(&library)?;
    search_index::ensure_prompt_index(&paths.config_dir, &docs)?;

    let categories = collect_categories(&docs);
    let counts = crate::counts::load_counts(&library)?;
    let mut prompts: Vec<PromptSummary> = docs
        .iter()
        .map(|doc| {
            let mut summary = doc.summary();
            summary.copy_count = crate::counts::count_for(&counts, &doc.file_name);
            summary
        })
        .collect();

    let category_filter = category.trim();
    if !category_filter.is_empty() && category_filter != "全部" {
        prompts.retain(|p| p.category == category_filter);
    }

    let q = query.trim();
    if !q.is_empty() {
        let matched = search_index::search_file_names(&paths.config_dir, q)?;
        prompts.retain(|p| matched.contains(&p.file_name));
    }

    prompts.sort_by(|a, b| {
        b.copy_count
            .cmp(&a.copy_count)
            .then_with(|| a.title.cmp(&b.title))
    });

    Ok(PromptList {
        categories,
        prompts,
    })
}

fn collect_categories(docs: &[PromptDocument]) -> Vec<String> {
    let mut used = BTreeSet::new();
    for doc in docs {
        let cat = doc.category.trim();
        if !cat.is_empty() {
            used.insert(cat.to_string());
        }
    }
    let mut categories = Vec::with_capacity(used.len() + 1);
    categories.push("全部".to_string());
    categories.extend(used);
    categories
}

fn load_prompt_documents(library: &Path) -> Result<Vec<PromptDocument>, OpenError> {
    let prompts_dir = library.join("prompts");
    if !prompts_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut docs = Vec::new();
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
        docs.push(parse_prompt_text(name, &raw));
    }
    Ok(docs)
}

/// Test seam: production uses a real clipboard; tests use a fake that can fail.
pub trait TextClipboard {
    fn set_text(&mut self, text: &str) -> Result<(), String>;
}

/// Copy only the prompt body. On clipboard success, increment that file's count.
/// Never changes the prompt file bytes. Failed clipboard leaves counts unchanged.
pub fn copy_prompt(
    paths: &OpenPaths,
    file_name: &str,
    clipboard: &mut dyn TextClipboard,
) -> Result<String, OpenError> {
    let prepared = prepare(paths)?;
    let name = validate_file_name(file_name)?;
    let library = PathBuf::from(&prepared.library_path);
    let path = library.join("prompts").join(&name);
    if !path.is_file() {
        return Err(OpenError::NotFound);
    }
    let raw = fs::read_to_string(&path)?;
    let body = parse_prompt_text(&name, &raw).body;

    clipboard
        .set_text(&body)
        .map_err(OpenError::Clipboard)?;

    // Clipboard succeeded — only then bump the count. Do not touch the prompt file.
    crate::counts::increment_count(&library, &name)?;

    Ok(body)
}

pub fn save_prompt(paths: &OpenPaths, draft: PromptDraft) -> Result<PromptSummary, OpenError> {
    let prepared = prepare(paths)?;
    let library = PathBuf::from(&prepared.library_path);
    let dir = library.join("prompts");
    fs::create_dir_all(&dir)?;

    let file_name = resolve_file_name(&dir, &draft)?;
    let category = default_category(&draft.category);
    let tags = clean_tags(&draft.tags);
    let body = normalize_lf(&draft.body);
    let text = render_prompt(&draft.title, &category, &tags, &body);
    if text.contains('\r') {
        return Err(OpenError::ProfileWrite(
            "refusing to write CR into a prompt file".into(),
        ));
    }
    fs::write(dir.join(&file_name), &text)?;
    // Prompt text changed — drop the search index so the next list rebuilds it.
    search_index::invalidate(&paths.config_dir);

    let counts = crate::counts::load_counts(&library)?;
    Ok(PromptSummary {
        copy_count: crate::counts::count_for(&counts, &file_name),
        file_name,
        title: draft.title,
        category,
        tags,
    })
}

pub fn read_prompt(paths: &OpenPaths, file_name: String) -> Result<PromptDocument, OpenError> {
    let prepared = prepare(paths)?;
    let name = validate_file_name(&file_name)?;
    let path = PathBuf::from(&prepared.library_path)
        .join("prompts")
        .join(&name);
    if !path.is_file() {
        return Err(OpenError::NotFound);
    }
    let raw = fs::read_to_string(&path)?;
    Ok(parse_prompt_text(&name, &raw))
}

pub fn parse_prompt_text(file_name: &str, raw: &str) -> PromptDocument {
    let normalized = normalize_lf(raw);
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);
    if let Some((front, body)) = split_frontmatter(&normalized) {
        let (title, category, tags) = parse_fields(front);
        PromptDocument {
            file_name: file_name.to_string(),
            title: title.unwrap_or_else(|| stem.to_string()),
            category: category.unwrap_or_default(),
            tags,
            body: body.to_string(),
        }
    } else {
        PromptDocument {
            file_name: file_name.to_string(),
            title: stem.to_string(),
            category: String::new(),
            tags: Vec::new(),
            body: normalized,
        }
    }
}

fn resolve_file_name(dir: &Path, draft: &PromptDraft) -> Result<String, OpenError> {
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

fn default_category(category: &str) -> String {
    let trimmed = category.trim();
    if trimmed.is_empty() {
        "通用".to_string()
    } else {
        trimmed.to_string()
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

fn render_prompt(title: &str, category: &str, tags: &[String], body: &str) -> String {
    let mut out = String::from("---\n");
    out.push_str("title: ");
    out.push_str(&yaml_quote(title));
    out.push('\n');
    out.push_str("category: ");
    out.push_str(&yaml_quote(category));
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

fn parse_fields(front: &str) -> (Option<String>, Option<String>, Vec<String>) {
    let mut title = None;
    let mut category = None;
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
            "category" => category = Some(unquote(value)),
            "tags" => {
                if value == "[]" || value.is_empty() {
                    in_tags = value.is_empty();
                }
            }
            _ => {}
        }
    }
    (title, category, tags)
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
    use std::fs;

    fn paths() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        (config, program, paths)
    }

    #[test]
    fn save_defaults_category_writes_lf_and_lists_metadata() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "问候".into(),
                category: String::new(),
                tags: vec![" 甲 ".into(), String::new(), "乙".into()],
                body: "第一行\r\n第二行\r第三行".into(),
            },
        )
        .unwrap();

        assert_eq!(saved.file_name, "问候.md");
        assert_eq!(saved.category, "通用");
        assert_eq!(saved.tags, vec!["甲", "乙"]);

        let opened = open_app(&paths).unwrap();
        let file = PathBuf::from(&opened.library_path)
            .join("prompts")
            .join("问候.md");
        let bytes = fs::read(&file).unwrap();
        assert!(!bytes.contains(&b'\r'));
        let text = String::from_utf8(bytes).unwrap();
        assert!(text.contains("第一行\n第二行\n第三行"));

        assert_eq!(opened.prompts.len(), 1);
        assert_eq!(opened.prompts[0].title, "问候");
        assert_eq!(opened.prompts[0].category, "通用");
        assert_eq!(opened.prompts[0].tags, vec!["甲", "乙"]);
        assert!(!PathBuf::from(&opened.library_path)
            .join("prompt-counts.toml")
            .exists());

        let doc = read_prompt(&paths, saved.file_name).unwrap();
        assert_eq!(doc.body, "第一行\n第二行\n第三行");
        assert_eq!(doc.category, "通用");
    }

    #[test]
    fn file_name_strips_forbidden_characters_spaces_and_dots() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: " ..a/b:c*d?e\"f<g>h|i.. ".into(),
                category: "项目".into(),
                tags: vec![],
                body: "正文".into(),
            },
        )
        .unwrap();
        assert_eq!(saved.file_name, "abcdefghi.md");
        assert_eq!(saved.category, "项目");
    }

    #[test]
    fn duplicate_title_gets_numeric_suffix_and_retitle_keeps_the_file() {
        let (_config, _program, paths) = paths();
        let draft = PromptDraft {
            file_name: None,
            title: "同名".into(),
            category: "通用".into(),
            tags: vec![],
            body: "一".into(),
        };
        let first = save_prompt(&paths, draft.clone()).unwrap();
        let second = save_prompt(&paths, draft).unwrap();
        assert_eq!(first.file_name, "同名.md");
        assert_eq!(second.file_name, "同名-2.md");

        let renamed = save_prompt(
            &paths,
            PromptDraft {
                file_name: Some(first.file_name.clone()),
                title: "改后的标题".into(),
                category: "通用".into(),
                tags: vec!["新".into()],
                body: "二".into(),
            },
        )
        .unwrap();
        assert_eq!(renamed.file_name, "同名.md");

        let opened = open_app(&paths).unwrap();
        let prompts = PathBuf::from(&opened.library_path).join("prompts");
        assert!(prompts.join("同名.md").is_file());
        assert!(prompts.join("同名-2.md").is_file());
        assert!(!prompts.join("改后的标题.md").exists());

        let doc = read_prompt(&paths, "同名.md".into()).unwrap();
        assert_eq!(doc.title, "改后的标题");
        assert_eq!(doc.body, "二");
        assert_eq!(doc.tags, vec!["新"]);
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

    struct FailClipboard;

    impl TextClipboard for FailClipboard {
        fn set_text(&mut self, _text: &str) -> Result<(), String> {
            Err("clipboard busy".into())
        }
    }

    #[test]
    fn copy_success_puts_body_only_and_increments_count() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "问候".into(),
                category: "通用".into(),
                tags: vec!["寒暄".into()],
                body: "你好，世界".into(),
            },
        )
        .unwrap();

        let opened = open_app(&paths).unwrap();
        let prompt_path = PathBuf::from(&opened.library_path)
            .join("prompts")
            .join(&saved.file_name);
        let before = fs::read(&prompt_path).unwrap();
        assert!(!PathBuf::from(&opened.library_path)
            .join("prompt-counts.toml")
            .exists());

        let mut clip = OkClipboard { last: None };
        let body = copy_prompt(&paths, &saved.file_name, &mut clip).unwrap();
        assert_eq!(body, "你好，世界");
        assert_eq!(clip.last.as_deref(), Some("你好，世界"));
        assert_eq!(fs::read(&prompt_path).unwrap(), before);

        let counts_path = PathBuf::from(&opened.library_path).join("prompt-counts.toml");
        let counts: crate::counts::PromptCounts =
            toml::from_str(&fs::read_to_string(&counts_path).unwrap()).unwrap();
        assert_eq!(counts.get("问候.md").copied(), Some(1));

        let body2 = copy_prompt(&paths, &saved.file_name, &mut clip).unwrap();
        assert_eq!(body2, "你好，世界");
        assert_eq!(fs::read(&prompt_path).unwrap(), before);
        let counts: crate::counts::PromptCounts =
            toml::from_str(&fs::read_to_string(&counts_path).unwrap()).unwrap();
        assert_eq!(counts.get("问候.md").copied(), Some(2));

        let again = open_app(&paths).unwrap();
        assert_eq!(again.prompts[0].copy_count, 2);
        assert_eq!(again.prompts[0].file_name, "问候.md");
    }

    #[test]
    fn copy_clipboard_failure_leaves_counts_and_prompt_unchanged() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "问候".into(),
                category: "通用".into(),
                tags: vec![],
                body: "正文".into(),
            },
        )
        .unwrap();
        let opened = open_app(&paths).unwrap();
        let prompt_path = PathBuf::from(&opened.library_path)
            .join("prompts")
            .join(&saved.file_name);
        let before = fs::read(&prompt_path).unwrap();
        let counts_path = PathBuf::from(&opened.library_path).join("prompt-counts.toml");

        let err = copy_prompt(&paths, &saved.file_name, &mut FailClipboard).unwrap_err();
        assert!(matches!(err, OpenError::Clipboard(_)));
        assert_eq!(fs::read(&prompt_path).unwrap(), before);
        assert!(!counts_path.exists());
    }

    #[test]
    fn list_sorts_by_copy_count_then_title_and_excludes_counts_file() {
        let (_config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "Beta".into(),
                category: "通用".into(),
                tags: vec![],
                body: "b".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "Alpha".into(),
                category: "通用".into(),
                tags: vec![],
                body: "a".into(),
            },
        )
        .unwrap();

        let opened = open_app(&paths).unwrap();
        assert_eq!(
            opened
                .prompts
                .iter()
                .map(|p| p.title.as_str())
                .collect::<Vec<_>>(),
            vec!["Alpha", "Beta"]
        );

        // Counts file at library root must never appear as a prompt.
        fs::write(
            PathBuf::from(&opened.library_path).join("prompt-counts.toml"),
            "\"Beta.md\" = 3\n",
        )
        .unwrap();
        // Also drop a decoy under prompts/ that is not .md — still ignored.
        fs::write(
            PathBuf::from(&opened.library_path)
                .join("prompts")
                .join("prompt-counts.toml"),
            "nope = 1\n",
        )
        .unwrap();

        let ranked = open_app(&paths).unwrap();
        assert_eq!(ranked.prompts.len(), 2);
        assert_eq!(ranked.prompts[0].title, "Beta");
        assert_eq!(ranked.prompts[0].copy_count, 3);
        assert_eq!(ranked.prompts[1].title, "Alpha");
        assert_eq!(ranked.prompts[1].copy_count, 0);
        assert!(ranked
            .prompts
            .iter()
            .all(|p| p.file_name.ends_with(".md")));

        // Same count → title ascending.
        fs::write(
            PathBuf::from(&opened.library_path).join("prompt-counts.toml"),
            "\"Alpha.md\" = 2\n\"Beta.md\" = 2\n",
        )
        .unwrap();
        let tied = open_app(&paths).unwrap();
        assert_eq!(tied.prompts[0].title, "Alpha");
        assert_eq!(tied.prompts[1].title, "Beta");
        assert_eq!(tied.prompts[0].copy_count, 2);
        assert_eq!(tied.prompts[1].copy_count, 2);
    }

    #[test]
    fn list_categories_are_all_plus_used_and_exclude_empty() {
        let (config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "甲".into(),
                category: "工作".into(),
                tags: vec![],
                body: "a".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "乙".into(),
                category: "生活".into(),
                tags: vec![],
                body: "b".into(),
            },
        )
        .unwrap();

        let listed = list_prompts(&paths, "", "").unwrap();
        assert_eq!(listed.categories, vec!["全部", "工作", "生活"]);
        assert!(!listed.categories.iter().any(|c| c.is_empty()));
        assert!(search_index::index_path(config.path()).is_file());
    }

    #[test]
    fn filter_by_category_keeps_copy_count_order() {
        let (_config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "低".into(),
                category: "工作".into(),
                tags: vec![],
                body: "low".into(),
            },
        )
        .unwrap();
        let high = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "高".into(),
                category: "工作".into(),
                tags: vec![],
                body: "high".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "其它".into(),
                category: "生活".into(),
                tags: vec![],
                body: "other".into(),
            },
        )
        .unwrap();

        let opened = open_app(&paths).unwrap();
        fs::write(
            PathBuf::from(&opened.library_path).join("prompt-counts.toml"),
            format!("\"{}\" = 5\n", high.file_name),
        )
        .unwrap();

        let listed = list_prompts(&paths, "工作", "").unwrap();
        assert_eq!(listed.categories, vec!["全部", "工作", "生活"]);
        assert_eq!(
            listed
                .prompts
                .iter()
                .map(|p| p.title.as_str())
                .collect::<Vec<_>>(),
            vec!["高", "低"]
        );
        assert_eq!(listed.prompts[0].copy_count, 5);
        assert_eq!(listed.prompts[1].copy_count, 0);
    }

    #[test]
    fn search_matches_title_category_tags_and_body() {
        let (_config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "标题命中词".into(),
                category: "通用".into(),
                tags: vec![],
                body: "x".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "分类条".into(),
                category: "分类命中词".into(),
                tags: vec![],
                body: "y".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "标签条".into(),
                category: "通用".into(),
                tags: vec!["标签命中词".into()],
                body: "z".into(),
            },
        )
        .unwrap();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "正文条".into(),
                category: "通用".into(),
                tags: vec![],
                body: "正文命中词在这里".into(),
            },
        )
        .unwrap();

        let by_title = list_prompts(&paths, "全部", "标题命中词").unwrap();
        assert_eq!(by_title.prompts.len(), 1);
        assert_eq!(by_title.prompts[0].title, "标题命中词");

        let by_category = list_prompts(&paths, "", "分类命中词").unwrap();
        assert_eq!(by_category.prompts.len(), 1);
        assert_eq!(by_category.prompts[0].title, "分类条");

        let by_tag = list_prompts(&paths, "全部", "标签命中词").unwrap();
        assert_eq!(by_tag.prompts.len(), 1);
        assert_eq!(by_tag.prompts[0].title, "标签条");

        let by_body = list_prompts(&paths, "", "正文命中词").unwrap();
        assert_eq!(by_body.prompts.len(), 1);
        assert_eq!(by_body.prompts[0].title, "正文条");
    }

    #[test]
    fn renaming_category_updates_chips_and_drops_unused() {
        let (_config, _program, paths) = paths();
        let saved = save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "一条".into(),
                category: "旧分类".into(),
                tags: vec![],
                body: "body".into(),
            },
        )
        .unwrap();
        let before = list_prompts(&paths, "全部", "").unwrap();
        assert_eq!(before.categories, vec!["全部", "旧分类"]);

        save_prompt(
            &paths,
            PromptDraft {
                file_name: Some(saved.file_name),
                title: "一条".into(),
                category: "新分类".into(),
                tags: vec![],
                body: "body".into(),
            },
        )
        .unwrap();
        let after = list_prompts(&paths, "", "").unwrap();
        assert_eq!(after.categories, vec!["全部", "新分类"]);
        assert!(!after.categories.iter().any(|c| c == "旧分类"));
    }

    #[test]
    fn tags_never_appear_in_categories() {
        let (_config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "带标签".into(),
                category: "项目".into(),
                tags: vec!["紧急".into(), "草稿".into()],
                body: "body".into(),
            },
        )
        .unwrap();
        let listed = list_prompts(&paths, "全部", "").unwrap();
        assert_eq!(listed.categories, vec!["全部", "项目"]);
        assert!(!listed.categories.iter().any(|c| c == "紧急" || c == "草稿"));
    }

    #[test]
    fn deleting_index_file_still_allows_search() {
        let (config, _program, paths) = paths();
        save_prompt(
            &paths,
            PromptDraft {
                file_name: None,
                title: "可搜".into(),
                category: "通用".into(),
                tags: vec!["标记".into()],
                body: "独特正文片段".into(),
            },
        )
        .unwrap();
        let first = list_prompts(&paths, "全部", "独特正文片段").unwrap();
        assert_eq!(first.prompts.len(), 1);

        let index = search_index::index_path(config.path());
        assert!(index.is_file());
        fs::remove_file(&index).unwrap();
        assert!(!index.exists());

        let again = list_prompts(&paths, "", "独特正文片段").unwrap();
        assert_eq!(again.prompts.len(), 1);
        assert_eq!(again.prompts[0].title, "可搜");
        assert!(index.is_file());
    }
}
