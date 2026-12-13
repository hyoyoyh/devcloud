use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub app_version: String,
    pub platform: String,
    pub arch: String,
    pub minecraft_dir: Option<String>,
    pub models_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TextureEntry {
    pub path: String,
    pub name: String,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PickedFile {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelFileEntry {
    pub id: String,
    pub file_name: String,
    pub rel_path: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutosaveMeta {
    pub project_name: String,
    pub saved_at_ms: u64,
    pub source_path: Option<String>,
}

/// Holds a `.mcstudio` or `.bbmodel` file path passed via OS file association / CLI args on launch.
#[derive(Default)]
pub struct LaunchFileState {
    pending: Mutex<Option<PickedFile>>,
}

impl LaunchFileState {
    pub fn from_args<I: IntoIterator<Item = String>>(args: I) -> Self {
        let found = args
            .into_iter()
            .skip(1)
            .find_map(|arg| parse_launch_file_arg(&arg));
        Self {
            pending: Mutex::new(found),
        }
    }

    pub fn take(&self) -> Option<PickedFile> {
        self.pending.lock().ok().and_then(|mut g| g.take())
    }
}

pub fn parse_launch_file_arg(arg: &str) -> Option<PickedFile> {
    let trimmed = arg.trim().trim_matches('"');
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return None;
    }
    let path = Path::new(trimmed);
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if ext != "mcstudio" && ext != "bbmodel" && ext != "bobj" {
        return None;
    }
    let name = path.file_name()?.to_string_lossy().into_owned();
    Some(PickedFile {
        path: trimmed.to_string(),
        name,
    })
}

/// Detects the default Minecraft directory for the current OS (if it exists or can be derived).
pub fn detect_minecraft_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join(".minecraft"))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|p| {
            PathBuf::from(p)
                .join("Library")
                .join("Application Support")
                .join("minecraft")
        })
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".minecraft"))
    }
}

/// Safely joins `rel_path` onto `root`, rejecting absolute paths and `..` traversal components.
pub fn resolve_safe_path(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Err("Relative path must not be empty".to_string());
    }
    let rel = Path::new(&trimmed);
    let mut normalized = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => normalized.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Path escapes root directory: {rel_path}"));
            }
        }
    }
    if normalized.as_os_str().is_empty() {
        return Err("Relative path must resolve to a file".to_string());
    }
    Ok(root.join(normalized))
}

fn split_rel_path(rel: &str) -> (String, String) {
    match rel.rfind('/') {
        Some(idx) => (rel[..idx].to_string(), rel[idx + 1..].to_string()),
        None => ("root".to_string(), rel.to_string()),
    }
}

/// Recursively collects all `.png` files inside `root`, sorted lexicographically by forward-slash relative path.
pub fn collect_png_files(root: &Path) -> Result<Vec<TextureEntry>, String> {
    if !root.is_dir() {
        return Err(format!("Directory does not exist: {}", root.display()));
    }
    let mut out = Vec::new();
    walk_pngs(root, "", &mut out)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

fn walk_pngs(dir: &Path, prefix: &str, out: &mut Vec<TextureEntry>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read {}: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to inspect directory entry: {e}"))?;
        let file_type = entry
            .file_type()
            .map_err(|e| format!("Failed to read file type: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            walk_pngs(&entry.path(), &rel, out)?;
        } else if file_type.is_file() && name.to_ascii_lowercase().ends_with(".png") {
            let (folder, file_name) = split_rel_path(&rel);
            out.push(TextureEntry {
                path: rel,
                name: file_name,
                folder,
            });
        }
    }
    Ok(())
}

pub fn read_scoped_bytes(root: &Path, rel_path: &str) -> Result<Vec<u8>, String> {
    let full = resolve_safe_path(root, rel_path)?;
    fs::read(&full).map_err(|e| format!("Failed to read {}: {e}", full.display()))
}

pub fn write_scoped_bytes(root: &Path, rel_path: &str, bytes: &[u8]) -> Result<(), String> {
    let full = resolve_safe_path(root, rel_path)?;
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
    }
    fs::write(&full, bytes).map_err(|e| format!("Failed to write {}: {e}", full.display()))
}

