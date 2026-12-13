use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

use crate::commands::detect_minecraft_dir;
use crate::mod_helper::{
    find_bundled_or_built_jar, install_jar_into_dir, is_mcstudio_jar, scan_mods_dir, ModJarInfo,
};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AddonCounts {
    pub mods: usize,
    pub shaderpacks: usize,
    pub resourcepacks: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftEnvInfo {
    pub default_minecraft_dir: Option<String>,
    pub dev_mod_dir: Option<String>,
    pub dev_run_dir: Option<String>,
    pub active_game_dir: Option<String>,
    pub detected_launcher: Option<String>,
    pub bundled_jar_path: Option<String>,
    pub installed_bridge_jars: Vec<ModJarInfo>,
    pub counts: AddonCounts,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McAddonItem {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
    pub enabled: bool,
    pub is_directory: bool,
    pub is_bridge_mod: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LaunchMinecraftResult {
    pub ok: bool,
    pub method: String,
    pub message: String,
    pub installed_bridge_mod: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedModStatus {
    pub slug: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub installed: bool,
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallRecommendedResult {
    pub installed: Vec<String>,
    pub skipped: Vec<String>,
    pub errors: Vec<String>,
    pub statuses: Vec<RecommendedModStatus>,
}

struct RecommendedModDef {
    slug: &'static str,
    name: &'static str,
    category: &'static str,
    description: &'static str,
    prefix: &'static str,
}

const RECOMMENDED_MODS: &[RecommendedModDef] = &[
    RecommendedModDef {
        slug: "iris",
        name: "Iris Shaders",
        category: "shader",
        description: "쉐이더팩 구동 (Sodium 연동)",
        prefix: "iris-",
    },
    RecommendedModDef {
        slug: "sodium",
        name: "Sodium",
        category: "optimization",
        description: "렌더링 엔진 FPS 대폭 향상",
        prefix: "sodium-",
    },
    RecommendedModDef {
        slug: "lithium",
        name: "Lithium",
        category: "optimization",
        description: "게임 로직·물리·틱 최적화",
        prefix: "lithium-",
    },
    RecommendedModDef {
        slug: "ferrite-core",
        name: "FerriteCore",
        category: "optimization",
        description: "메모리(RAM) 사용량 절감",
        prefix: "ferritecore-",
    },
    RecommendedModDef {
        slug: "entityculling",
        name: "Entity Culling",
        category: "optimization",
        description: "시야 밖 엔티티 렌더링 생략",
        prefix: "entityculling-",
    },
    RecommendedModDef {
        slug: "immediatelyfast",
        name: "ImmediatelyFast",
        category: "optimization",
        description: "엔티티·HUD 즉시 렌더링 최적화",
        prefix: "immediatelyfast-",
    },
];

fn find_matching_mod_in_dir(mods_dir: &Path, prefix: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(mods_dir).ok()?;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let lower = name.to_ascii_lowercase();
        let base = lower.strip_suffix(".disabled").unwrap_or(&lower);
        if base.ends_with(".jar") && base.starts_with(prefix) {
            return Some(entry.path());
        }
    }
    None
}

fn find_local_cached_mod(prefix: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(dev_mod) = find_dev_mod_dir() {
        dirs.push(dev_mod.join("run").join("mods"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.join("default_mods"));
        }
    }
    for d in dirs {
        if let Some(found) = find_matching_mod_in_dir(&d, prefix) {
            return Some(found);
        }
    }
    None
}

fn build_recommended_statuses(game_dir: &Path) -> Vec<RecommendedModStatus> {
    let mods_dir = game_dir.join("mods");
    RECOMMENDED_MODS
        .iter()
        .map(|def| {
            let found = find_matching_mod_in_dir(&mods_dir, def.prefix);
            RecommendedModStatus {
                slug: def.slug.to_string(),
                name: def.name.to_string(),
                category: def.category.to_string(),
                description: def.description.to_string(),
                installed: found.is_some(),
                file_name: found
                    .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())),
            }
        })
        .collect()
}

fn curl_get_bytes(url: &str) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new(if cfg!(target_os = "windows") { "curl.exe" } else { "curl" });
    cmd.args(["-fsSL", "-A", "MC-Studio-Bridge/0.1.0", url]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().map_err(|e| format!("curl failed: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("HTTP error ({url}): {err}"));
    }
    Ok(out.stdout)
}

fn download_modrinth_version(version_obj: &serde_json::Value, mods_dir: &Path) -> Result<String, String> {
    let files = version_obj
        .get("files")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Modrinth version missing files array".to_string())?;
    let file = files
        .iter()
        .find(|f| f.get("primary").and_then(|p| p.as_bool()) == Some(true))
        .or_else(|| files.first())
        .ok_or_else(|| "No files in Modrinth version".to_string())?;
    let filename = file
        .get("filename")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing filename".to_string())?;
    let dl_url = file
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing download url".to_string())?;

    let bytes = curl_get_bytes(dl_url)?;
    if bytes.len() < 4 || &bytes[0..4] != b"PK\x03\x04" {
        return Err(format!("Downloaded file {filename} is not a valid JAR"));
    }
    let dest = mods_dir.join(filename);
    fs::write(&dest, &bytes).map_err(|e| format!("Failed to write {filename}: {e}"))?;
    Ok(filename.to_string())
}

#[tauri::command]
pub fn get_recommended_mods_status(game_dir: String) -> Result<Vec<RecommendedModStatus>, String> {
    if game_dir.trim().is_empty() {
        return Err("Minecraft game directory is empty".to_string());
    }
    Ok(build_recommended_statuses(Path::new(game_dir.trim())))
}

#[tauri::command]
pub fn install_recommended_mods(game_dir: String) -> Result<InstallRecommendedResult, String> {
    if game_dir.trim().is_empty() {
        return Err("Minecraft game directory is empty".to_string());
    }
    let root = PathBuf::from(game_dir.trim());
    let mods_dir = root.join("mods");
    fs::create_dir_all(&mods_dir)
        .map_err(|e| format!("Failed to create mods directory: {e}"))?;

    let mut installed = Vec::new();
    let mut skipped = Vec::new();
    let mut errors = Vec::new();
    let mut pinned_sodium_version_id: Option<String> = None;

    for def in RECOMMENDED_MODS {
        if find_matching_mod_in_dir(&mods_dir, def.prefix).is_some() {
            skipped.push(def.name.to_string());
            continue;
        }

        // Fast path: copy from local cache (mod/run/mods or default_mods)
        if let Some(cached) = find_local_cached_mod(def.prefix) {
            if let Some(fname) = cached.file_name() {
                let dest = mods_dir.join(fname);
                if cached != dest {
                    if let Err(e) = fs::copy(&cached, &dest) {
                        errors.push(format!("{}: {e}", def.name));
                    } else {
                        installed.push(fname.to_string_lossy().into_owned());
                    }
                    continue;
                }
            }
        }

        // Online path: fetch latest NeoForge 1.21.1 version from Modrinth API
        let version_json: Result<serde_json::Value, String> = if def.slug == "sodium" {
            if let Some(ref vid) = pinned_sodium_version_id {
                let url = format!("https://api.modrinth.com/v2/version/{vid}");
                curl_get_bytes(&url).and_then(|b| serde_json::from_slice(&b).map_err(|e| e.to_string()))
            } else {
                let url = "https://api.modrinth.com/v2/project/sodium/version?loaders=%5B%22neoforge%22%5D&game_versions=%5B%221.21.1%22%5D";
                curl_get_bytes(url)
                    .and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).map_err(|e| e.to_string()))
                    .and_then(|list| list.into_iter().next().ok_or_else(|| "No NeoForge 1.21.1 release".to_string()))
            }
        } else {
            let url = format!(
                "https://api.modrinth.com/v2/project/{}/version?loaders=%5B%22neoforge%22%5D&game_versions=%5B%221.21.1%22%5D",
                def.slug
            );
            curl_get_bytes(&url)
                .and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).map_err(|e| e.to_string()))
                .and_then(|list| {
                    list.iter()
                        .find(|v| v.get("version_type").and_then(|t| t.as_str()) == Some("release"))
                        .cloned()
                        .or_else(|| list.into_iter().next())
                        .ok_or_else(|| "No NeoForge 1.21.1 release".to_string())
                })
        };

        match version_json {
            Ok(ver) => {
                // If Iris pins an exact Sodium version_id, record it so Sodium matches 100%
                if def.slug == "iris" {
                    if let Some(deps) = ver.get("dependencies").and_then(|d| d.as_array()) {
                        for dep in deps {
                            if dep.get("project_id").and_then(|p| p.as_str()) == Some("AANobbMI") {
                                if let Some(vid) = dep.get("version_id").and_then(|v| v.as_str()) {
                                    if !vid.is_empty() {
                                        pinned_sodium_version_id = Some(vid.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
                match download_modrinth_version(&ver, &mods_dir) {
                    Ok(fname) => installed.push(fname),
                    Err(e) => errors.push(format!("{}: {e}", def.name)),
                }
            }
            Err(e) => errors.push(format!("{}: {e}", def.name)),
        }
    }

    Ok(InstallRecommendedResult {
        installed,
        skipped,
        errors,
        statuses: build_recommended_statuses(&root),
    })
}

fn find_dev_mod_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // desktop/src-tauri/target/{debug|release} -> repo root -> mod
            if let Some(repo_root) = dir
                .parent()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
            {
                candidates.push(repo_root.join("mod"));
            }
            candidates.push(dir.join("mod"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("mod"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("mod"));
        }
    }

    for dir in candidates {
        if dir.join("gradlew.bat").is_file() || dir.join("gradlew").is_file() {
            return Some(dir);
        }
    }
    None
}

fn detect_official_launcher() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            r"C:\XboxGames\Minecraft Launcher\Content\Minecraft.exe",
            r"C:\Program Files (x86)\Minecraft Launcher\MinecraftLauncher.exe",
            r"C:\Program Files\Minecraft Launcher\MinecraftLauncher.exe",
        ];
        for c in candidates {
            if Path::new(c).is_file() {
                return Some(c.to_string());
            }
        }
        // Windows Store Minecraft Launcher URI/AppsFolder fallback
        return Some("ms-store".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let app = "/Applications/Minecraft.app";
        if Path::new(app).exists() {
            return Some(app.to_string());
        }
        None
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        for bin in ["/usr/bin/minecraft-launcher", "/usr/local/bin/minecraft-launcher"] {
            if Path::new(bin).is_file() {
                return Some(bin.to_string());
            }
        }
        None
    }
}

fn validate_kind(kind: &str) -> Result<&'static str, String> {
    match kind {
        "mods" => Ok("mods"),
        "shaderpacks" => Ok("shaderpacks"),
        "resourcepacks" => Ok("resourcepacks"),
        other => Err(format!("Unsupported addon category: {other}")),
    }
}

fn validate_safe_filename(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains("..")
    {
        return Err("Invalid addon file name".to_string());
    }
    Ok(trimmed)
}

fn is_valid_addon_entry(kind: &str, name: &str, is_dir: bool) -> bool {
    let lower = name.to_ascii_lowercase();
    let base = lower.strip_suffix(".disabled").unwrap_or(&lower);
    match kind {
        "mods" => !is_dir && base.ends_with(".jar"),
        "shaderpacks" | "resourcepacks" => {
            if is_dir {
                !lower.starts_with('.')
            } else {
                base.ends_with(".zip")
            }
        }
        _ => false,
    }
}

pub fn scan_addons_in_dir(game_dir: &Path, kind: &str) -> Vec<McAddonItem> {
    let Ok(sub) = validate_kind(kind) else {
        return Vec::new();
    };
    let folder = game_dir.join(sub);
    let Ok(entries) = fs::read_dir(&folder) else {
        return Vec::new();
    };

    let mut items = Vec::new();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let is_dir = meta.is_dir();
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_addon_entry(sub, &file_name, is_dir) {
            continue;
        }
        let lower = file_name.to_ascii_lowercase();
        let enabled = !lower.ends_with(".disabled");
        let base_name = if !enabled {
            file_name[..file_name.len() - ".disabled".len()].to_string()
        } else {
            file_name.clone()
        };
        let is_bridge_mod = sub == "mods" && is_mcstudio_jar(&base_name);
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        items.push(McAddonItem {
            file_name,
            path: entry.path().to_string_lossy().into_owned(),
            size_bytes: if is_dir { 0 } else { meta.len() },
            modified_ms,
            enabled,
            is_directory: is_dir,
            is_bridge_mod,
        });
    }

    items.sort_by(|a, b| {
        b.is_bridge_mod
            .cmp(&a.is_bridge_mod)
            .then_with(|| a.file_name.to_ascii_lowercase().cmp(&b.file_name.to_ascii_lowercase()))
    });
    items
}

#[tauri::command]
pub fn get_minecraft_env(custom_game_dir: Option<String>, mode: Option<String>) -> MinecraftEnvInfo {
    let default_mc = detect_minecraft_dir();
    let dev_mod = find_dev_mod_dir();
    let dev_run = dev_mod.as_ref().map(|d| d.join("run"));

    let active_dir: Option<PathBuf> = custom_game_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            if mode.as_deref() == Some("dev") {
                dev_run.clone().or_else(|| default_mc.clone())
            } else {
                default_mc.clone().or_else(|| dev_run.clone())
            }
        });

    let bundled = find_bundled_or_built_jar();
    let installed_bridge_jars = active_dir
        .as_ref()
        .map(|d| scan_mods_dir(&d.join("mods")))
        .unwrap_or_default();

    let counts = active_dir
        .as_ref()
        .map(|d| AddonCounts {
            mods: scan_addons_in_dir(d, "mods").len(),
            shaderpacks: scan_addons_in_dir(d, "shaderpacks").len(),
            resourcepacks: scan_addons_in_dir(d, "resourcepacks").len(),
        })
        .unwrap_or(AddonCounts {
            mods: 0,
            shaderpacks: 0,
            resourcepacks: 0,
        });

    MinecraftEnvInfo {
        default_minecraft_dir: default_mc.map(|p| p.to_string_lossy().into_owned()),
        dev_mod_dir: dev_mod.map(|p| p.to_string_lossy().into_owned()),
        dev_run_dir: dev_run.map(|p| p.to_string_lossy().into_owned()),
        active_game_dir: active_dir.map(|p| p.to_string_lossy().into_owned()),
        detected_launcher: detect_official_launcher(),
        bundled_jar_path: bundled.map(|p| p.to_string_lossy().into_owned()),
        installed_bridge_jars,
        counts,
    }
}

