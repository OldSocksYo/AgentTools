//! Real WebDAV client for the shell. Unit tests in core use FakeWebDav instead.

use agenttools_core::{
    ListPage, RemoteBytes, RemoteEntry, WebDavRemote, WebDavRemoteError, WEBDAV_PAGE_SIZE,
};
use std::collections::VecDeque;

const LISTING_INCOMPLETE_MSG: &str = "WebDAV directory listing incomplete";

pub struct HttpWebDav {
    base_url: String,
    username: String,
    password: String,
    agent: ureq::Agent,
    /// Flattened file pages produced by the first listing walk.
    cached_pages: Option<VecDeque<Vec<RemoteEntry>>>,
    listing_incomplete: bool,
    last_budget_cost: u32,
    walk_http_cost: u32,
}

impl HttpWebDav {
    pub fn new(base_url: String, username: String, password: String) -> Self {
        let base_url = base_url.trim_end_matches('/').to_string();
        // Refuse redirects (including scheme/host changes) and stay on https.
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .https_only(true)
            .build();
        Self {
            base_url,
            username,
            password,
            agent,
            cached_pages: None,
            listing_incomplete: false,
            last_budget_cost: 0,
            walk_http_cost: 0,
        }
    }

    fn auth(&self) -> String {
        let raw = format!("{}:{}", self.username, self.password);
        format!("Basic {}", base64_encode(raw.as_bytes()))
    }

    fn url_for(&self, relative: &str) -> String {
        let rel = relative.trim_start_matches('/');
        if rel.is_empty() {
            format!("{}/", self.base_url)
        } else {
            format!("{}/{}", self.base_url, rel)
        }
    }

    fn map_status(status: u16, body: &str) -> WebDavRemoteError {
        if status == 503 {
            WebDavRemoteError::RateLimited
        } else {
            WebDavRemoteError::Other(format!("HTTP {status}: {body}"))
        }
    }

    fn note_http(&mut self) {
        self.last_budget_cost = self.last_budget_cost.saturating_add(1);
        self.walk_http_cost = self.walk_http_cost.saturating_add(1);
    }

    fn begin_call(&mut self) {
        self.last_budget_cost = 0;
    }

    fn propfind_depth1(&mut self, relative_dir: &str) -> Result<Vec<PropItem>, WebDavRemoteError> {
        let url = self.url_for(relative_dir);
        let body = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>"#;
        self.note_http();
        let response = self
            .agent
            .request("PROPFIND", &url)
            .set("Authorization", &self.auth())
            .set("Depth", "1")
            .set("Content-Type", "application/xml")
            .send_string(body)
            .map_err(|e| match e {
                ureq::Error::Status(503, _) => WebDavRemoteError::RateLimited,
                ureq::Error::Status(code, resp) => {
                    let text = resp.into_string().unwrap_or_default();
                    Self::map_status(code, &text)
                }
                other => WebDavRemoteError::Other(other.to_string()),
            })?;
        let status = response.status();
        let text = response
            .into_string()
            .map_err(|e| WebDavRemoteError::Other(e.to_string()))?;
        if status == 503 {
            return Err(WebDavRemoteError::RateLimited);
        }
        if !(200..300).contains(&status) && status != 207 {
            return Err(Self::map_status(status, &text));
        }
        let items = parse_propfind(&text, &self.base_url, relative_dir)?;
        if items.len() >= WEBDAV_PAGE_SIZE {
            // Jianguoyun caps a page at 750; treat as incomplete for this folder.
            return Err(WebDavRemoteError::Other(format!(
                "WebDAV page hit {WEBDAV_PAGE_SIZE} entries under '{relative_dir}'; listing incomplete"
            )));
        }
        Ok(items)
    }