/// Sanitizes a filename stem to match protocol `BBMODEL_ID` (`/^[a-z0-9_.-]{1,64}$/`).
pub fn sanitize_bbmodel_id(file_name: &str) -> String {
    let stem = file_name
        .strip_suffix(".bbmodel")
        .or_else(|| file_name.strip_suffix(".BBMODEL"))
        .or_else(|| file_name.strip_suffix(".bobj"))
        .or_else(|| file_name.strip_suffix(".BOBJ"))
        .unwrap_or(file_name);
    let mut out = String::new();
    let mut prev_underscore = false;
    for ch in stem.to_ascii_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '.' || ch == '-' {
            out.push(ch);
            prev_underscore = false;
        } else if !prev_underscore && !out.is_empty() {
            out.push('_');
            prev_underscore = true;
        }
        if out.len() >= 64 {
            break;
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "model".to_string()
    } else {
        trimmed
    }
}

/// Recursively collects `.bbmodel` files inside `root`. Returns empty list if `root` does not exist yet.
pub fn collect_bbmodel_files(root: &Path) -> Result<Vec<ModelFileEntry>, String> {
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    walk_bbmodels(root, "", &mut out)?;
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    Ok(out)
}

fn walk_bbmodels(dir: &Path, prefix: &str, out: &mut Vec<ModelFileEntry>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read {}: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to inspect directory entry: {e}"))?;
        let file_type = entry
            .file_type()
            .map_err(|e| format!("Failed to read file type: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            walk_bbmodels(&entry.path(), &rel, out)?;
        } else if file_type.is_file()
            && (name.to_ascii_lowercase().ends_with(".bbmodel")
                || name.to_ascii_lowercase().ends_with(".bobj"))
        {
            let modified_ms = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(ModelFileEntry {
                id: sanitize_bbmodel_id(&name),
                file_name: name,
                rel_path: rel,
                modified_ms,
            });
        }
    }
    Ok(())
}

const AUTOSAVE_FILE: &str = "recovery.mcstudio";
const AUTOSAVE_META_FILE: &str = "meta.json";

pub fn write_autosave_to_dir(
    dir: &Path,
    project_name: String,
    source_path: Option<String>,
    bytes: &[u8],
) -> Result<AutosaveMeta, String> {
    fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create autosave dir {}: {e}", dir.display()))?;
    let tmp_path = dir.join("recovery.mcstudio.tmp");
    let final_path = dir.join(AUTOSAVE_FILE);
    fs::write(&tmp_path, bytes).map_err(|e| format!("Failed to write autosave snapshot: {e}"))?;
    fs::rename(&tmp_path, &final_path)
        .or_else(|_| {
            // Windows rename can fail if target exists; remove then rename.
            let _ = fs::remove_file(&final_path);
            fs::rename(&tmp_path, &final_path)
        })
        .map_err(|e| format!("Failed to commit autosave snapshot: {e}"))?;

    let saved_at_ms = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let meta = AutosaveMeta {
        project_name,
        saved_at_ms,
        source_path,
    };
    let meta_json =
        serde_json::to_vec_pretty(&meta).map_err(|e| format!("Failed to encode autosave meta: {e}"))?;
    fs::write(dir.join(AUTOSAVE_META_FILE), meta_json)
        .map_err(|e| format!("Failed to write autosave meta: {e}"))?;
    Ok(meta)
}

pub fn read_autosave_meta_from_dir(dir: &Path) -> Result<Option<AutosaveMeta>, String> {
    let data_path = dir.join(AUTOSAVE_FILE);
    let meta_path = dir.join(AUTOSAVE_META_FILE);
    if !data_path.is_file() || !meta_path.is_file() {
        return Ok(None);
    }
    let raw = fs::read(&meta_path).map_err(|e| format!("Failed to read autosave meta: {e}"))?;
    let meta: AutosaveMeta =
        serde_json::from_slice(&raw).map_err(|e| format!("Invalid autosave meta JSON: {e}"))?;
    Ok(Some(meta))
}

pub fn read_autosave_bytes_from_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let data_path = dir.join(AUTOSAVE_FILE);
    fs::read(&data_path).map_err(|e| format!("Failed to read autosave snapshot: {e}"))
}

pub fn clear_autosave_in_dir(dir: &Path) -> Result<(), String> {
    for name in [AUTOSAVE_FILE, AUTOSAVE_META_FILE, "recovery.mcstudio.tmp"] {
        let p = dir.join(name);
        if p.exists() {
            fs::remove_file(&p).map_err(|e| format!("Failed to remove {}: {e}", p.display()))?;
        }
    }
    Ok(())
}

