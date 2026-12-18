//! Personal skill directory templates. Stored on the machine profile, not in the library.
//!
//! `{home}` is the user home directory. A template may contain one `*` and only at the
//! end of a single path segment (`u*`, `user*`, `*`). The star is the rest of that
//! directory name. Nothing after the star, no character classes, no second star.

use std::fs;
use std::path::{Path, PathBuf};

use crate::open::canonicalize_or_absolute;

pub const DEFAULT_SKILL_DIR_TEMPLATE: &str =
    r"{home}\.grok\agent-host-daemon\cursor_agent_stores\u*\files\skills";

/// Resolve every non-empty line. The first illegal line is an error and yields no paths,
/// so a bad template is not reported as "no matches".
pub fn resolve_skill_dir_templates(home: &Path, lines: &[String]) -> Result<Vec<String>, String> {
    let mut matches = Vec::new();
    for (index, raw) in lines.iter().enumerate() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let found = resolve_one(home, line, false)
            .map_err(|err| format!("个人技能目录第 {} 行：{err}", index + 1))?;
        for path in found {
            if !matches.iter().any(|existing: &String| paths_equal(existing, &path)) {
                matches.push(path);
            }
        }
    }
    matches.sort();
    Ok(matches)
}

/// True when the path is a template rather than one concrete path.
pub fn looks_like_dir_template(raw: &str) -> bool {
    let raw = raw.trim();
    raw.contains('*') || raw.contains("{home}")
}

/// Resolve one skill-directory template to existing directories.
pub fn resolve_dir_template(home: &Path, line: &str) -> Result<Vec<String>, String> {
    resolve_named(home, line, false)
}

/// Resolve one template to existing files.
pub fn resolve_file_template(home: &Path, line: &str) -> Result<Vec<String>, String> {
    resolve_named(home, line, true)
}

/// A template used as an MCP config must match exactly one existing file.
pub fn resolve_unique_file_template(home: &Path, line: &str) -> Result<String, String> {
    let matches = resolve_file_template(home, line)?;
    match matches.len() {
        0 => Err("暂时没有匹配到配置文件".into()),
        1 => Ok(matches.into_iter().next().expect("len checked")),
        n => {
            let shown: Vec<_> = matches.iter().take(8).cloned().collect();
            let extra = if n > shown.len() {
                format!(" 等 {n} 个")
            } else {
                String::new()
            };
            Err(format!(
                "命中 {n} 个文件，请写得更具体：{}{extra}",
                shown.join("、")
            ))
        }
    }
}

fn resolve_named(home: &Path, line: &str, files: bool) -> Result<Vec<String>, String> {
    let line = line.trim();
    if line.is_empty() {
        return Err("目录模板：这一行为空".into());
    }
    resolve_one(home, line, files).map_err(|err| format!("目录模板：{err}"))
}

fn resolve_one(home: &Path, line: &str, files: bool) -> Result<Vec<String>, String> {
    let (base, segments) = template_parts(home, line)?;
    resolve_from(&base, &segments, files)
}

fn template_parts(home: &Path, line: &str) -> Result<(PathBuf, Vec<String>), String> {
    if line.matches('{').count() != line.matches('}').count() {
        return Err("花括号不成对".into());
    }
    if line.contains('{') {
        if !line.starts_with("{home}") {
            return Err("{home} 只能写在开头".into());
        }
        let rest = &line["{home}".len()..];
        if rest.contains("{home}") {
            return Err("{home} 只能写一次".into());
        }
        if !rest.is_empty() && !rest.starts_with('\\') && !rest.starts_with('/') {
            return Err("{home} 后面要接目录分隔符".into());
        }
        return Ok((home.to_path_buf(), split_segments(rest)));
    }
    absolute_base(line)
}