#[tauri::command]
pub fn list_mc_addons(game_dir: String, kind: String) -> Result<Vec<McAddonItem>, String> {
    let sub = validate_kind(&kind)?;
    let dir = PathBuf::from(game_dir.trim());
    if game_dir.trim().is_empty() {
        return Err("Minecraft game directory is empty".to_string());
    }
    Ok(scan_addons_in_dir(&dir, sub))
}

#[tauri::command]
pub async fn add_mc_addons(
    app: tauri::AppHandle,
    game_dir: String,
    kind: String,
) -> Result<Vec<McAddonItem>, String> {
    let sub = validate_kind(&kind)?;
    let root = PathBuf::from(game_dir.trim());
    if game_dir.trim().is_empty() {
        return Err("Minecraft game directory is empty".to_string());
    }
    let target_dir = root.join(sub);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create {} folder: {e}", target_dir.display()))?;

    let (filter_label, exts): (&str, &[&str]) = match sub {
        "mods" => ("Minecraft Mod (.jar)", &["jar"]),
        "shaderpacks" => ("Shader Pack (.zip)", &["zip"]),
        "resourcepacks" => ("Resource Pack (.zip)", &["zip"]),
        _ => ("Files", &["zip", "jar"]),
    };

    let picked = app
        .dialog()
        .file()
        .add_filter(filter_label, exts)
        .blocking_pick_files();

    if let Some(files) = picked {
        for fp in files {
            let src = fp
                .into_path()
                .map_err(|e| format!("Selected file is not a local path: {e}"))?;
            let fname = src
                .file_name()
                .ok_or_else(|| "Selected file has no name".to_string())?;
            let dest = target_dir.join(fname);
            if src != dest {
                fs::copy(&src, &dest)
                    .map_err(|e| format!("Failed to copy {}: {e}", src.display()))?;
            }
        }
    }

    Ok(scan_addons_in_dir(&root, sub))
}

