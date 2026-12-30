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
    /// Older personal-directory templates. Scan moves these onto the Grok Build agent.
    /// New templates are saved on the agent that was being registered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_dir_templates: Option<Vec<String>>,
    /// Path templates entered while registering an agent's skill directory.
    /// Scan adds newly matched directories and does not remove old slots.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub agent_dir_templates: Vec<AgentDirTemplate>,
    /// Local-only skills that must not count as 未入库. Not synced.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ignored_skills: Vec<IgnoredSkill>,
    /// Local-only MCP servers that must not count as 未入库. Not synced.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ignored_mcp: Vec<IgnoredMcp>,
    /// Unknown TOML keys preserved across load/save so newer fields survive older builds.
    #[serde(default, flatten)]
    pub extra: BTreeMap<String, toml::Value>,
}

/// A path template saved on one agent. `{home}` and a single trailing `*` are allowed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentDirTemplate {
    pub agent_id: String,
    pub template: String,
    /// Applied to directories this template adds later.
    #[serde(default)]
    pub writable: bool,
}

/// One skill this machine should not offer to import. Keyed by agent id + skill name.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IgnoredSkill {
    pub agent_id: String,
    pub name: String,
}

/// One MCP server this machine should not offer to import. Keyed by client id + server name.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IgnoredMcp {
    pub client_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegisteredAgent {
    pub id: String,
    pub display_name: String,
    pub slots: Vec<RegisteredSlot>,
    /// Agents whose slots this one also loads at runtime.
    /// `None` = inherit preset default (custom → empty). `Some([])` = explicitly none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub also_reads: Option<Vec<String>>,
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
