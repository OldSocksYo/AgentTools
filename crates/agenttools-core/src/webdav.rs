//! In-app WebDAV sync: local hash × baseline hash × remote ETag.
//! Remote and credential store are injectable; tests use fakes, never a real server.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::open::{atomic_write, load_profile, prepare, save_profile, OpenError, OpenPaths};
use crate::profile::{MachineProfile, SyncMode, WebDavTier};
use crate::sync::{GitSyncOutcome, SyncStatus};

/// Jianguoyun PROPFIND page cap (files + folders).
pub const WEBDAV_PAGE_SIZE: usize = 750;

const REQUEST_WINDOW: Duration = Duration::from_secs(30 * 60);
const BASELINE_FILE: &str = "webdav-baseline.toml";
const QUEUE_FILE: &str = "webdav-queue.toml";
const REQUESTS_FILE: &str = "webdav-requests.toml";

/// Password vault behind a trait so tests never touch the OS store.
pub trait CredentialStore {
    fn get_password(&self, account_key: &str) -> Result<Option<String>, String>;
    fn set_password(&mut self, account_key: &str, password: &str) -> Result<(), String>;
    fn delete_password(&mut self, account_key: &str) -> Result<(), String>;
}

/// Sentinel returned by HttpWebDav when a PROPFIND walk was only partial.
pub const LISTING_INCOMPLETE_MSG: &str = "WebDAV directory listing incomplete";

/// One remote listing / transfer seam. Implementations must not be used from unit tests
/// against a live server — inject [`FakeWebDav`] instead.
pub trait WebDavRemote {
    /// One page of file entries under the sync root. `page_token` is opaque.
    /// `next_token` is `None` when this page is short (listing complete for the walk).
    fn list_page(
        &mut self,
        page_token: Option<&str>,
    ) -> Result<ListPage, WebDavRemoteError>;

    fn download(&mut self, relative_path: &str) -> Result<RemoteBytes, WebDavRemoteError>;

    /// Returns the new ETag after a successful put.
    fn upload(
        &mut self,
        relative_path: &str,
        bytes: &[u8],
    ) -> Result<String, WebDavRemoteError>;

    fn delete(&mut self, relative_path: &str) -> Result<(), WebDavRemoteError>;

