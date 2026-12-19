//! Persist the main window size (and position) in the machine config directory.
//!
//! Stored next to `profile.toml` under `%APPDATA%\AgentTools\`, never in the
//! skill library. Invalid or off-screen values are ignored so the next launch
//! falls back to the default size in `tauri.conf.json`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::Duration;
use tauri::{LogicalSize, PhysicalPosition, WebviewWindow};

use crate::portable;

const FILE_NAME: &str = "window-state.json";
/// Matches `minWidth` / `minHeight` in `tauri.conf.json`.
const MIN_WIDTH: f64 = 720.0;
const MIN_HEIGHT: f64 = 520.0;
const MAX_DIM: f64 = 10_000.0;
/// Title-bar sized overlap so a restored window stays reachable.
const MIN_VISIBLE_X: i32 = 80;
const MIN_VISIBLE_Y: i32 = 32;

/// Ignore resize/move events that fire while the window is first created,
/// otherwise the default size would overwrite the saved state before restore.
static PERSIST_ENABLED: AtomicBool = AtomicBool::new(false);
static SAVE_GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn enable_persist() {
    PERSIST_ENABLED.store(true, Ordering::SeqCst);
}

/// Wait until resize/move events settle, then save. Startup default-size
/// events are overwritten by the restored size before this fires.
pub fn persist_soon(window: &WebviewWindow) {
    if !PERSIST_ENABLED.load(Ordering::SeqCst) {
        return;
    }
    let generation = SAVE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let window = window.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        if SAVE_GENERATION.load(Ordering::SeqCst) == generation {
            persist(&window);
        }
    });
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindowState {
    /// Inner width in logical pixels.
    pub width: f64,
    /// Inner height in logical pixels.
    pub height: f64,
    /// Outer left in physical pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    /// Outer top in physical pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub fn state_path(config_dir: &Path) -> PathBuf {
    config_dir.join(FILE_NAME)
}

pub fn size_is_valid(width: f64, height: f64) -> bool {
    width.is_finite()
        && height.is_finite()
        && width >= MIN_WIDTH
        && height >= MIN_HEIGHT
        && width <= MAX_DIM
        && height <= MAX_DIM
}

pub fn position_looks_sane(x: i32, y: i32) -> bool {
    // Minimized Win32 windows are often placed near (-32000, -32000).
    x > -10_000 && y > -10_000 && x < 30_000 && y < 30_000
}

pub fn rect_visible_on_monitors(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    monitors: &[MonitorRect],
) -> bool {
    if width <= 0 || height <= 0 || monitors.is_empty() {
        return false;
    }
    monitors.iter().any(|monitor| {
        let overlap_x = overlap_len(x, width, monitor.x, monitor.width);
        let overlap_y = overlap_len(y, height, monitor.y, monitor.height);
        overlap_x >= MIN_VISIBLE_X && overlap_y >= MIN_VISIBLE_Y
    })
}

fn overlap_len(a_start: i32, a_len: i32, b_start: i32, b_len: i32) -> i32 {
    let a_end = a_start.saturating_add(a_len);
    let b_end = b_start.saturating_add(b_len);
    (a_end.min(b_end) - a_start.max(b_start)).max(0)
}

pub fn read_state(config_dir: &Path) -> Option<WindowState> {
    let text = fs::read_to_string(state_path(config_dir)).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn write_state(config_dir: &Path, state: &WindowState) -> Result<(), String> {
    if !size_is_valid(state.width, state.height) {
        return Ok(());
    }
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(state_path(config_dir), text).map_err(|e| e.to_string())
}

pub fn capture_state(
    minimized: bool,
    maximized: bool,
    scale: f64,
    inner_width: u32,
    inner_height: u32,
    outer_x: i32,
    outer_y: i32,
    previous: Option<&WindowState>,
) -> Option<WindowState> {
    if minimized || !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let width = inner_width as f64 / scale;
    let height = inner_height as f64 / scale;
    if maximized {
        let (width, height) = previous
            .filter(|state| size_is_valid(state.width, state.height))
            .map(|state| (state.width, state.height))
            .unwrap_or((width, height));
        if !size_is_valid(width, height) {
            return None;
        }
        let (x, y) = previous
            .and_then(|state| match (state.x, state.y) {
                (Some(x), Some(y)) if position_looks_sane(x, y) => Some((Some(x), Some(y))),
                _ => None,
            })
            .unwrap_or_else(|| {
                if position_looks_sane(outer_x, outer_y) {
                    (Some(outer_x), Some(outer_y))
                } else {
                    (None, None)
                }
            });
        return Some(WindowState {
            width,
            height,
            x,
            y,
            maximized: true,
        });
    }
    if !size_is_valid(width, height) {
        return None;
    }
    let (x, y) = if position_looks_sane(outer_x, outer_y) {
        (Some(outer_x), Some(outer_y))
    } else {
        (None, None)
    };
    Some(WindowState {
        width,
        height,
        x,
        y,
        maximized: false,
    })
}

fn config_dir() -> Option<PathBuf> {
    portable::machine_config_dir().ok()
}

fn monitor_rects(window: &WebviewWindow) -> Vec<MonitorRect> {
    window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            MonitorRect {
                x: position.x,
                y: position.y,
                width: size.width as i32,
                height: size.height as i32,
            }
        })
        .collect()
}

