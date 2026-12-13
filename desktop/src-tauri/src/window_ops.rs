use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const PIP_WINDOW_LABEL: &str = "pip-overlay";
pub const PIP_ACTION_EVENT: &str = "mcstudio://pip-action";
pub const DEFAULT_UI_ZOOM: f64 = 1.3;
pub const MIN_UI_ZOOM: f64 = 0.8;
pub const MAX_UI_ZOOM: f64 = 2.0;

pub fn clamp_ui_zoom(factor: f64) -> f64 {
    if !factor.is_finite() {
        return DEFAULT_UI_ZOOM;
    }
    (factor.clamp(MIN_UI_ZOOM, MAX_UI_ZOOM) * 100.0).round() / 100.0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipActionPayload {
    pub action: String,
}

pub fn toggle_pip_overlay_inner(app: &AppHandle) -> Result<bool, String> {
    if let Some(existing) = app.get_webview_window(PIP_WINDOW_LABEL) {
        existing
            .close()
            .map_err(|e| format!("Failed to close PIP overlay: {e}"))?;
        return Ok(false);
    }

    WebviewWindowBuilder::new(
        app,
        PIP_WINDOW_LABEL,
        WebviewUrl::App("index.html?mode=pip".into()),
    )
    .title("MC-Studio PIP")
    .inner_size(368.0, 232.0)
    .min_inner_size(240.0, 160.0)
    .always_on_top(true)
    .decorations(false)
    .resizable(true)
    .skip_taskbar(false)
    .build()
    .map_err(|e| format!("Failed to create PIP overlay window: {e}"))?;

    Ok(true)
}

#[tauri::command]
pub fn toggle_pip_overlay(app: AppHandle) -> Result<bool, String> {
    toggle_pip_overlay_inner(&app)
}

#[tauri::command]
pub fn is_pip_overlay_open(app: AppHandle) -> bool {
    app.get_webview_window(PIP_WINDOW_LABEL).is_some()
}

#[tauri::command]
pub fn set_main_always_on_top(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    win.set_always_on_top(enabled)
        .map_err(|e| format!("Failed to update always-on-top: {e}"))?;
    Ok(enabled)
}

#[tauri::command]
pub fn get_main_always_on_top(app: AppHandle) -> Result<bool, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    win.is_always_on_top()
        .map_err(|e| format!("Failed to read always-on-top: {e}"))
}

#[tauri::command]
pub fn set_pip_always_on_top(app: AppHandle, enabled: bool) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window(PIP_WINDOW_LABEL) {
        win.set_always_on_top(enabled)
            .map_err(|e| format!("Failed to update PIP always-on-top: {e}"))?;
    }
    Ok(enabled)
}

#[tauri::command]
pub fn emit_pip_action(app: AppHandle, action: String) -> Result<(), String> {
    if action == "focus-main" {
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.unminimize();
            let _ = main_win.set_focus();
        }
        return Ok(());
    }
    app.emit_to("main", PIP_ACTION_EVENT, PipActionPayload { action })
        .map_err(|e| format!("Failed to relay PIP action: {e}"))
}

#[tauri::command]
pub fn set_ui_zoom(app: AppHandle, factor: f64) -> Result<f64, String> {
    let clamped = clamp_ui_zoom(factor);
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    win.set_zoom(clamped)
        .map_err(|e| format!("Failed to set UI zoom: {e}"))?;
    Ok(clamped)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_and_rounds_ui_zoom_safely() {
        assert_eq!(clamp_ui_zoom(1.3), 1.3);
        assert_eq!(clamp_ui_zoom(0.2), MIN_UI_ZOOM);
        assert_eq!(clamp_ui_zoom(5.0), MAX_UI_ZOOM);
        assert_eq!(clamp_ui_zoom(f64::NAN), DEFAULT_UI_ZOOM);
    }
}