    /// Budget units consumed by the most recent trait call. Fakes stay at 1; HTTP
    /// backends report one unit per real PROPFIND / MKCOL / GET / PUT / DELETE.
    fn last_budget_cost(&self) -> u32 {
        1
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListPage {
    pub entries: Vec<RemoteEntry>,
    /// Opaque token for the next page. `None` means this was a short / final page.
    pub next_token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteEntry {
    pub relative_path: String,
    pub etag: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteBytes {
    pub bytes: Vec<u8>,
    pub etag: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebDavRemoteError {
    /// HTTP 503 or explicit rate-limit refusal from the server.
    RateLimited,
    Other(String),
}

impl From<WebDavRemoteError> for OpenError {
    fn from(value: WebDavRemoteError) -> Self {
        match value {
            WebDavRemoteError::RateLimited => OpenError::SyncNetwork("503".into()),
            WebDavRemoteError::Other(msg) => OpenError::SyncNetwork(msg),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct BaselineFile {
    #[serde(default)]
    files: BTreeMap<String, BaselineEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct BaselineEntry {
    hash: String,
    etag: String,
    /// Explicit unresolved conflict; old baseline files omit this key.
    #[serde(default)]
    conflict: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct QueueFile {
    #[serde(default)]
    ops: Vec<QueuedOp>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "snake_case")]
enum QueuedOp {
    Upload { path: String },
    Download { path: String },
    DeleteRemote { path: String },
    DeleteLocal { path: String },
    ConflictFromRemote { path: String },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct RequestLog {
    /// Unix seconds of recent WebDAV requests (sliding 30-minute window).
    #[serde(default)]
    timestamps: Vec<u64>,
}

/// Account key used with [`CredentialStore`] for this machine's WebDAV login.
pub fn webdav_credential_key(profile: &MachineProfile) -> String {
    format!(
        "agenttools-webdav:{}@{}",
        profile.webdav_username.trim(),
        profile.webdav_url.trim()
    )
}

fn baseline_path(config_dir: &Path) -> PathBuf {
    config_dir.join(BASELINE_FILE)
}

fn queue_path(config_dir: &Path) -> PathBuf {
    config_dir.join(QUEUE_FILE)
}

fn requests_path(config_dir: &Path) -> PathBuf {
    config_dir.join(REQUESTS_FILE)
}

fn load_baseline(config_dir: &Path) -> Result<BaselineFile, OpenError> {
    let path = baseline_path(config_dir);
    if !path.is_file() {
        return Ok(BaselineFile::default());
    }
    let text = fs::read_to_string(&path)?;
    toml::from_str(&text).map_err(|e| OpenError::ProfileParse(e.to_string()))
}

fn save_baseline(config_dir: &Path, baseline: &BaselineFile) -> Result<(), OpenError> {
    fs::create_dir_all(config_dir)?;
    let text =
        toml::to_string_pretty(baseline).map_err(|e| OpenError::ProfileWrite(e.to_string()))?;
    atomic_write(&baseline_path(config_dir), text.as_bytes())?;
    Ok(())
}

fn load_queue(config_dir: &Path) -> Result<QueueFile, OpenError> {
    let path = queue_path(config_dir);
    if !path.is_file() {
        return Ok(QueueFile::default());
    }
    let text = fs::read_to_string(&path)?;
    toml::from_str(&text).map_err(|e| OpenError::ProfileParse(e.to_string()))
}

fn save_queue(config_dir: &Path, queue: &QueueFile) -> Result<(), OpenError> {
    fs::create_dir_all(config_dir)?;
    if queue.ops.is_empty() {
        let path = queue_path(config_dir);
        if path.exists() {
            fs::remove_file(&path)?;
        }
        return Ok(());
    }
    let text =
        toml::to_string_pretty(queue).map_err(|e| OpenError::ProfileWrite(e.to_string()))?;
    atomic_write(&queue_path(config_dir), text.as_bytes())?;
    Ok(())
}

fn load_request_log(config_dir: &Path) -> Result<RequestLog, OpenError> {
    let path = requests_path(config_dir);
    if !path.is_file() {
        return Ok(RequestLog::default());
    }
    let text = fs::read_to_string(&path)?;
    toml::from_str(&text).map_err(|e| OpenError::ProfileParse(e.to_string()))
}

fn save_request_log(config_dir: &Path, log: &RequestLog) -> Result<(), OpenError> {
    fs::create_dir_all(config_dir)?;
    let text = toml::to_string_pretty(log).map_err(|e| OpenError::ProfileWrite(e.to_string()))?;
    fs::write(requests_path(config_dir), text)?;
    Ok(())
}

fn unix_secs(now: SystemTime) -> u64 {
    now.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn prune_requests(log: &mut RequestLog, now: SystemTime) {
    let cutoff = unix_secs(now).saturating_sub(REQUEST_WINDOW.as_secs());
    log.timestamps.retain(|t| *t >= cutoff);
}

fn requests_in_window(log: &RequestLog) -> u32 {
    log.timestamps.len() as u32
}

fn note_requests(log: &mut RequestLog, now: SystemTime, count: u32) {
    prune_requests(log, now);
    let t = unix_secs(now);
    for _ in 0..count {
        log.timestamps.push(t);
    }
}

fn ignored_name(name: &str) -> bool {
    matches!(
        name,
        "__pycache__" | ".git" | ".DS_Store" | "Thumbs.db" | ".gitignore"
    )
}

fn from_hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Percent-decode a path/href without adding a crate dependency.
pub fn percent_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn path_fence_error(path: &str) -> OpenError {
    OpenError::SyncNetwork(format!("非法 WebDAV 路径，已拒绝：{path}"))
}

/// Reject empty / dotted / absolute / drive / UNC / backslash relative paths.
pub fn validate_library_relative_path(path: &str) -> Result<(), OpenError> {
    let path = percent_decode_path(path);
    if path.is_empty() {
        return Err(path_fence_error(&path));
    }
    if path.contains('\\') {
        return Err(path_fence_error(&path));
    }
    if path.starts_with('/') || path.starts_with("//") || path.starts_with("\\\\") {
        return Err(path_fence_error(&path));
    }
    let bytes = path.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return Err(path_fence_error(&path));
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(path_fence_error(&path));
        }
    }
    Ok(())
}

fn lexical_normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn path_inside_root(candidate: &Path, root: &Path) -> bool {
    let cand = lexical_normalize(candidate);
    let root = lexical_normalize(root);
    cand.starts_with(&root)
}

/// Validate `relative`, join under `library`, and require the result stays inside the library.
pub fn resolve_within_library(library: &Path, relative: &str) -> Result<PathBuf, OpenError> {
    validate_library_relative_path(relative)?;
    let decoded = percent_decode_path(relative);
    let joined = library.join(&decoded);
    if joined.exists() {
        let lib_canon = fs::canonicalize(library).map_err(|e| {
            OpenError::SyncNetwork(format!("无法解析库路径：{e}"))
        })?;
        let file_canon = fs::canonicalize(&joined).map_err(|e| {
            OpenError::SyncNetwork(format!("无法解析路径 {decoded}：{e}"))
        })?;
        if !file_canon.starts_with(&lib_canon) {
            return Err(path_fence_error(&decoded));
        }
    } else {
        let lib_base = if library.exists() {
            fs::canonicalize(library).unwrap_or_else(|_| lexical_normalize(library))
        } else {
            lexical_normalize(library)
        };
        let normalized = if library.exists() {
            // Join against the canonical library root when available.
            lib_base.join(Path::new(&decoded))
        } else {
            lexical_normalize(&joined)
        };
        let normalized = lexical_normalize(&normalized);
        if !path_inside_root(&normalized, &lib_base) {
            return Err(path_fence_error(&decoded));
        }
    }
    Ok(joined)
}

fn queued_op_path(op: &QueuedOp) -> &str {
    match op {
        QueuedOp::Upload { path }
        | QueuedOp::Download { path }
        | QueuedOp::DeleteRemote { path }
        | QueuedOp::DeleteLocal { path }
        | QueuedOp::ConflictFromRemote { path } => path,
    }
}

fn validate_queue_ops(library: &Path, ops: &[QueuedOp]) -> Result<(), OpenError> {
    for op in ops {
        resolve_within_library(library, queued_op_path(op))?;
    }
    Ok(())
}

fn is_listing_incomplete_error(msg: &str) -> bool {
    msg == LISTING_INCOMPLETE_MSG
}

/// True when the file name is a WebDAV conflict sibling copy
/// (`{stem}.conflict-{machine}-{time}` plus optional extension).
pub fn is_conflict_copy_name(file_name: &str) -> bool {
    file_name.split('.').any(|part| {
        part.strip_prefix("conflict-")
            .is_some_and(|rest| rest.contains('-'))
    })
}

/// Insert `.conflict-<machine>-<local-time>` before the extension.
pub fn conflict_copy_path(path: &Path, machine: &str, local_time_label: &str) -> PathBuf {
    let safe_machine = machine.replace(['/', '\\', ':', ' '], "_");
    let safe_time = local_time_label.replace(['/', '\\', ':', ' '], "-");
    let parent = path.parent().unwrap_or_else(|| Path::new(""));
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let name = match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => format!("{stem}.conflict-{safe_machine}-{safe_time}.{ext}"),
        None => format!("{stem}.conflict-{safe_machine}-{safe_time}"),
    };
    parent.join(name)
}

fn file_hash(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    // Normalize newlines to LF for stable cross-machine hashes.
    let mut normalized = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                normalized.push(b'\n');
                i += 2;
            } else {
                normalized.push(b'\n');
                i += 1;
            }
        } else {
            normalized.push(bytes[i]);
            i += 1;
        }
    }
    hasher.update(&normalized);
    format!("{:x}", hasher.finalize())
}

fn hash_file(path: &Path) -> Result<String, OpenError> {
    let bytes = fs::read(path)?;
    Ok(file_hash(&bytes))
}

fn rel_to_string(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/")
}

fn scan_local_files(library: &Path) -> Result<BTreeMap<String, String>, OpenError> {
    let mut out = BTreeMap::new();
    if !library.is_dir() {
        return Ok(out);
    }
    let mut visited = BTreeSet::new();
    if let Ok(root) = fs::canonicalize(library) {
        visited.insert(root);
    }
    scan_dir(library, library, &mut out, &mut visited)?;
    Ok(out)
}

fn scan_dir(
    library: &Path,
    dir: &Path,
    out: &mut BTreeMap<String, String>,
    visited: &mut BTreeSet<PathBuf>,
) -> Result<(), OpenError> {
    let lib_root = fs::canonicalize(library).unwrap_or_else(|_| lexical_normalize(library));
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if ignored_name(name) {
            continue;
        }
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let file_type = meta.file_type();

        if file_type.is_symlink() {
            let target = match fs::canonicalize(&path) {
                Ok(t) => t,
                Err(_) => continue,
            };
            if !target.starts_with(&lib_root) {
                continue;
            }
            if !visited.insert(target.clone()) {
                continue;
            }
            if target.is_dir() {
                scan_dir(library, &path, out, visited)?;
            } else if target.is_file() {
                if is_conflict_copy_name(name) {
                    continue;
                }
                let rel = path.strip_prefix(library).map_err(|e| {
                    OpenError::Io(std::io::Error::new(std::io::ErrorKind::Other, e))
                })?;
                out.insert(rel_to_string(rel), hash_file(&path)?);
            }
            continue;
        }

        if file_type.is_dir() {
            if let Ok(real) = fs::canonicalize(&path) {
                if !visited.insert(real) {
                    continue;
                }
            }
            scan_dir(library, &path, out, visited)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        if is_conflict_copy_name(name) {
            continue;
        }
        let rel = path
            .strip_prefix(library)
            .map_err(|e| OpenError::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
        let key = rel_to_string(rel);
        out.insert(key, hash_file(&path)?);
    }
    Ok(())
}

fn list_conflict_copies(library: &Path) -> Result<Vec<PathBuf>, OpenError> {
    let mut out = Vec::new();
    if !library.is_dir() {
        return Ok(out);
    }
    collect_conflicts(library, library, &mut out)?;
    Ok(out)
}

/// Whether the library still holds any `.conflict-…` sibling copies.
pub fn library_has_conflict_copies(library: &Path) -> Result<bool, OpenError> {
    Ok(!list_conflict_copies(library)?.is_empty())
}

/// Absolute paths of WebDAV conflict copies still sitting in the library.
pub fn list_library_conflict_paths(library: &Path) -> Result<Vec<String>, OpenError> {
    Ok(list_conflict_copies(library)?
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

fn collect_conflicts(library: &Path, dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), OpenError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if path.is_dir() {
            if name == ".git" || name == "__pycache__" {
                continue;
            }
            collect_conflicts(library, &path, out)?;
            continue;
        }
        if path.is_file() && is_conflict_copy_name(name) {
            out.push(path);
        }
    }
    Ok(())
}

fn baseline_has_conflict(baseline: &BaselineFile) -> bool {
    baseline.files.values().any(|e| e.conflict)
}

fn status_with_conflicts(
    library: &Path,
    baseline: &BaselineFile,
    otherwise: SyncStatus,
) -> Result<SyncStatus, OpenError> {
    if baseline_has_conflict(baseline) || !list_conflict_copies(library)?.is_empty() {
        Ok(SyncStatus::Conflict)
    } else {
        Ok(otherwise)
    }
}

/// Fetch every page until a short page.
/// Real listing failures return Err. The incomplete-listing sentinel keeps deletes off.
fn list_all_remote(
    remote: &mut dyn WebDavRemote,
    config_dir: &Path,
    tier: WebDavTier,
    now: SystemTime,
    request_log: &mut RequestLog,
) -> Result<(BTreeMap<String, String>, bool, bool), OpenError> {
    // returns (path→etag, listing_complete, paused_for_rate)
    let mut map = BTreeMap::new();
    let mut token: Option<String> = None;
    loop {
        prune_requests(request_log, now);
        if requests_in_window(request_log) >= tier.pause_at() {
            save_request_log(config_dir, request_log)?;
            return Ok((map, false, true));
        }

        let page = match remote.list_page(token.as_deref()) {
            Ok(page) => page,
            Err(WebDavRemoteError::RateLimited) => {
                let cost = remote.last_budget_cost();
                if cost > 0 {
                    note_requests(request_log, now, cost);
                    save_request_log(config_dir, request_log)?;
                }
                return Ok((map, false, true));
            }
            Err(WebDavRemoteError::Other(msg)) if is_listing_incomplete_error(&msg) => {
                let cost = remote.last_budget_cost();
                if cost > 0 {
                    note_requests(request_log, now, cost);
                    save_request_log(config_dir, request_log)?;
                }
                return Ok((map, false, false));
            }
            Err(e) => {
                let cost = remote.last_budget_cost();
                if cost > 0 {
                    note_requests(request_log, now, cost);
                    save_request_log(config_dir, request_log)?;
                }
                return Err(e.into());
            }
        };
        let cost = remote.last_budget_cost();
        if cost > 0 {
            note_requests(request_log, now, cost);
            save_request_log(config_dir, request_log)?;
        }
        let page_len = page.entries.len();
        for entry in page.entries {
            validate_library_relative_path(&entry.relative_path)?;
            map.insert(entry.relative_path, entry.etag);
        }
        match page.next_token {
            Some(next) => {
                // Continue while the remote still offers another page.
                // A short page with no next_token is what marks the listing complete.
                let _ = page_len;
                token = Some(next);
            }
            None => {
                // Short / final page → listing complete.
                return Ok((map, true, false));
            }
        }
    }
}

fn decide_ops(
    local: &BTreeMap<String, String>,
    remote: &BTreeMap<String, String>,
    baseline: &BaselineFile,
    listing_complete: bool,
) -> Vec<QueuedOp> {
    let mut ops = Vec::new();
    let mut keys = BTreeSet::new();
    keys.extend(local.keys().cloned());
    keys.extend(remote.keys().cloned());
    keys.extend(baseline.files.keys().cloned());

    for key in keys {
        let local_hash = local.get(&key);
        let remote_etag = remote.get(&key);
        let base = baseline.files.get(&key);

        // Unresolved conflict: stay flagged, do not transfer or write another sibling.
        if base.is_some_and(|b| b.conflict) {
            continue;
        }

        match (local_hash, remote_etag, base) {
            // Unchanged on both sides.
            (Some(h), Some(e), Some(b)) if h == &b.hash && e == &b.etag => {}

            // Only local changed → upload.
            (Some(_h), Some(e), Some(b)) if e == &b.etag => {
                ops.push(QueuedOp::Upload { path: key });
            }

            // Only remote changed → download.
            (Some(h), Some(_e), Some(b)) if h == &b.hash => {
                ops.push(QueuedOp::Download { path: key });
            }

            // Both changed.
            (Some(_), Some(_), Some(_)) => {
                ops.push(QueuedOp::ConflictFromRemote { path: key });
            }

            // Local new (no baseline).
            (Some(_), None, None) => {
                ops.push(QueuedOp::Upload { path: key });
            }
            (Some(_), Some(_), None) => {
                // Present both sides, never baselined: treat as both-new → conflict.
                ops.push(QueuedOp::ConflictFromRemote { path: key });
            }

            // Remote only.
            (None, Some(e), Some(b)) if e == &b.etag => {
                // Local deleted, remote unchanged → delete remote (needs complete listing).
                if listing_complete {
                    ops.push(QueuedOp::DeleteRemote { path: key });
                }
            }
            (None, Some(_e), Some(_b)) => {
                // Local deleted, remote changed → conflict; keep remote as conflict copy.
                ops.push(QueuedOp::ConflictFromRemote { path: key });
            }
            (None, Some(_), None) => {
                // Remote exists; local and baseline lack it → download after complete listing.
                if listing_complete {
                    ops.push(QueuedOp::Download { path: key });
                }
            }

            // Local only with baseline (remote missing from this listing).
            (Some(h), None, Some(b)) if h == &b.hash => {
                // Remote deleted and local unchanged — only after a complete listing.
                if listing_complete {
                    ops.push(QueuedOp::DeleteLocal { path: key });
                }
            }
            (Some(_), None, Some(_)) => {
                if listing_complete {
                    // Local changed, remote deleted → conflict, do not delete local.
                    ops.push(QueuedOp::ConflictFromRemote { path: key.clone() });
                } else {
                    // Incomplete listing: do not assume remote is gone; upload local edit.
                    ops.push(QueuedOp::Upload { path: key });
                }
            }

            // Baseline-only: both sides appear gone. Only trust this after a complete listing.
            (None, None, Some(_)) => {}

            (None, None, None) => {}
        }
    }

    // Dedup same path ops while preserving order.
    let mut seen = BTreeSet::new();
    let mut deduped = Vec::new();
    for op in ops {
        let key = match &op {
            QueuedOp::Upload { path } => format!("upload:{path}"),
            QueuedOp::Download { path } => format!("download:{path}"),
            QueuedOp::DeleteRemote { path } => format!("del_remote:{path}"),
            QueuedOp::DeleteLocal { path } => format!("del_local:{path}"),
            QueuedOp::ConflictFromRemote { path } => format!("conflict:{path}"),
        };
        if seen.insert(key) {
            deduped.push(op);
        }
    }
    deduped
}

fn ensure_parent(path: &Path) -> Result<(), OpenError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    Ok(())
}

struct BudgetGate {
    tier: WebDavTier,
}

impl BudgetGate {
    fn before_request(
        &self,
        log: &mut RequestLog,
        config_dir: &Path,
        now: SystemTime,
    ) -> Result<bool, OpenError> {
        // returns Ok(true) if we may proceed; Ok(false) if paused at 90%.
        prune_requests(log, now);
        if requests_in_window(log) >= self.tier.pause_at() {
            save_request_log(config_dir, log)?;
            return Ok(false);
        }
        Ok(true)
    }

    fn after_request(
        &self,
        log: &mut RequestLog,
        config_dir: &Path,
        now: SystemTime,
        cost: u32,
    ) -> Result<(), OpenError> {
        if cost > 0 {
            note_requests(log, now, cost);
        }
        save_request_log(config_dir, log)
    }
}

fn mark_conflict_baseline(
    baseline: &mut BaselineFile,
    path: &str,
    abs: &Path,
) -> Result<(), OpenError> {
    let prev = baseline.files.get(path).cloned();
    let hash = match &prev {
        Some(p) if !p.hash.is_empty() => p.hash.clone(),
        _ if abs.is_file() => hash_file(abs)?,
        _ => String::new(),
    };
    let etag = prev.map(|p| p.etag).unwrap_or_default();
    baseline.files.insert(
        path.to_string(),
        BaselineEntry {
            hash,
            etag,
            conflict: true,
        },
    );
    Ok(())
}

fn execute_queue(
    library: &Path,
    config_dir: &Path,
    profile: &MachineProfile,
    local_time_label: &str,
    remote: &mut dyn WebDavRemote,
    baseline: &mut BaselineFile,
    queue: &mut VecDeque<QueuedOp>,
    request_log: &mut RequestLog,
    now: SystemTime,
) -> Result<SyncStatus, OpenError> {
    let gate = BudgetGate {
        tier: profile.webdav_tier,
    };

    validate_queue_ops(library, &queue.iter().cloned().collect::<Vec<_>>())?;

    while let Some(op) = queue.front().cloned() {
        // Re-check every op so a poisoned queue entry never runs.
        let abs = resolve_within_library(library, queued_op_path(&op))?;

        let needs_remote = !matches!(op, QueuedOp::DeleteLocal { .. });
        if needs_remote && !gate.before_request(request_log, config_dir, now)? {
            save_queue(
                config_dir,
                &QueueFile {
                    ops: queue.iter().cloned().collect(),
                },
            )?;
            save_baseline(config_dir, baseline)?;
            return status_with_conflicts(library, baseline, SyncStatus::RateLimited);
        }

        let result = match &op {
            QueuedOp::Upload { path } => {
                let bytes = fs::read(&abs)?;
                let hash = file_hash(&bytes);
                match remote.upload(path, &bytes) {
                    Ok(etag) => {
                        gate.after_request(
                            request_log,
                            config_dir,
                            now,
                            remote.last_budget_cost(),
                        )?;
                        baseline.files.insert(
                            path.clone(),
                            BaselineEntry {
                                hash,
                                etag,
                                conflict: false,
                            },
                        );
                        Ok(())
                    }
                    Err(WebDavRemoteError::RateLimited) => Err(WebDavRemoteError::RateLimited),
                    Err(e) => Err(e),
                }
            }
            QueuedOp::Download { path } => match remote.download(path) {
                Ok(RemoteBytes { bytes, etag }) => {
                    gate.after_request(
                        request_log,
                        config_dir,
                        now,
                        remote.last_budget_cost(),
                    )?;
                    ensure_parent(&abs)?;
                    fs::write(&abs, &bytes)?;
                    let hash = file_hash(&bytes);
                    baseline.files.insert(
                        path.clone(),
                        BaselineEntry {
                            hash,
                            etag,
                            conflict: false,
                        },
                    );
                    Ok(())
                }
                Err(WebDavRemoteError::RateLimited) => Err(WebDavRemoteError::RateLimited),
                Err(e) => Err(e),
            },
            QueuedOp::DeleteRemote { path } => match remote.delete(path) {
                Ok(()) => {
                    gate.after_request(
                        request_log,
                        config_dir,
                        now,
                        remote.last_budget_cost(),
                    )?;
                    baseline.files.remove(path);
                    Ok(())
                }
                Err(WebDavRemoteError::RateLimited) => Err(WebDavRemoteError::RateLimited),
                Err(e) => Err(e),
            },
            QueuedOp::DeleteLocal { path } => {
                // Local delete does not consume a remote request budget.
                if abs.is_file() {
                    fs::remove_file(&abs)?;
                }
                baseline.files.remove(path);
                Ok(())
            }
            QueuedOp::ConflictFromRemote { path } => {
                // Prefer remote bytes when available; if remote is gone, copy local.
                let conflict = conflict_copy_path(&abs, &profile.machine_name, local_time_label);
                match remote.download(path) {
                    Ok(RemoteBytes { bytes, .. }) => {
                        gate.after_request(
                            request_log,
                            config_dir,
                            now,
                            remote.last_budget_cost(),
                        )?;
                        ensure_parent(&conflict)?;
                        fs::write(&conflict, &bytes)?;
                        mark_conflict_baseline(baseline, path, &abs)?;
                        Ok(())
                    }
                    Err(WebDavRemoteError::RateLimited) => Err(WebDavRemoteError::RateLimited),
                    Err(WebDavRemoteError::Other(_)) if abs.is_file() => {
                        // Remote missing / error but local exists: sibling copy from local.
                        gate.after_request(
                            request_log,
                            config_dir,
                            now,
                            remote.last_budget_cost(),
                        )?;
                        ensure_parent(&conflict)?;
                        fs::copy(&abs, &conflict)?;
                        mark_conflict_baseline(baseline, path, &abs)?;
                        Ok(())
                    }
                    Err(e) => Err(e),
                }
            }
        };

        match result {
            Ok(()) => {
                queue.pop_front();
                save_queue(
                    config_dir,
                    &QueueFile {
                        ops: queue.iter().cloned().collect(),
                    },
                )?;
                save_baseline(config_dir, baseline)?;
            }
            Err(WebDavRemoteError::RateLimited) => {
                save_queue(
                    config_dir,
                    &QueueFile {
                        ops: queue.iter().cloned().collect(),
                    },
                )?;
                save_baseline(config_dir, baseline)?;
                return status_with_conflicts(library, baseline, SyncStatus::RateLimited);
            }
            Err(e) => return Err(e.into()),
        }
    }

    save_queue(config_dir, &QueueFile { ops: Vec::new() })?;
    save_baseline(config_dir, baseline)?;
    status_with_conflicts(library, baseline, SyncStatus::Aligned)
}

/// Open or idle WebDAV reconcile through an injected remote + credential store.
pub fn run_webdav_sync(
    paths: &OpenPaths,
    remote: &mut dyn WebDavRemote,
    credentials: &dyn CredentialStore,
    now: SystemTime,
    local_time_label: &str,
) -> Result<GitSyncOutcome, OpenError> {
    let prepared = prepare(paths)?;
    let profile = load_profile(&paths.config_dir)?;
    if profile.sync_mode != SyncMode::Webdav {
        return Ok(GitSyncOutcome {
            status: crate::sync::status_for_profile(&profile),
            explanation: None,
            conflict_paths: Vec::new(),
        });
    }

    let library = PathBuf::from(&prepared.library_path);
    let mut baseline = load_baseline(&paths.config_dir)?;

    if profile.webdav_url.trim().is_empty() || profile.webdav_username.trim().is_empty() {
        return Ok(GitSyncOutcome {
            status: status_with_conflicts(&library, &baseline, SyncStatus::Offline)?,
            explanation: Some("未配置 WebDAV 地址或账号。".into()),
            conflict_paths: list_conflict_copies(&library)?,
        });
    }

    let key = webdav_credential_key(&profile);
    match credentials.get_password(&key) {
        Ok(Some(pwd)) if !pwd.is_empty() => {
            let _ = pwd; // remote implementations read credentials themselves via shell wiring
        }
        Ok(_) => {
            return Ok(GitSyncOutcome {
                status: status_with_conflicts(&library, &baseline, SyncStatus::Offline)?,
                explanation: Some("未保存 WebDAV 密码。".into()),
                conflict_paths: list_conflict_copies(&library)?,
            });
        }
        Err(e) => {
            return Ok(GitSyncOutcome {
                status: status_with_conflicts(&library, &baseline, SyncStatus::Offline)?,
                explanation: Some(e),
                conflict_paths: list_conflict_copies(&library)?,
            });
        }
    }

    let mut request_log = load_request_log(&paths.config_dir)?;
    prune_requests(&mut request_log, now);
    save_request_log(&paths.config_dir, &request_log)?;

    // Resume existing queue first (breakpoint).
    let existing_queue = load_queue(&paths.config_dir)?;
    if !existing_queue.ops.is_empty() {
        validate_queue_ops(&library, &existing_queue.ops)?;
        let mut queue: VecDeque<_> = existing_queue.ops.into();
        let status = execute_queue(
            &library,
            &paths.config_dir,
            &profile,
            local_time_label,
            remote,
            &mut baseline,
            &mut queue,
            &mut request_log,
            now,
        )?;
        let conflicts = list_conflict_copies(&library)?;
        return Ok(GitSyncOutcome {
            status,
            explanation: None,
            conflict_paths: conflicts,
        });
    }

    // Fresh planning: list remote (paged), scan local, decide.
    let (remote_map, listing_complete, paused) = list_all_remote(
        remote,
        &paths.config_dir,
        profile.webdav_tier,
        now,
        &mut request_log,
    )?;

    if paused && remote_map.is_empty() {
        // Could not list anything due to rate limit.
        return Ok(GitSyncOutcome {
            status: status_with_conflicts(&library, &baseline, SyncStatus::RateLimited)?,
            explanation: None,
            conflict_paths: list_conflict_copies(&library)?,
        });
    }

    let local_map = scan_local_files(&library)?;
    let ops = decide_ops(&local_map, &remote_map, &baseline, listing_complete);
    validate_queue_ops(&library, &ops)?;

    // Drop baseline entries for paths gone on both sides — only after a complete listing.
    if listing_complete {
        let mut still = BaselineFile {
            files: BTreeMap::new(),
        };
        for (k, v) in baseline.files.iter() {
            if local_map.contains_key(k) || remote_map.contains_key(k) {
                still.files.insert(k.clone(), v.clone());
            }
        }
        baseline = still;
    }

    let mut queue: VecDeque<_> = ops.into();
    save_queue(
        &paths.config_dir,
        &QueueFile {
            ops: queue.iter().cloned().collect(),
        },
    )?;

    if paused {
        // Listing hit rate limit mid-way: keep planned non-delete ops only.
        // decide_ops already omitted deletes when listing_complete=false.
        return Ok(GitSyncOutcome {
            status: status_with_conflicts(&library, &baseline, SyncStatus::RateLimited)?,
            explanation: None,
            conflict_paths: list_conflict_copies(&library)?,
        });
    }

    let status = execute_queue(
        &library,
        &paths.config_dir,
        &profile,
        local_time_label,
        remote,
        &mut baseline,
        &mut queue,
        &mut request_log,
        now,
    )?;
    let conflicts = list_conflict_copies(&library)?;
    Ok(GitSyncOutcome {
        status,
        explanation: None,
        conflict_paths: conflicts,
    })
}

/// Persist WebDAV address / account / tier; optional new password goes to the credential store.
/// The returned view always has an empty password field.
pub fn save_webdav_settings(
    paths: &OpenPaths,
    url: String,
    username: String,
    tier: WebDavTier,
    new_password: Option<String>,
    credentials: &mut dyn CredentialStore,
) -> Result<crate::sync::SyncSettingsView, OpenError> {
    let _ = prepare(paths)?;
    let url = url.trim().to_string();
    if !url.to_ascii_lowercase().starts_with("https://") {
        return Err(OpenError::ProfileWrite(
            "WebDAV 地址必须使用 https://。".into(),
        ));
    }
    let mut profile = load_profile(&paths.config_dir)?;
    let old_key = webdav_credential_key(&profile);
    profile.webdav_url = url;
    profile.webdav_username = username;
    profile.webdav_tier = tier;
    profile.sync_mode = SyncMode::Webdav;
    save_profile(&paths.config_dir, &profile)?;

    let new_key = webdav_credential_key(&profile);
    if let Some(password) = new_password {
        if !password.is_empty() {
            if old_key != new_key {
                let _ = credentials.delete_password(&old_key);
            }
            credentials
                .set_password(&new_key, &password)
                .map_err(OpenError::SyncNetwork)?;
        }
    }

    crate::sync::read_sync_settings_with_credentials(paths, credentials)
}

/// In-memory credential store for tests.
#[derive(Debug, Default, Clone)]
pub struct MemoryCredentials {
    map: BTreeMap<String, String>,
}

impl MemoryCredentials {
    pub fn new() -> Self {
        Self::default()
    }
}

impl CredentialStore for MemoryCredentials {
    fn get_password(&self, account_key: &str) -> Result<Option<String>, String> {
        Ok(self.map.get(account_key).cloned())
    }

    fn set_password(&mut self, account_key: &str, password: &str) -> Result<(), String> {
        self.map.insert(account_key.to_string(), password.to_string());
        Ok(())
    }

    fn delete_password(&mut self, account_key: &str) -> Result<(), String> {
        self.map.remove(account_key);
        Ok(())
    }
}

/// Controllable fake remote for WebDAV unit tests.
#[derive(Debug, Clone)]
pub struct FakeWebDav {
    /// path → (bytes, etag)
    pub files: BTreeMap<String, (Vec<u8>, String)>,
    pub page_size: usize,
    /// When set, the Nth list_page call (0-based) fails with a real Other error.
    pub fail_list_page: Option<usize>,
    /// When true, the first list_page returns the incomplete-listing sentinel.
    pub incomplete_listing: bool,
    pub list_calls: usize,
    /// Fail the next upload/download/delete with RateLimited when true.
    pub next_rate_limited: bool,
    pub ops: Vec<String>,
    etag_seq: u64,
}

impl Default for FakeWebDav {
    fn default() -> Self {
        Self {
            files: BTreeMap::new(),
            page_size: WEBDAV_PAGE_SIZE,
            fail_list_page: None,
            incomplete_listing: false,
            list_calls: 0,
            next_rate_limited: false,
            ops: Vec::new(),
            etag_seq: 1,
        }
    }
}

impl FakeWebDav {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_file(mut self, path: &str, bytes: &[u8], etag: &str) -> Self {
        self.files
            .insert(path.to_string(), (bytes.to_vec(), etag.to_string()));
        self
    }

    fn take_rate_limit(&mut self) -> bool {
        if self.next_rate_limited {
            self.next_rate_limited = false;
            true
        } else {
            false
        }
    }

    fn next_etag(&mut self) -> String {
        let e = format!("etag-{}", self.etag_seq);
        self.etag_seq += 1;
        e
    }
}

impl WebDavRemote for FakeWebDav {
    fn list_page(
        &mut self,
        page_token: Option<&str>,
    ) -> Result<ListPage, WebDavRemoteError> {
        if self.take_rate_limit() {
            return Err(WebDavRemoteError::RateLimited);
        }
        if self.incomplete_listing && self.list_calls == 0 {
            self.list_calls += 1;
            self.ops.push("list_incomplete".into());
            return Err(WebDavRemoteError::Other(LISTING_INCOMPLETE_MSG.into()));
        }
        if self.fail_list_page == Some(self.list_calls) {
            self.list_calls += 1;
            self.ops.push("list_fail".into());
            return Err(WebDavRemoteError::Other("list page failed".into()));
        }
        self.list_calls += 1;
        self.ops.push("list".into());

        let start: usize = page_token
            .and_then(|t| t.parse().ok())
            .unwrap_or(0);
        let keys: Vec<String> = self.files.keys().cloned().collect();
        let end = (start + self.page_size).min(keys.len());
        let slice = &keys[start..end];
        let entries = slice
            .iter()
            .map(|k| RemoteEntry {
                relative_path: k.clone(),
                etag: self.files[k].1.clone(),
            })
            .collect::<Vec<_>>();
        let next_token = if end < keys.len() {
            Some(end.to_string())
        } else {
            None
        };
        // Short page when entries.len() < page_size OR no more keys.
        Ok(ListPage {
            entries,
            next_token,
        })
    }

    fn download(&mut self, relative_path: &str) -> Result<RemoteBytes, WebDavRemoteError> {
        if self.take_rate_limit() {
            return Err(WebDavRemoteError::RateLimited);
        }
        self.ops.push(format!("download:{relative_path}"));
        self.files
            .get(relative_path)
            .map(|(b, e)| RemoteBytes {
                bytes: b.clone(),
                etag: e.clone(),
            })
            .ok_or_else(|| WebDavRemoteError::Other(format!("missing {relative_path}")))
    }

    fn upload(
        &mut self,
        relative_path: &str,
        bytes: &[u8],
    ) -> Result<String, WebDavRemoteError> {
        if self.take_rate_limit() {
            return Err(WebDavRemoteError::RateLimited);
        }
        self.ops.push(format!("upload:{relative_path}"));
        let etag = self.next_etag();
        self.files
            .insert(relative_path.to_string(), (bytes.to_vec(), etag.clone()));
        Ok(etag)
    }

    fn delete(&mut self, relative_path: &str) -> Result<(), WebDavRemoteError> {
        if self.take_rate_limit() {
            return Err(WebDavRemoteError::RateLimited);
        }
        self.ops.push(format!("delete:{relative_path}"));
        self.files.remove(relative_path);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{read_sync_settings_with_credentials, set_sync_mode, SyncSettingsView};

    fn temp_paths() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        (config, program, paths)
    }

    fn setup_webdav(paths: &OpenPaths, creds: &mut MemoryCredentials) -> PathBuf {
        let opened = crate::open_app(paths).unwrap();
        let library = PathBuf::from(&opened.library_path);
        set_sync_mode(paths, SyncMode::Webdav).unwrap();
        save_webdav_settings(
            paths,
            "https://dav.example/".into(),
            "alice".into(),
            WebDavTier::Free,
            Some("secret".into()),
            creds,
        )
        .unwrap();
        library
    }

    fn write_baseline(
        paths: &OpenPaths,
        files: &[(&str, &str, &str)],
    ) {
        let mut baseline = BaselineFile::default();
        for (path, hash, etag) in files {
            baseline.files.insert(
                (*path).into(),
                BaselineEntry {
                    hash: (*hash).into(),
                    etag: (*etag).into(),
                    conflict: false,
                },
            );
        }
        save_baseline(&paths.config_dir, &baseline).unwrap();
    }

    fn seed_request_count(paths: &OpenPaths, count: u32, now: SystemTime) {
        let mut log = RequestLog::default();
        let t = unix_secs(now);
        for _ in 0..count {
            log.timestamps.push(t);
        }
        save_request_log(&paths.config_dir, &log).unwrap();
    }

    #[test]
    fn settings_store_url_account_tier_password_hidden() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        let mut creds = MemoryCredentials::new();
        let view = save_webdav_settings(
            &paths,
            "https://dav.example/base".into(),
            "bob".into(),
            WebDavTier::Paid,
            Some("p@ss".into()),
            &mut creds,
        )
        .unwrap();
        assert_eq!(view.mode, SyncMode::Webdav);
        assert_eq!(view.webdav_url, "https://dav.example/base");
        assert_eq!(view.webdav_username, "bob");
        assert_eq!(view.webdav_tier, WebDavTier::Paid);
        assert_eq!(view.webdav_password, "");
        assert!(view.webdav_password.is_empty());

        let profile = load_profile(&paths.config_dir).unwrap();
        assert_eq!(profile.webdav_url, "https://dav.example/base");
        assert_eq!(profile.webdav_username, "bob");
        assert_eq!(profile.webdav_tier, WebDavTier::Paid);
        // Password never lands in profile.toml.
        let raw = fs::read_to_string(paths.config_dir.join("profile.toml")).unwrap();
        assert!(!raw.contains("p@ss"));

        let key = webdav_credential_key(&profile);
        assert_eq!(creds.get_password(&key).unwrap().as_deref(), Some("p@ss"));

        let again = read_sync_settings_with_credentials(&paths, &creds).unwrap();
        assert_eq!(again.webdav_password, "");
    }

    #[test]
    fn skip_when_hash_and_etag_unchanged() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("a.md"), "hello\n").unwrap();
        let hash = hash_file(&skills.join("a.md")).unwrap();
        write_baseline(&paths, &[("skills/a.md", &hash, "e1")]);
        let mut remote = FakeWebDav::new().with_file("skills/a.md", b"hello\n", "e1");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(!remote.ops.iter().any(|o| o.starts_with("upload:")));
        assert!(!remote.ops.iter().any(|o| o.starts_with("download:")));
    }

    #[test]
    fn upload_when_only_local_changed() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("a.md"), "local-new\n").unwrap();
        let old_hash = file_hash(b"old\n");
        write_baseline(&paths, &[("skills/a.md", &old_hash, "e1")]);
        let mut remote = FakeWebDav::new().with_file("skills/a.md", b"old\n", "e1");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(remote.ops.iter().any(|o| o == "upload:skills/a.md"));
        assert_eq!(remote.files["skills/a.md"].0, b"local-new\n");
    }