/// Apply a previously saved size when it is still usable.
pub fn restore(window: &WebviewWindow) {
    let Some(dir) = config_dir() else {
        return;
    };
    let Some(state) = read_state(&dir) else {
        return;
    };
    if size_is_valid(state.width, state.height) {
        let _ = window.set_size(LogicalSize::new(state.width, state.height));
    }
    if let (Some(x), Some(y)) = (state.x, state.y) {
        if position_looks_sane(x, y) {
            let scale = window.scale_factor().unwrap_or(1.0);
            let width = (state.width * scale).round() as i32;
            let height = (state.height * scale).round() as i32;
            if rect_visible_on_monitors(x, y, width, height, &monitor_rects(window)) {
                let _ = window.set_position(PhysicalPosition::new(x, y));
            }
        }
    }
    if state.maximized {
        let _ = window.maximize();
    }
}

/// Write the current size unless the window is minimized or the size is bogus.
pub fn persist(window: &WebviewWindow) {
    if !PERSIST_ENABLED.load(Ordering::SeqCst) {
        return;
    }
    let Some(dir) = config_dir() else {
        return;
    };
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    let Ok(inner) = window.inner_size() else {
        return;
    };
    let Ok(outer) = window.outer_position() else {
        return;
    };
    let previous = read_state(&dir);
    let Some(state) = capture_state(
        false,
        window.is_maximized().unwrap_or(false),
        scale,
        inner.width,
        inner.height,
        outer.x,
        outer.y,
        previous.as_ref(),
    ) else {
        return;
    };
    let _ = write_state(&dir, &state);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_too_small_or_huge_sizes() {
        assert!(!size_is_valid(719.0, 800.0));
        assert!(!size_is_valid(1280.0, 519.0));
        assert!(!size_is_valid(20_000.0, 800.0));
        assert!(!size_is_valid(f64::NAN, 800.0));
        assert!(size_is_valid(1280.0, 800.0));
        assert!(size_is_valid(720.0, 520.0));
    }

    #[test]
    fn ignores_minimized_or_offscreen_placeholders() {
        assert!(capture_state(true, false, 2.0, 2560, 1600, 100, 100, None).is_none());
        assert!(!position_looks_sane(-32000, -32000));
        assert!(position_looks_sane(120, 80));
    }

    #[test]
    fn keeps_normal_size_when_saving_maximized() {
        let previous = WindowState {
            width: 1280.0,
            height: 800.0,
            x: Some(40),
            y: Some(50),
            maximized: false,
        };
        let saved = capture_state(
            false,
            true,
            2.0,
            3072,
            1824,
            0,
            0,
            Some(&previous),
        )
        .unwrap();
        assert_eq!(saved.width, 1280.0);
        assert_eq!(saved.height, 800.0);
        assert_eq!(saved.x, Some(40));
        assert_eq!(saved.y, Some(50));
        assert!(saved.maximized);
    }

    #[test]
    fn requires_title_bar_overlap_with_a_monitor() {
        let monitors = [MonitorRect {
            x: 0,
            y: 0,
            width: 3072,
            height: 1920,
        }];
        assert!(rect_visible_on_monitors(100, 80, 1280, 800, &monitors));
        assert!(!rect_visible_on_monitors(4000, 80, 1280, 800, &monitors));
        assert!(!rect_visible_on_monitors(100, 80, 1280, 800, &[]));
    }

    #[test]
    fn round_trips_state_beside_profile_toml() {
        let dir = tempdir().unwrap();
        let state = WindowState {
            width: 1100.0,
            height: 700.0,
            x: Some(24),
            y: Some(36),
            maximized: false,
        };
        write_state(dir.path(), &state).unwrap();
        assert_eq!(read_state(dir.path()).unwrap(), state);
        assert!(dir.path().join("window-state.json").is_file());
        assert!(!dir.path().join("profile.toml").exists());
    }

    #[test]
    fn skips_writing_bogus_sizes() {
        let dir = tempdir().unwrap();
        let state = WindowState {
            width: 100.0,
            height: 100.0,
            x: None,
            y: None,
            maximized: false,
        };
        write_state(dir.path(), &state).unwrap();
        assert!(!state_path(dir.path()).exists());
    }
}