fn autosave_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("autosave"))
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    let mc_dir = detect_minecraft_dir();
    let models_dir = mc_dir
        .as_ref()
        .map(|d| d.join("mcstudio").join("models").to_string_lossy().into_owned());
    AppInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        minecraft_dir: mc_dir.map(|d| d.to_string_lossy().into_owned()),
        models_dir,
    }
}

#[tauri::command]
pub async fn pick_directory(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    match picked {
        Some(fp) => {
            let path = fp
                .into_path()
                .map_err(|e| format!("Selected folder is not a filesystem path: {e}"))?;
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn list_png_files(root: String) -> Result<Vec<TextureEntry>, String> {
    collect_png_files(Path::new(&root))
}

#[tauri::command]
pub fn list_bbmodel_files(root: String) -> Result<Vec<ModelFileEntry>, String> {
    collect_bbmodel_files(Path::new(&root))
}

#[tauri::command]
pub fn read_binary_file(root: String, rel_path: String) -> Result<Response, String> {
    let bytes = read_scoped_bytes(Path::new(&root), &rel_path)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn write_binary_file(root: String, rel_path: String, bytes: Vec<u8>) -> Result<(), String> {
    write_scoped_bytes(Path::new(&root), &rel_path, &bytes)
}

#[tauri::command]
pub async fn pick_save_project_path(
    app: tauri::AppHandle,
    default_name: String,
) -> Result<Option<String>, String> {
    let file_name = if default_name.ends_with(".mcstudio") {
        default_name
    } else {
        format!("{default_name}.mcstudio")
    };
    let picked = app
        .dialog()
        .file()
        .add_filter("MC-Studio Project", &["mcstudio"])
        .set_file_name(&file_name)
        .blocking_save_file();
    match picked {
        Some(fp) => {
            let path = fp
                .into_path()
                .map_err(|e| format!("Selected target is not a filesystem path: {e}"))?;
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn pick_open_project_path(app: tauri::AppHandle) -> Result<Option<PickedFile>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("MC-Studio Project", &["mcstudio"])
        .blocking_pick_file();
    match picked {
        Some(fp) => {
            let path = fp
                .into_path()
                .map_err(|e| format!("Selected file is not a filesystem path: {e}"))?;
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "project.mcstudio".to_string());
            Ok(Some(PickedFile {
                path: path.to_string_lossy().into_owned(),
                name,
            }))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn read_project_file(path: String) -> Result<Response, String> {
    let bytes = fs::read(&path).map_err(|e| format!("Failed to read {path}: {e}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn write_project_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    let target = Path::new(&path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
        }
    }
    fs::write(target, &bytes).map_err(|e| format!("Failed to write {path}: {e}"))
}

#[tauri::command]
pub fn write_autosave(
    app: tauri::AppHandle,
    project_name: String,
    source_path: Option<String>,
    bytes: Vec<u8>,
) -> Result<AutosaveMeta, String> {
    let dir = autosave_dir(&app)?;
    write_autosave_to_dir(&dir, project_name, source_path, &bytes)
}

#[tauri::command]
pub fn read_autosave_meta(app: tauri::AppHandle) -> Result<Option<AutosaveMeta>, String> {
    let dir = autosave_dir(&app)?;
    read_autosave_meta_from_dir(&dir)
}

#[tauri::command]
pub fn read_autosave_bytes(app: tauri::AppHandle) -> Result<Response, String> {
    let dir = autosave_dir(&app)?;
    let bytes = read_autosave_bytes_from_dir(&dir)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn clear_autosave(app: tauri::AppHandle) -> Result<(), String> {
    let dir = autosave_dir(&app)?;
    clear_autosave_in_dir(&dir)
}

#[tauri::command]
pub fn take_launch_file(state: State<'_, LaunchFileState>) -> Option<PickedFile> {
    state.take()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn resolve_safe_path_rejects_traversal_and_absolute_paths() {
        let root = Path::new("C:/studio/pack");
        assert!(resolve_safe_path(root, "../secret.png").is_err());
        assert!(resolve_safe_path(root, "textures/../../secret.png").is_err());
        assert!(resolve_safe_path(root, "/etc/passwd").is_err());
        assert!(resolve_safe_path(root, "").is_err());
        assert!(resolve_safe_path(root, ".").is_err());

        let ok = resolve_safe_path(root, "textures\\entity/steve.png").unwrap();
        assert_eq!(ok, root.join("textures").join("entity").join("steve.png"));
    }

    #[test]
    fn collect_read_and_write_png_files_round_trip() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        write_scoped_bytes(root, "textures/entity/steve.png", &[0x89, 0x50, 0x4E, 0x47]).unwrap();
        write_scoped_bytes(root, "root_tex.PNG", &[1, 2, 3]).unwrap();
        write_scoped_bytes(root, "notes/readme.txt", b"ignore me").unwrap();

        let entries = collect_png_files(root).unwrap();
        assert_eq!(
            entries,
            vec![
                TextureEntry {
                    path: "root_tex.PNG".to_string(),
                    name: "root_tex.PNG".to_string(),
                    folder: "root".to_string(),
                },
                TextureEntry {
                    path: "textures/entity/steve.png".to_string(),
                    name: "steve.png".to_string(),
                    folder: "textures/entity".to_string(),
                },
            ]
        );

        let bytes = read_scoped_bytes(root, "textures/entity/steve.png").unwrap();
        assert_eq!(bytes, vec![0x89, 0x50, 0x4E, 0x47]);
    }

    #[test]
    fn app_info_populates_version_and_platform() {
        let info = app_info();
        assert_eq!(info.app_version, env!("CARGO_PKG_VERSION"));
        assert!(!info.platform.is_empty());
        assert!(!info.arch.is_empty());
    }

    #[test]
    fn sanitize_and_collect_bbmodel_files() {
        assert_eq!(sanitize_bbmodel_id("Arm Rig (v2).bbmodel"), "arm_rig_v2");
        assert_eq!(sanitize_bbmodel_id("dragon-boss.BBMODEL"), "dragon-boss");
        assert_eq!(sanitize_bbmodel_id("   .bbmodel"), "model");

        let dir = tempdir().unwrap();
        let root = dir.path();
        write_scoped_bytes(root, "arm_rig.bbmodel", b"{}").unwrap();
        write_scoped_bytes(root, "npc/Hero Model.bbmodel", b"{}").unwrap();
        write_scoped_bytes(root, "ignore.json", b"{}").unwrap();

        let models = collect_bbmodel_files(root).unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "arm_rig");
        assert_eq!(models[0].rel_path, "arm_rig.bbmodel");
        assert_eq!(models[1].id, "hero_model");
        assert_eq!(models[1].rel_path, "npc/Hero Model.bbmodel");

        // Non-existent models folder returns empty without error
        let missing = collect_bbmodel_files(&root.join("does_not_exist")).unwrap();
        assert!(missing.is_empty());
    }

    #[test]
    fn autosave_write_read_and_clear_round_trip() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        assert_eq!(read_autosave_meta_from_dir(root).unwrap(), None);

        let meta = write_autosave_to_dir(
            root,
            "Scene A".to_string(),
            Some("C:/projects/scene_a.mcstudio".to_string()),
            b"PK\x03\x04zipdata",
        )
        .unwrap();
        assert_eq!(meta.project_name, "Scene A");
        assert_eq!(meta.source_path.as_deref(), Some("C:/projects/scene_a.mcstudio"));

        // Overwrite works cleanly on Windows too
        let meta2 = write_autosave_to_dir(root, "Scene B".to_string(), None, b"PK\x03\x04v2").unwrap();
        assert_eq!(meta2.project_name, "Scene B");

        let loaded_meta = read_autosave_meta_from_dir(root).unwrap().unwrap();
        assert_eq!(loaded_meta.project_name, "Scene B");
        assert_eq!(read_autosave_bytes_from_dir(root).unwrap(), b"PK\x03\x04v2");

        clear_autosave_in_dir(root).unwrap();
        assert_eq!(read_autosave_meta_from_dir(root).unwrap(), None);
    }

    #[test]
    fn launch_file_state_captures_mcstudio_and_bbmodel_once() {
        let state = LaunchFileState::from_args(vec![
            "mcstudio-desktop.exe".to_string(),
            "--flag".to_string(),
            "C:/work/intro.mcstudio".to_string(),
        ]);
        let first = state.take().unwrap();
        assert_eq!(first.name, "intro.mcstudio");
        assert_eq!(first.path, "C:/work/intro.mcstudio");
        assert_eq!(state.take(), None);

        assert!(parse_launch_file_arg("hero.bbmodel").is_some());
        assert!(parse_launch_file_arg("notes.txt").is_none());
    }
}
