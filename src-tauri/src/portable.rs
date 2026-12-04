//! Portable package layout helpers.
//!
//! Intended Jianguoyun (or any folder-sync) layout — sync mode can stay「不同步」:
//!
//! ```text
//! <cloud-sync-root>/
//!   AgentTools/                 ← put the portable package here (optional to sync)
//!     agenttools.exe
//!   data/                       ← library; sync this (default path)
//! ```
//!
//! Machine profile stays in `%APPDATA%\AgentTools\` so each PC keeps its own
//! Agent/MCP absolute paths and hotkeys. Do not put `config` inside the synced tree.

use std::path::PathBuf;

/// Directory that holds the running `agenttools.exe`.
pub fn program_dir() -> Result<PathBuf, String> {
    std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or_else(|| "executable has no parent directory".to_string())
        .map(|p| p.to_path_buf())
}

/// Machine profile directory (not synced across PCs).
pub fn machine_config_dir() -> Result<PathBuf, String> {
    Ok(dirs::config_dir()
        .ok_or_else(|| "could not resolve config directory".to_string())?
        .join("AgentTools"))
}