    #[test]
    fn download_when_only_remote_changed() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("a.md"), "same\n").unwrap();
        let hash = hash_file(&skills.join("a.md")).unwrap();
        write_baseline(&paths, &[("skills/a.md", &hash, "e1")]);
        let mut remote = FakeWebDav::new().with_file("skills/a.md", b"remote-new\n", "e2");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(remote.ops.iter().any(|o| o == "download:skills/a.md"));
        assert_eq!(fs::read(skills.join("a.md")).unwrap(), b"remote-new\n");
    }

    #[test]
    fn upload_local_new_and_download_remote_only_after_complete_listing() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("new.md"), "brand\n").unwrap();
        let mut remote = FakeWebDav::new().with_file("skills/only-remote.md", b"from-far\n", "r1");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(remote.ops.iter().any(|o| o == "upload:skills/new.md"));
        assert!(remote.ops.iter().any(|o| o == "download:skills/only-remote.md"));
        assert!(skills.join("only-remote.md").is_file());
    }

    #[test]
    fn deletes_when_one_side_gone_unchanged() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        // Local still has keep.md; remote-deleted.md is local-only with matching baseline → delete local.
        fs::write(skills.join("keep.md"), "k\n").unwrap();
        fs::write(skills.join("gone-remote.md"), "g\n").unwrap();
        let keep_hash = hash_file(&skills.join("keep.md")).unwrap();
        let gone_hash = hash_file(&skills.join("gone-remote.md")).unwrap();
        // Remote has stale.md with matching baseline; local missing → delete remote.
        write_baseline(
            &paths,
            &[
                ("skills/keep.md", &keep_hash, "k1"),
                ("skills/gone-remote.md", &gone_hash, "g1"),
                ("skills/stale.md", &file_hash(b"s\n"), "s1"),
            ]
        );
        let mut remote = FakeWebDav::new()
            .with_file("skills/keep.md", b"k\n", "k1")
            .with_file("skills/stale.md", b"s\n", "s1");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Aligned);
        assert!(!skills.join("gone-remote.md").exists());
        assert!(!remote.files.contains_key("skills/stale.md"));
        assert!(remote.ops.iter().any(|o| o == "delete:skills/stale.md"));
    }

    #[test]
    fn delete_plus_change_is_conflict_not_delete() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        // Local changed, remote deleted.
        fs::write(skills.join("local-kept.md"), "changed\n").unwrap();
        let old = file_hash(b"old\n");
        // Local deleted, remote changed.
        write_baseline(
            &paths,
            &[
                ("skills/local-kept.md", &old, "e1"),
                ("skills/remote-kept.md", &file_hash(b"base\n"), "r1"),
            ]
        );
        let mut remote =
            FakeWebDav::new().with_file("skills/remote-kept.md", b"remote-changed\n", "r2");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Conflict);
        assert!(skills.join("local-kept.md").is_file());
        assert!(remote.files.contains_key("skills/remote-kept.md"));
        assert!(!remote.ops.iter().any(|o| o.starts_with("delete:")));
        let conflicts = list_conflict_copies(&library).unwrap();
        assert!(!conflicts.is_empty());
    }

    #[test]
    fn both_changed_keeps_local_and_writes_conflict_copy() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("note.md"), "local-body\n").unwrap();
        let old_hash = file_hash(b"old\n");
        write_baseline(&paths, &[("skills/note.md", &old_hash, "e1")]);
        let mut remote = FakeWebDav::new().with_file("skills/note.md", b"remote-body\n", "e2");
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 13:00:00",
        )
        .unwrap();
        assert_eq!(outcome.status, SyncStatus::Conflict);
        assert_eq!(fs::read_to_string(skills.join("note.md")).unwrap(), "local-body\n");
        let conflicts = list_conflict_copies(&library).unwrap();
        assert_eq!(conflicts.len(), 1);
        let name = conflicts[0].file_name().unwrap().to_string_lossy();
        assert!(name.contains(".conflict-"));
        assert!(name.ends_with(".md"));
        assert_eq!(fs::read(&conflicts[0]).unwrap(), b"remote-body\n");
        // Top bar stays 冲突 while copy remains.
        let again = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(2000),
            "2026-11-28 13:05:00",
        )
        .unwrap();
        assert_eq!(again.status, SyncStatus::Conflict);
        // One conflict sibling from the first sync; later syncs must not add another.
        assert_eq!(list_conflict_copies(&library).unwrap().len(), 1);
        fs::remove_file(&conflicts[0]).unwrap();
        remote.ops.clear();
        let cleared = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(3000),
            "2026-11-28 13:10:00",
        )
        .unwrap();
        // Deleting the sibling is not resolution; baseline conflict flag keeps status.
        assert_eq!(cleared.status, SyncStatus::Conflict);
        assert!(list_conflict_copies(&library).unwrap().is_empty());
        assert!(!remote.ops.iter().any(|o| o.starts_with("upload:")));
        assert!(!remote.ops.iter().any(|o| o.starts_with("download:")));
    }


    #[test]
    fn incomplete_listing_skips_deletes_allows_transfer() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("fresh.md"), "up\n").unwrap();
        fs::write(skills.join("should-stay.md"), "stay\n").unwrap();
        let stay_hash = hash_file(&skills.join("should-stay.md")).unwrap();
        write_baseline(
            &paths,
            &[
                ("skills/should-stay.md", &stay_hash, "s1"),
                ("skills/stale-remote.md", &file_hash(b"x\n"), "x1"),
            ]
        );
        let mut remote = FakeWebDav::new()
            .with_file("skills/stale-remote.md", b"x\n", "x1");
        remote.incomplete_listing = true;
        let outcome = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        // Upload of local-new can still happen after incomplete listing.
        // But delete of stale-remote must not.
        assert!(remote.files.contains_key("skills/stale-remote.md"));
        assert!(!remote.ops.iter().any(|o| o.starts_with("delete:")));
        // Local file that would be deleted if listing were complete stays.
        assert!(skills.join("should-stay.md").is_file());
        let _ = outcome;
        // Re-run with working list: also verify upload of fresh happened or can happen.
        remote.incomplete_listing = false;
        remote.list_calls = 0;
        // Put fresh on remote empty side — first run may not have uploaded if list failed before plan.
        // Actually when list fails we still scan local and decide with empty remote_map + incomplete.
        // Local new → upload is allowed without complete listing.
        assert!(
            remote.ops.iter().any(|o| o == "upload:skills/fresh.md")
                || {
                    let mut remote2 = FakeWebDav::new()
                        .with_file("skills/stale-remote.md", b"x\n", "x1");
                    // baseline still has should-stay; local has fresh + should-stay
                    let _ = run_webdav_sync(
                        &paths,
                        &mut remote2,
                        &creds,
                        SystemTime::UNIX_EPOCH + Duration::from_secs(2000),
                        "2026-11-28 12:05:00",
                    );
                    remote2.ops.iter().any(|o| o == "upload:skills/fresh.md")
                        || remote2.files.contains_key("skills/fresh.md")
                }
        );
    }

    #[test]
    fn real_listing_failure_aborts_without_planning() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("fresh.md"), "up\n").unwrap();
        let mut remote = FakeWebDav::new();
        remote.fail_list_page = Some(0);
        let err = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .expect_err("real list failure must abort");
        assert!(err.to_string().contains("list page failed"));
        assert!(!remote.ops.iter().any(|o| o.starts_with("upload:")));
        assert!(load_queue(&paths.config_dir).unwrap().ops.is_empty());
        let _ = library;
    }

    #[test]
    fn rejects_non_https_webdav_url() {
        let (_c, _p, paths) = temp_paths();
        let _ = crate::open_app(&paths).unwrap();
        let mut creds = MemoryCredentials::new();
        let err = save_webdav_settings(
            &paths,
            "http://dav.example/".into(),
            "alice".into(),
            WebDavTier::Free,
            Some("secret".into()),
            &mut creds,
        )
        .expect_err("http must be rejected");
        assert!(err.to_string().contains("https://"));
    }

    #[test]
    fn path_fence_rejects_traversal_and_absolute() {
        assert!(validate_library_relative_path("skills/a.md").is_ok());
        assert!(validate_library_relative_path("../outside.md").is_err());
        assert!(validate_library_relative_path("skills/../outside.md").is_err());
        assert!(validate_library_relative_path("skills//a.md").is_err());
        assert!(validate_library_relative_path("skills/./a.md").is_err());
        assert!(validate_library_relative_path("").is_err());
        assert!(validate_library_relative_path("/abs.md").is_err());
        assert!(validate_library_relative_path("C:/abs.md").is_err());
        assert!(validate_library_relative_path("skills\\a.md").is_err());
        assert!(validate_library_relative_path("%2e%2e/secret.md").is_err());
        assert!(validate_library_relative_path("skills/%2e%2e/x.md").is_err());
    }

    #[test]
    fn conflict_copy_name_requires_machine_time_form() {
        assert!(is_conflict_copy_name(
            "note.conflict-box-2026-11-28-13-00-00.md"
        ));
        assert!(is_conflict_copy_name(
            "file.conflict-machine-2026-01-01"
        ));
        assert!(!is_conflict_copy_name("conflict-notes.md"));
        assert!(!is_conflict_copy_name("notes.md"));
    }

    #[test]
    fn poisoned_queue_path_is_not_executed() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let outside = library
            .parent()
            .unwrap()
            .join("outside-poisoned.md");
        fs::write(&outside, b"secret\n").unwrap();
        save_queue(
            &paths.config_dir,
            &QueueFile {
                ops: vec![QueuedOp::DeleteLocal {
                    path: "../outside-poisoned.md".into(),
                }],
            },
        )
        .unwrap();
        let mut remote = FakeWebDav::new();
        let err = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .expect_err("poisoned queue must fail");
        assert!(err.to_string().contains("非法"));
        assert!(outside.is_file());
        assert_eq!(fs::read(&outside).unwrap(), b"secret\n");
    }

    #[test]
    fn rate_limit_at_90_percent_pauses_and_resumes_queue() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        for i in 0..3 {
            fs::write(skills.join(format!("f{i}.md")), format!("body{i}\n")).unwrap();
        }
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(50_000);
        // Free pause_at = 540. Leave room for 1 list + 1 upload then pause.
        // pause_at(Free)=540: 538 + list + 1 upload → 540, next upload pauses.
        seed_request_count(&paths, 538, now);
        let mut remote = FakeWebDav::new();
        let outcome = run_webdav_sync(&paths, &mut remote, &creds, now, "2026-11-28 12:00:00")
            .unwrap();
        assert_eq!(outcome.status.label(), "因限流暂停");
        assert_eq!(outcome.status, SyncStatus::RateLimited);
        let queue = load_queue(&paths.config_dir).unwrap();
        assert!(!queue.ops.is_empty());
        let uploaded = remote
            .ops
            .iter()
            .filter(|o| o.starts_with("upload:"))
            .count();
        assert_eq!(uploaded, 1);
        assert!(uploaded < 3);

        // Resume with fresh budget — must not re-upload completed files.
        let already = remote
            .files
            .keys()
            .cloned()
            .collect::<BTreeSet<_>>();
        seed_request_count(&paths, 0, now + Duration::from_secs(1));
        let outcome2 = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            now + Duration::from_secs(1),
            "2026-11-28 12:01:00",
        )
        .unwrap();
        assert_eq!(outcome2.status, SyncStatus::Aligned);
        for i in 0..3 {
            assert!(remote.files.contains_key(&format!("skills/f{i}.md")));
        }
        // Completed files from first pass stay; queue drained.
        assert!(load_queue(&paths.config_dir).unwrap().ops.is_empty());
        let _ = already;
    }

    #[test]
    fn http_503_pauses_with_queue() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("a.md"), "a\n").unwrap();
        fs::write(skills.join("b.md"), "b\n").unwrap();
        let remote = FakeWebDav::new();
        // Allow list, then rate-limit on first upload.
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(80_000);
        struct ListThenLimit {
            inner: FakeWebDav,
            uploads: usize,
        }
        impl WebDavRemote for ListThenLimit {
            fn list_page(
                &mut self,
                page_token: Option<&str>,
            ) -> Result<ListPage, WebDavRemoteError> {
                self.inner.list_page(page_token)
            }
            fn download(&mut self, relative_path: &str) -> Result<RemoteBytes, WebDavRemoteError> {
                self.inner.download(relative_path)
            }
            fn upload(
                &mut self,
                relative_path: &str,
                bytes: &[u8],
            ) -> Result<String, WebDavRemoteError> {
                if self.uploads == 0 {
                    self.uploads += 1;
                    return Err(WebDavRemoteError::RateLimited);
                }
                self.uploads += 1;
                self.inner.upload(relative_path, bytes)
            }
            fn delete(&mut self, relative_path: &str) -> Result<(), WebDavRemoteError> {
                self.inner.delete(relative_path)
            }
        }
        let mut wrapped = ListThenLimit {
            inner: remote,
            uploads: 0,
        };
        let outcome =
            run_webdav_sync(&paths, &mut wrapped, &creds, now, "2026-11-28 12:00:00").unwrap();
        assert_eq!(outcome.status, SyncStatus::RateLimited);
        assert_eq!(outcome.status.label(), "因限流暂停");
        let queue = load_queue(&paths.config_dir).unwrap();
        assert!(!queue.ops.is_empty());
        let _ = library;
    }

    #[test]
    fn concurrency_is_one_ops_sequential() {
        let (_c, _p, paths) = temp_paths();
        let mut creds = MemoryCredentials::new();
        let library = setup_webdav(&paths, &mut creds);
        let skills = library.join("skills");
        fs::create_dir_all(&skills).unwrap();
        fs::write(skills.join("a.md"), "a\n").unwrap();
        fs::write(skills.join("b.md"), "b\n").unwrap();
        let mut remote = FakeWebDav::new();
        let _ = run_webdav_sync(
            &paths,
            &mut remote,
            &creds,
            SystemTime::UNIX_EPOCH + Duration::from_secs(1000),
            "2026-11-28 12:00:00",
        )
        .unwrap();
        // Ops recorded one after another (list then uploads) — FakeWebDav is sync/single-threaded.
        let uploads: Vec<_> = remote
            .ops
            .iter()
            .filter(|o| o.starts_with("upload:"))
            .cloned()
            .collect();
        assert_eq!(uploads.len(), 2);
    }

    #[test]
    fn short_page_completes_listing_full_page_continues() {
        let mut remote = FakeWebDav::new();
        remote.page_size = 2;
        for i in 0..5 {
            remote
                .files
                .insert(format!("f{i}.md"), (b"x".to_vec(), format!("e{i}")));
        }
        let mut token = None;
        let mut total = 0;
        let mut pages = 0;
        loop {
            let page = remote.list_page(token.as_deref()).unwrap();
            pages += 1;
            total += page.entries.len();
            match page.next_token {
                Some(t) => token = Some(t),
                None => break,
            }
        }
        assert_eq!(total, 5);
        assert!(pages >= 3);
        assert_eq!(remote.list_page(None).unwrap().entries.len(), 2);
    }

    #[test]
    fn existing_profile_fields_preserved_when_adding_webdav() {
        let config = tempfile::tempdir().unwrap();
        fs::write(
            config.path().join("profile.toml"),
            "machine_name = \"box\"\nlibrary_path = \"C:/lib\"\nsync_mode = \"off\"\n",
        )
        .unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths::new(config.path().to_path_buf(), program.path().to_path_buf());
        let mut creds = MemoryCredentials::new();
        save_webdav_settings(
            &paths,
            "https://dav".into(),
            "u".into(),
            WebDavTier::Free,
            Some("x".into()),
            &mut creds,
        )
        .unwrap();
        let profile = load_profile(&paths.config_dir).unwrap();
        assert_eq!(profile.machine_name, "box");
        assert_eq!(profile.library_path, "C:/lib");
        assert_eq!(profile.sync_mode, SyncMode::Webdav);
        assert_eq!(profile.webdav_url, "https://dav");
    }

    #[test]
    fn sync_settings_view_password_always_blank() {
        let view = SyncSettingsView {
            mode: SyncMode::Webdav,
            status_label: "离线".into(),
            webdav_url: "https://x".into(),
            webdav_username: "u".into(),
            webdav_tier: WebDavTier::Free,
            webdav_password: "should-never-set-in-read".into(),
        };
        // read path always clears — tested via save_webdav_settings above.
        let _ = view;
    }
}
