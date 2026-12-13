use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::window_ops::toggle_pip_overlay_inner;

pub const GLOBAL_SHORTCUT_EVENT: &str = "mcstudio://global-shortcut";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutBinding {
    pub accelerator: String,
    pub action: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutsStatus {
    pub enabled: bool,
    pub bindings: Vec<GlobalShortcutBinding>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalShortcutEvent {
    pub action: String,
}

pub fn default_bindings() -> Vec<GlobalShortcutBinding> {
    vec![
        GlobalShortcutBinding {
            accelerator: "Ctrl+Alt+Space".to_string(),
            action: "toggle-play".to_string(),
            description: "타임라인 재생 / 일시정지".to_string(),
        },
        GlobalShortcutBinding {
            accelerator: "Ctrl+Alt+Left".to_string(),
            action: "step-prev".to_string(),
            description: "이전 프레임 (1f)".to_string(),
        },
        GlobalShortcutBinding {
            accelerator: "Ctrl+Alt+Right".to_string(),
            action: "step-next".to_string(),
            description: "다음 프레임 (1f)".to_string(),
        },
        GlobalShortcutBinding {
            accelerator: "Ctrl+Alt+P".to_string(),
            action: "toggle-pip".to_string(),
            description: "Always-on-Top PIP 창 토글".to_string(),
        },
    ]
}

pub struct GlobalShortcutManagerState {
    inner: Mutex<GlobalShortcutsStatus>,
}

impl Default for GlobalShortcutManagerState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(GlobalShortcutsStatus {
                enabled: false,
                bindings: default_bindings(),
                errors: Vec::new(),
            }),
        }
    }
}

pub fn apply_global_shortcuts(
    app: &AppHandle,
    state: &GlobalShortcutManagerState,
    enabled: bool,
) -> Result<GlobalShortcutsStatus, String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let bindings = default_bindings();
    let mut errors = Vec::new();

    if enabled {
        for binding in &bindings {
            let action = binding.action.clone();
            let accel = binding.accelerator.clone();
            let res = gs.on_shortcut(accel.as_str(), move |app_handle, _shortcut, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                if action == "toggle-pip" {
                    let _ = toggle_pip_overlay_inner(app_handle);
                }
                let _ = app_handle.emit_to(
                    "main",
                    GLOBAL_SHORTCUT_EVENT,
                    GlobalShortcutEvent {
                        action: action.clone(),
                    },
                );
            });
            if let Err(e) = res {
                errors.push(format!("{}: {e}", binding.accelerator));
            }
        }
    }

    let status = GlobalShortcutsStatus {
        enabled: enabled && errors.len() < bindings.len(),
        bindings,
        errors,
    };

    if let Ok(mut guard) = state.inner.lock() {
        *guard = status.clone();
    }
    Ok(status)
}

#[tauri::command]
pub fn set_global_shortcuts_enabled(
    app: AppHandle,
    state: State<'_, GlobalShortcutManagerState>,
    enabled: bool,
) -> Result<GlobalShortcutsStatus, String> {
    apply_global_shortcuts(&app, &state, enabled)
}

#[tauri::command]
pub fn get_global_shortcuts_status(
    state: State<'_, GlobalShortcutManagerState>,
) -> Result<GlobalShortcutsStatus, String> {
    state
        .inner
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Global shortcut state lock poisoned".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_bindings_cover_playback_and_pip() {
        let b = default_bindings();
        let actions: Vec<&str> = b.iter().map(|x| x.action.as_str()).collect();
        assert_eq!(actions, vec!["toggle-play", "step-prev", "step-next", "toggle-pip"]);
    }
}