#[tauri::command]
pub fn toggle_mc_addon(
    game_dir: String,
    kind: String,
    file_name: String,
) -> Result<Vec<McAddonItem>, String> {
    let sub = validate_kind(&kind)?;
    let safe_name = validate_safe_filename(&file_name)?;
    let root = PathBuf::from(game_dir.trim());
    let folder = root.join(sub);
    let src = folder.join(safe_name);
    if !src.exists() {
        return Err(format!("Addon not found: {safe_name}"));
    }

    let lower = safe_name.to_ascii_lowercase();
    let new_name = if lower.ends_with(".disabled") {
        safe_name[..safe_name.len() - ".disabled".len()].to_string()
    } else {
        format!("{safe_name}.disabled")
    };
    let dest = folder.join(&new_name);
    fs::rename(&src, &dest)
        .map_err(|e| format!("Failed to toggle {safe_name}: {e}"))?;

    Ok(scan_addons_in_dir(&root, sub))
}

#[tauri::command]
pub fn remove_mc_addon(
    game_dir: String,
    kind: String,
    file_name: String,
) -> Result<Vec<McAddonItem>, String> {
    let sub = validate_kind(&kind)?;
    let safe_name = validate_safe_filename(&file_name)?;
    let root = PathBuf::from(game_dir.trim());
    let target = root.join(sub).join(safe_name);
    if !target.exists() {
        return Ok(scan_addons_in_dir(&root, sub));
    }
    if target.is_dir() {
        fs::remove_dir_all(&target)
            .map_err(|e| format!("Failed to remove folder {safe_name}: {e}"))?;
    } else {
        fs::remove_file(&target)
            .map_err(|e| format!("Failed to remove file {safe_name}: {e}"))?;
    }
    Ok(scan_addons_in_dir(&root, sub))
}

