//! SQLite search index in 本机档案 (config dir). Not part of the library.
//! Rebuild from prompt files when the database file is missing.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

use crate::open::OpenError;
use crate::prompt::PromptDocument;

const INDEX_FILE: &str = "search-index.sqlite";

pub(crate) fn index_path(config_dir: &Path) -> PathBuf {
    config_dir.join(INDEX_FILE)
}

pub(crate) fn invalidate(config_dir: &Path) {
    let path = index_path(config_dir);
    let _ = fs::remove_file(&path);
}

/// If the index file is absent, rebuild it from the given prompt documents.
pub(crate) fn ensure_prompt_index(
    config_dir: &Path,
    docs: &[PromptDocument],
) -> Result<(), OpenError> {
    let path = index_path(config_dir);
    if path.is_file() {
        return Ok(());
    }
    rebuild(config_dir, docs)
}

fn rebuild(config_dir: &Path, docs: &[PromptDocument]) -> Result<(), OpenError> {
    fs::create_dir_all(config_dir)?;
    let path = index_path(config_dir);
    if path.exists() {
        let _ = fs::remove_file(&path);
    }

    let conn = Connection::open(&path).map_err(index_err)?;
    conn.execute_batch(
        "CREATE TABLE prompt_search (
            file_name TEXT PRIMARY KEY NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            tags TEXT NOT NULL,
            body TEXT NOT NULL
        );",
    )
    .map_err(index_err)?;

    {
        let mut stmt = conn
            .prepare(
                "INSERT INTO prompt_search (file_name, title, category, tags, body)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(index_err)?;
        for doc in docs {
            stmt.execute(params![
                doc.file_name,
                doc.title,
                doc.category,
                doc.tags.join(" "),
                doc.body,
            ])
            .map_err(index_err)?;
        }
    }
    Ok(())
}

/// Return file names whose title, category, tags, or body contain `query` (case-insensitive).
pub(crate) fn search_file_names(
    config_dir: &Path,
    query: &str,
) -> Result<HashSet<String>, OpenError> {
    let path = index_path(config_dir);
    let conn = Connection::open(&path).map_err(index_err)?;
    let pattern = like_pattern(query);
    let mut stmt = conn
        .prepare(
            "SELECT file_name FROM prompt_search
             WHERE title LIKE ?1 ESCAPE '\\' COLLATE NOCASE
                OR category LIKE ?1 ESCAPE '\\' COLLATE NOCASE
                OR tags LIKE ?1 ESCAPE '\\' COLLATE NOCASE
                OR body LIKE ?1 ESCAPE '\\' COLLATE NOCASE",
        )
        .map_err(index_err)?;
    let rows = stmt
        .query_map(params![pattern], |row| row.get::<_, String>(0))
        .map_err(index_err)?;
    let mut out = HashSet::new();
    for row in rows {
        out.insert(row.map_err(index_err)?);
    }
    Ok(out)
}

fn like_pattern(query: &str) -> String {
    let mut escaped = String::with_capacity(query.len() + 2);
    escaped.push('%');
    for c in query.chars() {
        match c {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(c);
            }
            other => escaped.push(other),
        }
    }
    escaped.push('%');
    escaped
}

fn index_err(err: impl ToString) -> OpenError {
    OpenError::Index(err.to_string())
}