/// Whether a registered directory path is one this template would claim.
/// The directory does not have to still exist.
pub fn slot_matches_template(home: &Path, template: &str, slot_path: &str) -> Result<bool, String> {
    let line = template.trim();
    if line.is_empty() {
        return Err("目录模板：这一行为空".into());
    }
    let (base, segments) =
        template_parts(home, line).map_err(|err| format!("目录模板：{err}"))?;
    let mut saw_star = false;
    for segment in &segments {
        if star_prefix(segment)?.is_some() {
            if saw_star {
                return Err("目录模板：一条路径里只能有一段 *".into());
            }
            saw_star = true;
        }
    }
    let base_norm = norm_path(&base.to_string_lossy());
    let slot_norm = norm_path(slot_path);
    let rest = if slot_norm == base_norm {
        String::new()
    } else {
        let prefix = format!("{base_norm}\\");
        let Some(stripped) = slot_norm.strip_prefix(&prefix) else {
            return Ok(false);
        };
        stripped.to_string()
    };
    let slot_segs: Vec<&str> = rest.split('\\').filter(|segment| !segment.is_empty()).collect();
    if slot_segs.len() != segments.len() {
        return Ok(false);
    }
    for (got, want) in slot_segs.iter().zip(&segments) {
        match star_prefix(want)? {
            None => {
                if !got.eq_ignore_ascii_case(want) {
                    return Ok(false);
                }
            }
            Some(prefix) => {
                if !got.starts_with(&prefix.to_ascii_lowercase()) {
                    return Ok(false);
                }
            }
        }
    }
    Ok(true)
}

fn norm_path(path: &str) -> String {
    path.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase()
}

fn absolute_base(line: &str) -> Result<(PathBuf, Vec<String>), String> {
    let slash = line.replace('/', "\\");
    if slash.starts_with("\\\\") {
        return Err("不支持 UNC 路径".into());
    }
    let bytes = slash.as_bytes();
    if bytes.len() >= 3 && bytes[1] == b':' && bytes[2] == b'\\' {
        let drive = format!("{}\\", &slash[..2]);
        return Ok((PathBuf::from(drive), split_segments(&slash[3..])));
    }
    if line.starts_with('/') {
        return Ok((PathBuf::from("/"), split_segments(&line[1..])));
    }
    Err("路径要以 {home} 或绝对路径开头".into())
}

fn split_segments(path: &str) -> Vec<String> {
    path.split(['\\', '/'])
        .filter(|segment| !segment.is_empty())
        .map(str::to_string)
        .collect()
}

/// `None` when the segment has no star. `Some(prefix)` when it is `prefix*`.
fn star_prefix(segment: &str) -> Result<Option<String>, String> {
    let stars = segment.matches('*').count();
    if stars == 0 {
        return Ok(None);
    }
    if stars > 1 {
        return Err("一段里只能有一个 *".into());
    }
    if !segment.ends_with('*') {
        return Err("* 后面不能再写字".into());
    }
    let prefix = &segment[..segment.len() - 1];
    if prefix.contains(['[', ']', '?', '+', '{', '}', '(', ')']) {
        return Err("不支持字符组或完整正则".into());
    }
    Ok(Some(prefix.to_string()))
}

fn resolve_from(base: &Path, segments: &[String], files: bool) -> Result<Vec<String>, String> {
    let mut star_at: Option<(usize, String)> = None;
    for (index, segment) in segments.iter().enumerate() {
        if let Some(prefix) = star_prefix(segment)? {
            if star_at.is_some() {
                return Err("一条路径里只能有一段 *".into());
            }
            star_at = Some((index, prefix));
        }
    }
    let Some((index, prefix)) = star_at else {
        let path = segments.iter().fold(base.to_path_buf(), |path, segment| path.join(segment));
        return Ok(existing_path(&path, files).into_iter().collect());
    };
    let parent = segments[..index]
        .iter()
        .fold(base.to_path_buf(), |path, segment| path.join(segment));
    if !parent.is_dir() {
        return Ok(Vec::new());
    }
    let mut found = Vec::new();
    let entries = fs::read_dir(&parent).map_err(|err| format!("无法列出目录：{err}"))?;
    for entry in entries {
        let entry = entry.map_err(|err| format!("无法列出目录：{err}"))?;
        if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.starts_with(&prefix) {
            continue;
        }
        let mut path = parent.join(name);
        for segment in &segments[index + 1..] {
            path = path.join(segment);
        }
        if let Some(absolute) = existing_path(&path, files) {
            found.push(absolute);
        }
    }
    found.sort();
    Ok(found)
}

