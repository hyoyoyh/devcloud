use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegInfo {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MuxResult {
    pub output_path: String,
    pub ffmpeg_path: String,
}

pub fn parse_ffmpeg_version_line(stdout: &str) -> Option<String> {
    stdout
        .lines()
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn build_mux_args(video_path: &str, audio_path: &str, output_path: &str) -> Vec<String> {
    vec![
        "-y".to_string(),
        "-i".to_string(),
        video_path.to_string(),
        "-i".to_string(),
        audio_path.to_string(),
        "-c:v".to_string(),
        "copy".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "192k".to_string(),
        "-shortest".to_string(),
        output_path.to_string(),
    ]
}

fn find_sidecar_ffmpeg() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    #[cfg(target_os = "windows")]
    let candidates = ["ffmpeg.exe", "binaries/ffmpeg.exe"];
    #[cfg(not(target_os = "windows"))]
    let candidates = ["ffmpeg", "binaries/ffmpeg"];

    for rel in candidates {
        let p = dir.join(rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn probe_ffmpeg_binary(bin: &str) -> Option<FfmpegInfo> {
    let output = Command::new(bin).arg("-version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    Some(FfmpegInfo {
        available: true,
        path: Some(bin.to_string()),
        version: parse_ffmpeg_version_line(&stdout),
    })
}

pub fn detect_ffmpeg_sync() -> FfmpegInfo {
    if let Some(sidecar) = find_sidecar_ffmpeg() {
        let bin = sidecar.to_string_lossy().into_owned();
        if let Some(info) = probe_ffmpeg_binary(&bin) {
            return info;
        }
    }
    if let Some(info) = probe_ffmpeg_binary("ffmpeg") {
        return info;
    }
    FfmpegInfo {
        available: false,
        path: None,
        version: None,
    }
}

#[tauri::command]
pub async fn detect_ffmpeg() -> Result<FfmpegInfo, String> {
    tauri::async_runtime::spawn_blocking(detect_ffmpeg_sync)
        .await
        .map_err(|e| format!("FFmpeg probe task failed: {e}"))
}

#[tauri::command]
pub async fn mux_video_audio(
    video_path: String,
    audio_path: String,
    output_path: String,
) -> Result<MuxResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !Path::new(&video_path).is_file() {
            return Err(format!("Video file not found: {video_path}"));
        }
        if !Path::new(&audio_path).is_file() {
            return Err(format!("Audio file not found: {audio_path}"));
        }
        let info = detect_ffmpeg_sync();
        let ffmpeg_bin = info
            .path
            .ok_or_else(|| "FFmpeg not found (install ffmpeg in PATH or place ffmpeg beside app)".to_string())?;

        if let Some(parent) = Path::new(&output_path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create output directory: {e}"))?;
            }
        }

        let args = build_mux_args(&video_path, &audio_path, &output_path);
        let out = Command::new(&ffmpeg_bin)
            .args(&args)
            .output()
            .map_err(|e| format!("Failed to launch FFmpeg: {e}"))?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let tail = stderr.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
            return Err(format!("FFmpeg mux failed: {tail}"));
        }

        Ok(MuxResult {
            output_path,
            ffmpeg_path: ffmpeg_bin,
        })
    })
    .await
    .map_err(|e| format!("Mux task failed: {e}"))?
}

#[tauri::command]
pub async fn pick_media_file(
    app: tauri::AppHandle,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let ext_refs: Vec<&str> = extensions.iter().map(|s| s.as_str()).collect();
    let picked = app
        .dialog()
        .file()
        .add_filter(&filter_name, &ext_refs)
        .blocking_pick_file();
    match picked {
        Some(fp) => {
            let path = fp
                .into_path()
                .map_err(|e| format!("Selected file is not a filesystem path: {e}"))?;
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }

    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            Command::new("explorer")
                .arg(format!("/select,{}", target.display()))
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        } else {
            Command::new("explorer")
                .arg(target)
                .spawn()
                .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if target.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(target)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let dir = if target.is_file() {
            target.parent().unwrap_or(target)
        } else {
            target
        };
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_first_line_of_ffmpeg_version() {
        let sample = "ffmpeg version 7.1 Copyright (c) 2000-2024 the FFmpeg developers\nbuilt with gcc\n";
        assert_eq!(
            parse_ffmpeg_version_line(sample).as_deref(),
            Some("ffmpeg version 7.1 Copyright (c) 2000-2024 the FFmpeg developers")
        );
        assert_eq!(parse_ffmpeg_version_line("   "), None);
    }

    #[test]
    fn builds_expected_mux_arguments() {
        let args = build_mux_args("in.mp4", "bgm.wav", "out.mp4");
        assert_eq!(
            args,
            vec![
                "-y", "-i", "in.mp4", "-i", "bgm.wav", "-c:v", "copy", "-c:a", "aac", "-b:a",
                "192k", "-shortest", "out.mp4"
            ]
        );
    }
}
