// Later tickets add fields to this struct; do not invent a second machine-profile file.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Exactly one sync mode at a time. Default is off (不同步).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncMode {
    #[default]
    Off,
    Git,
    Webdav,
}

/// Jianguoyun-style request budget for in-app WebDAV.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WebDavTier {
    /// 600 requests / 30 minutes
    #[default]
    Free,
    /// 1500 requests / 30 minutes
    Paid,
}

impl WebDavTier {
    pub fn request_budget(self) -> u32 {
        match self {
            Self::Free => 600,
            Self::Paid => 1500,
        }
    }

    /// Pause when used requests reach this many (90% of the tier budget).
    pub fn pause_at(self) -> u32 {
        (self.request_budget() * 9) / 10
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct MachineProfile {
    #[serde(default)]
    pub machine_name: String,
    #[serde(default)]
    pub library_path: String,
    /// Agents registered on this machine. Slot paths stay here, never in the library.
    #[serde(default)]
    pub agents: Vec<RegisteredAgent>,
    /// MCP clients registered on this machine. Config paths stay here, never in the library.
    #[serde(default)]
    pub mcp_clients: Vec<RegisteredMcpClient>,
    /// Sync mode for this machine. Missing key means 不同步.
    #[serde(default)]
    pub sync_mode: SyncMode,
    /// WebDAV server URL (no password). Missing key means empty.
    #[serde(default)]
    pub webdav_url: String,
    /// WebDAV account name. Password lives in the credential store, not here.
    #[serde(default)]
    pub webdav_username: String,
    /// Free or paid request budget. Missing key means free.
    #[serde(default)]
    pub webdav_tier: WebDavTier,
    /// Global hotkey accelerator string. Empty / missing means unset (do not register).
    #[serde(default)]
    pub hotkey: String,
    /// One-time preset seed has run. Stays true after the user unregisters every agent,
    /// so a later launch does not put those agents back.
    #[serde(default)]
    pub presets_seeded: bool,
    /// Canonical `<exe>/data` the user chose to leave unused while `library_path` points elsewhere.
    /// Empty means that choice is still open. Not a library manifest.
    #[serde(default)]
    pub ignored_portable_library: String,
    /// Unknown TOML keys preserved across load/save so newer fields survive older builds.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, toml::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegisteredAgent {
    pub id: String,
    pub display_name: String,
    pub slots: Vec<RegisteredSlot>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegisteredSlot {
    /// Absolute path on this machine.
    pub path: String,
    /// true = 可管理, false = 只读.
    pub writable: bool,
}

/// One MCP client config file on this machine. Path stays in the machine profile.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegisteredMcpClient {
    pub id: String,
    pub display_name: String,
    /// Absolute path to the client MCP config file (e.g. mcp.json).
    pub config_path: String,
    /// `json` (Grok Build/Claude/Qoder `mcpServers`) or `toml` (Codex `[mcp_servers.*]`).
    #[serde(default = "default_mcp_format")]
    pub format: String,
    /// true = 可管理, false = 只读.
    pub writable: bool,
}

fn default_mcp_format() -> String {
    "json".to_string()
}