    fn walk_all_files(&mut self) -> Result<Vec<RemoteEntry>, WebDavRemoteError> {
        let mut files = Vec::new();
        let mut dirs: VecDeque<String> = VecDeque::new();
        dirs.push_back(String::new());
        while let Some(dir) = dirs.pop_front() {
            let items = match self.propfind_depth1(&dir) {
                Ok(items) => items,
                Err(WebDavRemoteError::Other(msg)) if msg.contains("listing incomplete") => {
                    self.listing_incomplete = true;
                    // Keep what we have; caller will see short/final page without full coverage.
                    break;
                }
                Err(e) => return Err(e),
            };
            for item in items {
                if item.is_collection {
                    if item.relative_path.is_empty() || item.relative_path == dir {
                        continue;
                    }
                    dirs.push_back(item.relative_path);
                } else if !item.relative_path.is_empty() {
                    files.push(RemoteEntry {
                        relative_path: item.relative_path,
                        etag: item.etag,
                    });
                }
            }
        }
        files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        Ok(files)
    }

    fn ensure_pages(&mut self) -> Result<(), WebDavRemoteError> {
        if self.cached_pages.is_some() {
            return Ok(());
        }
        self.walk_http_cost = 0;
        let files = self.walk_all_files()?;
        let mut pages: VecDeque<Vec<RemoteEntry>> = VecDeque::new();
        let mut i = 0;
        while i < files.len() {
            let end = (i + WEBDAV_PAGE_SIZE).min(files.len());
            pages.push_back(files[i..end].to_vec());
            i = end;
        }
        if pages.is_empty() {
            pages.push_back(Vec::new());
        }
        self.cached_pages = Some(pages);
        Ok(())
    }
}

struct PropItem {
    relative_path: String,
    etag: String,
    is_collection: bool,
}

fn parse_propfind(
    xml: &str,
    base_url: &str,
    request_dir: &str,
) -> Result<Vec<PropItem>, WebDavRemoteError> {
    let mut items = Vec::new();
    let lower = xml.to_ascii_lowercase();
    let mut search_from = 0;
    while let Some(resp_rel) = lower[search_from..].find("<d:response") {
        let start = search_from + resp_rel;
        let end = lower[start..]
            .find("</d:response>")
            .map(|i| start + i + "</d:response>".len())
            .unwrap_or(xml.len());
        let chunk = &xml[start..end];
        let chunk_lower = chunk.to_ascii_lowercase();
        let href = extract_tag(chunk, &chunk_lower, "href").unwrap_or_default();
        let etag = extract_tag(chunk, &chunk_lower, "getetag")
            .unwrap_or_default()
            .trim()
            .trim_matches('"')
            .to_string();
        let is_collection = chunk_lower.contains("<d:collection")
            || chunk_lower.contains("<collection");
        let relative = href_to_relative(&href, base_url, request_dir)?;
        items.push(PropItem {
            relative_path: relative,
            etag,
            is_collection,
        });
        search_from = end;
    }
    Ok(items)
}

fn extract_tag(chunk: &str, chunk_lower: &str, local_name: &str) -> Option<String> {
    let patterns = [
        format!("<d:{local_name}"),
        format!("<{local_name}"),
        format!(":{}", local_name),
    ];
    for pat in &patterns {
        if let Some(idx) = chunk_lower.find(pat) {
            let after = &chunk[idx..];
            let after_lower = &chunk_lower[idx..];
            let gt = after_lower.find('>')?;
            if after_lower[..gt].ends_with('/') {
                return Some(String::new());
            }
            let content_start = gt + 1;
            let close_pat = format!("</");
            let rest_lower = &after_lower[content_start..];
            let close = rest_lower.find(&close_pat)?;
            return Some(after[content_start..content_start + close].to_string());
        }
    }
    None
}