#[tauri::command]
pub async fn pick_launcher_exe(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    let picked = app
        .dialog()
        .file()
        .add_filter("Minecraft Launcher", &["exe", "bat", "cmd", "lnk"])
        .blocking_pick_file();
    #[cfg(not(target_os = "windows"))]
    let picked = app.dialog().file().blocking_pick_file();

    match picked {
        Some(fp) => fp
            .into_path()
            .map(|p| Some(p.to_string_lossy().into_owned()))
            .map_err(|e| format!("Invalid launcher path: {e}")),
        None => Ok(None),
    }
}

#[tauri::command]
pub fn launch_minecraft(
    game_dir: Option<String>,
    launch_mode: String,
    custom_launcher_path: Option<String>,
    ensure_bridge_mod: bool,
) -> Result<LaunchMinecraftResult, String> {
    // Mode 1: Built-in NeoForge dev client (mod/gradlew.bat runClient) — bridge mod is built & loaded automatically
    if launch_mode == "dev" {
        let mod_dir = find_dev_mod_dir()
            .ok_or_else(|| "내장 NeoForge 프로젝트(mod/gradlew.bat)를 찾을 수 없습니다.".to_string())?;

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            Command::new("cmd")
                .args(["/C", "gradlew.bat", "runClient"])
                .current_dir(&mod_dir)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("NeoForge 클라이언트 실행 실패: {e}"))?;
        }
        #[cfg(not(target_os = "windows"))]
        {
            Command::new("./gradlew")
                .arg("runClient")
                .current_dir(&mod_dir)
                .spawn()
                .map_err(|e| format!("NeoForge 클라이언트 실행 실패: {e}"))?;
        }

        return Ok(LaunchMinecraftResult {
            ok: true,
            method: "dev".to_string(),
            message: "내장 NeoForge Minecraft(모드 포함) 실행을 시작했습니다. 창이 뜰 때까지 잠시 기다려 주세요.".to_string(),
            installed_bridge_mod: Some("내장 mcstudio_bridge (Gradle)".to_string()),
        });
    }

    // Mode 2: Standard Minecraft Launcher (auto-installs mcstudio_bridge jar into <game_dir>/mods if requested)
    let mut installed_bridge_mod: Option<String> = None;
    let resolved_dir = game_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(detect_minecraft_dir);

    if ensure_bridge_mod {
        if let (Some(dir), Some(bundled)) = (&resolved_dir, find_bundled_or_built_jar()) {
            let mods_dir = dir.join("mods");
            if scan_mods_dir(&mods_dir).is_empty() {
                if let Ok(res) = install_jar_into_dir(&bundled, &mods_dir) {
                    installed_bridge_mod = Some(res.file_name);
                }
            }
        }
    }

    let launcher = custom_launcher_path
        .filter(|s| !s.trim().is_empty())
        .or_else(detect_official_launcher)
        .ok_or_else(|| "Minecraft 런처를 찾지 못했습니다. 런처 실행 파일을 직접 지정해 주세요.".to_string())?;

    #[cfg(target_os = "windows")]
    {
        if launcher == "ms-store" {
            Command::new("explorer.exe")
                .arg(r"shell:AppsFolder\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft")
                .spawn()
                .map_err(|e| format!("Microsoft Store Minecraft 런처 실행 실패: {e}"))?;
        } else {
            Command::new(&launcher)
                .spawn()
                .map_err(|e| format!("Minecraft 런처 실행 실패 ({launcher}): {e}"))?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&launcher)
            .spawn()
            .map_err(|e| format!("Minecraft 런처 실행 실패: {e}"))?;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new(&launcher)
            .spawn()
            .map_err(|e| format!("Minecraft 런처 실행 실패: {e}"))?;
    }

    let extra = installed_bridge_mod
        .as_ref()
        .map(|f| format!(" (모드 자동 설치됨: {f})"))
        .unwrap_or_default();

    Ok(LaunchMinecraftResult {
        ok: true,
        method: "launcher".to_string(),
        message: format!("Minecraft 런처를 실행했습니다.{extra}"),
        installed_bridge_mod,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn scans_toggles_and_removes_addons_safely() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("mods")).unwrap();
        fs::create_dir_all(root.join("shaderpacks")).unwrap();
        fs::create_dir_all(root.join("resourcepacks")).unwrap();

        fs::write(root.join("mods").join("mcstudio_bridge-0.1.0.jar"), b"PK\x03\x04").unwrap();
        fs::write(root.join("mods").join("iris-1.8.jar"), b"PK\x03\x04").unwrap();
        fs::write(root.join("shaderpacks").join("Complementary.zip"), b"PK\x03\x04").unwrap();
        fs::create_dir_all(root.join("resourcepacks").join("CustomPack")).unwrap();

        let mods = scan_addons_in_dir(root, "mods");
        assert_eq!(mods.len(), 2);
        assert!(mods[0].is_bridge_mod);
        assert!(mods[0].enabled);

        let shaders = scan_addons_in_dir(root, "shaderpacks");
        assert_eq!(shaders.len(), 1);
        assert_eq!(shaders[0].file_name, "Complementary.zip");

        let rps = scan_addons_in_dir(root, "resourcepacks");
        assert_eq!(rps.len(), 1);
        assert!(rps[0].is_directory);

        // Toggle iris off and back on
        let toggled = toggle_mc_addon(
            root.to_string_lossy().into_owned(),
            "mods".to_string(),
            "iris-1.8.jar".to_string(),
        )
        .unwrap();
        let iris = toggled.iter().find(|i| i.file_name.starts_with("iris")).unwrap();
        assert!(!iris.enabled);
        assert_eq!(iris.file_name, "iris-1.8.jar.disabled");

        // Reject path traversal
        assert!(remove_mc_addon(
            root.to_string_lossy().into_owned(),
            "mods".to_string(),
            "../secret.jar".to_string()
        )
        .is_err());

        // Remove shader
        let after_rm = remove_mc_addon(
            root.to_string_lossy().into_owned(),
            "shaderpacks".to_string(),
            "Complementary.zip".to_string(),
        )
        .unwrap();
        assert!(after_rm.is_empty());
    }
}
