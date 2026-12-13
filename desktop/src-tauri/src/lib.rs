pub mod bridge;
pub mod commands;
pub mod media;
pub mod minecraft;
pub mod mod_helper;
pub mod shortcuts;
pub mod watcher;
pub mod window_ops;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(watcher::FileWatcherState::default())
        .manage(bridge::NativeBridgeState::default())
        .manage(shortcuts::GlobalShortcutManagerState::default())
        .manage(commands::LaunchFileState::from_args(std::env::args()))
        .setup(|app| {
            // Apply comfortable desktop UI scale on startup (frontend also restores saved user zoom).
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_zoom(window_ops::DEFAULT_UI_ZOOM);
            }
            // Register default global hotkeys on desktop startup (failures are non-fatal and surfaced in Settings).
            let state = app.state::<shortcuts::GlobalShortcutManagerState>();
            let _ = shortcuts::apply_global_shortcuts(app.handle(), &state, true);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::pick_directory,
            commands::list_png_files,
            commands::list_bbmodel_files,
            commands::read_binary_file,
            commands::write_binary_file,
            commands::pick_save_project_path,
            commands::pick_open_project_path,
            commands::read_project_file,
            commands::write_project_file,
            commands::write_autosave,
            commands::read_autosave_meta,
            commands::read_autosave_bytes,
            commands::clear_autosave,
            commands::take_launch_file,
            watcher::watch_directory,
            watcher::unwatch_directory,
            bridge::bridge_connect,
            bridge::bridge_send_frame,
            bridge::bridge_disconnect,
            window_ops::toggle_pip_overlay,
            window_ops::is_pip_overlay_open,
            window_ops::set_main_always_on_top,
            window_ops::get_main_always_on_top,
            window_ops::set_pip_always_on_top,
            window_ops::emit_pip_action,
            window_ops::set_ui_zoom,
            shortcuts::set_global_shortcuts_enabled,
            shortcuts::get_global_shortcuts_status,
            media::detect_ffmpeg,
            media::mux_video_audio,
            media::pick_media_file,
            media::reveal_in_explorer,
            mod_helper::check_mod_install,
            mod_helper::install_mod_jar,
            minecraft::get_minecraft_env,
            minecraft::list_mc_addons,
            minecraft::add_mc_addons,
            minecraft::toggle_mc_addon,
            minecraft::remove_mc_addon,
            minecraft::pick_launcher_exe,
            minecraft::launch_minecraft,
            minecraft::get_recommended_mods_status,
            minecraft::install_recommended_mods,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MC-Studio Bridge desktop app");
}