fn from_hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode_path(input: &str) -> String {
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

fn validate_relative_path(path: &str) -> Result<(), WebDavRemoteError> {
    if path.is_empty() {
        return Ok(());
    }
    if path.contains('\\')
        || path.starts_with('/')
        || path.starts_with("//")
        || path.starts_with("\\\\")
    {
        return Err(WebDavRemoteError::Other(format!(
            "非法 WebDAV 路径，已拒绝：{path}"
        )));
    }
    let bytes = path.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return Err(WebDavRemoteError::Other(format!(
            "非法 WebDAV 路径，已拒绝：{path}"
        )));
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(WebDavRemoteError::Other(format!(
                "非法 WebDAV 路径，已拒绝：{path}"
            )));
        }
    }
    Ok(())
}

fn href_to_relative(
    href: &str,
    base_url: &str,
    _request_dir: &str,
) -> Result<String, WebDavRemoteError> {
    let href = href.trim();
    let decoded = percent_decode_path(href);
    let base = base_url.trim_end_matches('/');
    let relative = if let Some(rest) = decoded.strip_prefix(base) {
        rest.trim_start_matches('/').trim_end_matches('/').to_string()
    } else if let Some(idx) = decoded.find("://") {
        // Absolute URL on same host: take path after /dav/ or last segment path.
        if let Some(path_start) = decoded[idx + 3..].find('/') {
            let path = &decoded[idx + 3 + path_start..];
            if let Some(rest) = path.strip_prefix("/dav/") {
                rest.trim_end_matches('/').to_string()
            } else {
                path.trim_start_matches('/').trim_end_matches('/').to_string()
            }
        } else {
            String::new()
        }
    } else {
        decoded
            .trim_start_matches('/')
            .trim_end_matches('/')
            .to_string()
    };
    validate_relative_path(&relative)?;
    Ok(relative)
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

impl WebDavRemote for HttpWebDav {
    fn list_page(
        &mut self,
        page_token: Option<&str>,
    ) -> Result<ListPage, WebDavRemoteError> {
        self.begin_call();
        if page_token == Some("incomplete") {
            return Err(WebDavRemoteError::Other(LISTING_INCOMPLETE_MSG.into()));
        }
        let first_walk = self.cached_pages.is_none();
        self.ensure_pages()?;
        if first_walk {
            // Charge every PROPFIND performed while building the page cache.
            self.last_budget_cost = self.walk_http_cost;
        }
        let pages = self.cached_pages.as_mut().unwrap();
        let index: usize = page_token.and_then(|t| t.parse().ok()).unwrap_or(0);
        if index >= pages.len() {
            return Ok(ListPage {
                entries: Vec::new(),
                next_token: None,
            });
        }
        let entries = pages[index].clone();
        let next_token = if index + 1 < pages.len() {
            Some((index + 1).to_string())
        } else if self.listing_incomplete {
            // Partial walk: force a follow-up page failure so deletes stay disabled.
            Some("incomplete".into())
        } else {
            None
        };
        Ok(ListPage {
            entries,
            next_token,
        })
    }

    fn download(&mut self, relative_path: &str) -> Result<RemoteBytes, WebDavRemoteError> {
        self.begin_call();
        let url = self.url_for(relative_path);
        self.note_http();
        let response = self
            .agent
            .get(&url)
            .set("Authorization", &self.auth())
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(503, _) => WebDavRemoteError::RateLimited,
                ureq::Error::Status(code, resp) => {
                    let text = resp.into_string().unwrap_or_default();
                    Self::map_status(code, &text)
                }
                other => WebDavRemoteError::Other(other.to_string()),
            })?;
        let status = response.status();
        if status == 503 {
            return Err(WebDavRemoteError::RateLimited);
        }
        let etag = response
            .header("etag")
            .unwrap_or("")
            .trim()
            .trim_matches('"')
            .to_string();
        let mut bytes = Vec::new();
        response
            .into_reader()
            .read_to_end(&mut bytes)
            .map_err(|e| WebDavRemoteError::Other(e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(Self::map_status(
                status,
                &String::from_utf8_lossy(&bytes),
            ));
        }
        Ok(RemoteBytes { bytes, etag })
    }

    fn upload(
        &mut self,
        relative_path: &str,
        bytes: &[u8],
    ) -> Result<String, WebDavRemoteError> {
        self.begin_call();
        // Ensure parent collections exist (best-effort MKCOL).
        if let Some(parent) = std::path::Path::new(relative_path).parent() {
            let parent = parent.to_string_lossy().replace('\\', "/");
            if !parent.is_empty() && parent != "." {
                self.mkcol_recursive(&parent)?;
            }
        }
        let url = self.url_for(relative_path);
        self.note_http();
        let response = self
            .agent
            .request("PUT", &url)
            .set("Authorization", &self.auth())
            .set("Content-Type", "application/octet-stream")
            .send_bytes(bytes)
            .map_err(|e| match e {
                ureq::Error::Status(503, _) => WebDavRemoteError::RateLimited,
                ureq::Error::Status(code, resp) => {
                    let text = resp.into_string().unwrap_or_default();
                    Self::map_status(code, &text)
                }
                other => WebDavRemoteError::Other(other.to_string()),
            })?;
        let status = response.status();
        if status == 503 {
            return Err(WebDavRemoteError::RateLimited);
        }
        if !(200..300).contains(&status) {
            let text = response.into_string().unwrap_or_default();
            return Err(Self::map_status(status, &text));
        }
        let etag = response
            .header("etag")
            .unwrap_or("")
            .trim()
            .trim_matches('"')
            .to_string();
        let etag = if etag.is_empty() {
            format!("put-{}", bytes.len())
        } else {
            etag
        };
        Ok(etag)
    }

    fn delete(&mut self, relative_path: &str) -> Result<(), WebDavRemoteError> {
        self.begin_call();
        let url = self.url_for(relative_path);
        self.note_http();
        let response = self
            .agent
            .request("DELETE", &url)
            .set("Authorization", &self.auth())
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(503, _) => WebDavRemoteError::RateLimited,
                ureq::Error::Status(code, resp) => {
                    let text = resp.into_string().unwrap_or_default();
                    Self::map_status(code, &text)
                }
                other => WebDavRemoteError::Other(other.to_string()),
            })?;
        let status = response.status();
        if status == 503 {
            return Err(WebDavRemoteError::RateLimited);
        }
        if !(200..300).contains(&status) && status != 404 {
            let text = response.into_string().unwrap_or_default();
            return Err(Self::map_status(status, &text));
        }
        Ok(())
    }

    fn last_budget_cost(&self) -> u32 {
        self.last_budget_cost
    }
}