fn existing_path(path: &Path, files: bool) -> Option<String> {
    let present = if files { path.is_file() } else { path.is_dir() };
    if !present {
        return None;
    }
    let absolute = canonicalize_or_absolute(path).unwrap_or_else(|_| path.to_path_buf());
    Some(absolute.to_string_lossy().into_owned())
}

fn paths_equal(a: &str, b: &str) -> bool {
    Path::new(a) == Path::new(b)
        || a.replace('/', "\\").eq_ignore_ascii_case(&b.replace('/', "\\"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn touch_skill(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("SKILL.md"), "# x\n").unwrap();
    }

    #[test]
    fn prefix_star_keeps_only_matching_child_with_the_rest_of_the_path() {
        let home = tempfile::tempdir().unwrap();
        let stores = home
            .path()
            .join(".grok")
            .join("agent-host-daemon")
            .join("cursor_agent_stores");
        touch_skill(&stores.join("u547627646").join("files").join("skills").join("weekly"));
        fs::create_dir_all(stores.join("u333270601").join("files")).unwrap();
        touch_skill(&stores.join("f85720bb-b13e-4b4e-8b80-083aac141f6f").join("files").join("skills").join("nope"));

        let lines = vec![DEFAULT_SKILL_DIR_TEMPLATE.to_string()];
        let found = resolve_skill_dir_templates(home.path(), &lines).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].replace('\\', "/").ends_with("/u547627646/files/skills"));
        assert!(slot_matches_template(home.path(), &lines[0], &found[0]).unwrap());
        let other = home.path().join(".cursor").join("skills");
        assert!(!slot_matches_template(home.path(), &lines[0], &other.to_string_lossy()).unwrap());
    }

    #[test]
    fn missing_parent_is_zero_matches_not_an_error() {
        let home = tempfile::tempdir().unwrap();
        let found = resolve_skill_dir_templates(
            home.path(),
            &[DEFAULT_SKILL_DIR_TEMPLATE.to_string()],
        )
        .unwrap();
        assert!(found.is_empty());
    }

    #[test]
    fn star_with_trailing_text_is_an_error() {
        let home = tempfile::tempdir().unwrap();
        let err = resolve_skill_dir_templates(
            home.path(),
            &[r"{home}\skills\u*\extra".into(), r"{home}\skills\u*s".into()],
        )
        .unwrap_err();
        assert!(err.contains("第 2 行"), "{err}");
        assert!(err.contains("* 后面不能再写字"), "{err}");
    }

    #[test]
    fn two_stars_and_character_class_are_errors() {
        let home = tempfile::tempdir().unwrap();
        let two = resolve_skill_dir_templates(
            home.path(),
            &[r"{home}\*\u*\skills".into()],
        )
        .unwrap_err();
        assert!(two.contains("只能有一段"), "{two}");

        let class = resolve_skill_dir_templates(
            home.path(),
            &[r"{home}\u[0-9]*\skills".into()],
        )
        .unwrap_err();
        assert!(class.contains("字符组"), "{class}");
    }

    #[test]
    fn concrete_directory_without_a_star_matches_when_it_exists() {
        let home = tempfile::tempdir().unwrap();
        let skills = home.path().join("plain").join("skills");
        fs::create_dir_all(&skills).unwrap();
        let line = format!("{{home}}{}plain{}skills", std::path::MAIN_SEPARATOR, std::path::MAIN_SEPARATOR);
        let found = resolve_skill_dir_templates(home.path(), &[line]).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].replace('\\', "/").ends_with("/plain/skills"));
    }

    #[test]
    fn file_template_keeps_one_match_and_rejects_several() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("cfgs");
        fs::create_dir_all(root.join("u1")).unwrap();
        fs::create_dir_all(root.join("u2")).unwrap();
        fs::write(root.join("u1").join("mcp.json"), "{}\n").unwrap();
        fs::write(root.join("u2").join("mcp.json"), "{}\n").unwrap();
        let line = format!(
            "{{home}}{}cfgs{}u*{}mcp.json",
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR
        );
        let err = resolve_unique_file_template(home.path(), &line).unwrap_err();
        assert!(err.contains("命中 2 个文件"), "{err}");

        fs::remove_dir_all(root.join("u2")).unwrap();
        let found = resolve_unique_file_template(home.path(), &line).unwrap();
        assert!(found.replace('\\', "/").ends_with("/u1/mcp.json"));
    }
}
