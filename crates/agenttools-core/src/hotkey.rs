//! Hotkey stored on the machine profile, plus the focus-prompts activation decision.
//! Tests exercise these use cases only — they never register a real OS hotkey.

use serde::Serialize;

use crate::open::{load_profile, prepare, save_profile, OpenError, OpenPaths};

/// What the shell should do when a recorded hotkey fires or a second launch is blocked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusExistingPrompts {
    /// Always true: reuse the running window; never open another.
    pub focus_existing_window: bool,
    /// Page to show after focusing.
    pub page: String,
}

/// Empty / whitespace means no hotkey has been recorded.
pub fn hotkey_is_recorded(hotkey: &str) -> bool {
    !hotkey.trim().is_empty()
}

/// Read the hotkey from the machine profile (empty when unset).
pub fn read_hotkey(paths: &OpenPaths) -> Result<String, OpenError> {
    let _ = prepare(paths)?;
    let profile = load_profile(&paths.config_dir)?;
    Ok(profile.hotkey)
}

/// Persist a hotkey combination string. Whitespace-only is stored as empty (unset).
pub fn set_hotkey(paths: &OpenPaths, hotkey: String) -> Result<String, OpenError> {
    let _ = prepare(paths)?;
    let mut profile = load_profile(&paths.config_dir)?;
    profile.hotkey = hotkey.trim().to_string();
    save_profile(&paths.config_dir, &profile)?;
    Ok(profile.hotkey)
}

/// Decision for hotkey press or second-instance launch: focus existing window, prompts page.
pub fn activation_focus_prompts() -> FocusExistingPrompts {
    FocusExistingPrompts {
        focus_existing_window: true,
        page: "prompts".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open::open_app;
    use std::fs;

    fn temp_paths() -> (tempfile::TempDir, tempfile::TempDir, OpenPaths) {
        let config = tempfile::tempdir().unwrap();
        let program = tempfile::tempdir().unwrap();
        let paths = OpenPaths {
            config_dir: config.path().to_path_buf(),
            program_dir: program.path().to_path_buf(),
        };
        (config, program, paths)
    }

    #[test]
    fn default_profile_has_no_hotkey() {
        let (_c, _p, paths) = temp_paths();
        open_app(&paths).unwrap();

        let hotkey = read_hotkey(&paths).unwrap();
        assert_eq!(hotkey, "");
        assert!(!hotkey_is_recorded(&hotkey));

        let raw = fs::read_to_string(paths.config_dir.join("profile.toml")).unwrap();
        // Missing or empty hotkey — either way, not recorded.
        if raw.contains("hotkey") {
            assert!(raw.contains("hotkey = \"\"") || raw.contains("hotkey=\"\""));
        }
    }

    #[test]
    fn set_and_read_hotkey_roundtrip() {
        let (_c, _p, paths) = temp_paths();
        open_app(&paths).unwrap();

        let saved = set_hotkey(&paths, "Ctrl+Shift+P".to_string()).unwrap();
        assert_eq!(saved, "Ctrl+Shift+P");
        assert_eq!(read_hotkey(&paths).unwrap(), "Ctrl+Shift+P");
        assert!(hotkey_is_recorded(&saved));
    }

    #[test]
    fn empty_hotkey_is_not_recorded() {
        let (_c, _p, paths) = temp_paths();
        open_app(&paths).unwrap();

        set_hotkey(&paths, "Ctrl+Alt+H".to_string()).unwrap();
        assert!(hotkey_is_recorded(&read_hotkey(&paths).unwrap()));

        let cleared = set_hotkey(&paths, "   ".to_string()).unwrap();
        assert_eq!(cleared, "");
        assert!(!hotkey_is_recorded(&cleared));
        assert!(!hotkey_is_recorded(&read_hotkey(&paths).unwrap()));
    }

    #[test]
    fn activation_focuses_existing_prompts_page() {
        let decision = activation_focus_prompts();
        assert!(decision.focus_existing_window);
        assert_eq!(decision.page, "prompts");
    }
}