impl HttpWebDav {
    fn mkcol_recursive(&mut self, relative_dir: &str) -> Result<(), WebDavRemoteError> {
        let parts: Vec<&str> = relative_dir
            .split('/')
            .filter(|p| !p.is_empty())
            .collect();
        let mut built = String::new();
        for part in parts {
            if !built.is_empty() {
                built.push('/');
            }
            built.push_str(part);
            let url = self.url_for(&built);
            self.note_http();
            let _ = self
                .agent
                .request("MKCOL", &url)
                .set("Authorization", &self.auth())
                .call();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn href_percent_decode_and_path_fence() {
        let base = "https://dav.example/dav";
        assert_eq!(
            href_to_relative("https://dav.example/dav/skills/a%20b.md", base, "").unwrap(),
            "skills/a b.md"
        );
        assert_eq!(
            href_to_relative("https://dav.example/dav/skills/%E4%B8%AD.md", base, "").unwrap(),
            "skills/中.md"
        );
        assert!(href_to_relative(
            "https://dav.example/dav/skills/%2e%2e/secret.md",
            base,
            ""
        )
        .is_err());
        assert!(href_to_relative("/dav/../etc/passwd", base, "").is_err());
        assert!(href_to_relative("C:/windows/x", base, "").is_err());
    }
}
