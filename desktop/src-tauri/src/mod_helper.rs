use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

use crate::commands::detect_minecraft_dir;

pub const EXPECTED_PROTOCOL_VERSION: u32 = 4;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModJarInfo {
    pub file_name: String,
    pub path: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModInstallStatus {
    pub mods_dir: Option<String>,
    pub mods_dir_exists: bool,
    pub installed_jars: Vec<ModJarInfo>,
    pub bundled_jar_path: Option<String>,
    pub expected_protocol_version: u32,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModInstallResult {
    pub installed_path: String,
    pub file_name: String,
    pub removed_old: Vec<String>,
}

pub fn is_mcstudio_jar(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    if !lower.ends_with(".jar") || lower.ends_with("-sources.jar") || lower.ends_with("-javadoc.jar") {
        return false;
    }
    lower.starts_with("mcstudio-bridge") || lower.starts_with("mcstudio_bridge")
}

pub fn extract_mod_jar_version(file_name: &str) -> Option<String> {
    let stem = file_name
        .strip_suffix(".jar")
        .or_else(|| file_name.strip_suffix(".JAR"))?;
    let lower = stem.to_ascii_lowercase();
    let prefix_len = if lower.starts_with("mcstudio-bridge-") || lower.starts_with("mcstudio_bridge-") {
        "mcstudio-bridge-".len()
    } else if lower.starts_with("mcstudio-bridge_") || lower.starts_with("mcstudio_bridge_") {
        "mcstudio-bridge_".len()
    } else {
        return None;
    };
    let ver = stem.get(prefix_len..)?.trim();
    if ver.is_empty() {
        None
    } else {
        Some(ver.to_string())
    }
}

pub fn scan_mods_dir(mods_dir: &Path) -> Vec<ModJarInfo> {
    let Ok(entries) = fs::read_dir(mods_dir) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_mcstudio_jar(&name) {
            found.push(ModJarInfo {
                version: extract_mod_jar_version(&name),
                file_name: name,
                path: entry.path().to_string_lossy().into_owned(),
            });
        }
    }
    found.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    found
}

pub fn find_bundled_or_built_jar() -> Option<PathBuf> {
    let mut search_dirs: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            search_dirs.push(dir.join("resources"));
            search_dirs.push(dir.join("mods"));
            // Dev workspace fallback: desktop/src-tauri/target/debug -> ../../../.. -> mod/build/libs
            if let Some(repo_root) = dir
                .parent()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
            {
                search_dirs.push(repo_root.join("mod").join("build").join("libs"));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        search_dirs.push(cwd.join("mod").join("build").join("libs"));
        if let Some(parent) = cwd.parent() {
            search_dirs.push(parent.join("mod").join("build").join("libs"));
        }
    }

    for dir in search_dirs {
        let jars = scan_mods_dir(&dir);
        if let Some(latest) = jars.last() {
            return Some(PathBuf::from(&latest.path));
        }
    }
    None
}

pub fn validate_jar_file(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("Mod jar not found: {}", path.display()));
    }
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("jar"))
        .unwrap_or(false);
    if !ext_ok {
        return Err("Selected file must have a .jar extension".to_string());
    }
    let header = fs::read(path).map_err(|e| format!("Failed to read jar: {e}"))?;
    if header.len() < 4 || &header[0..4] != b"PK\x03\x04" {
        return Err("File is not a valid JAR/ZIP archive".to_string());
    }
    Ok(())
}

/// Installs `source_jar` into `mods_dir`, replacing any older `mcstudio-bridge*.jar` to avoid NeoForge duplicate-mod errors.
pub fn install_jar_into_dir(source_jar: &Path, mods_dir: &Path) -> Result<ModInstallResult, String> {
    validate_jar_file(source_jar)?;
    fs::create_dir_all(mods_dir)
        .map_err(|e| format!("Failed to create mods directory {}: {e}", mods_dir.display()))?;

    let file_name = source_jar
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| "Invalid jar file name".to_string())?;
    let dest = mods_dir.join(&file_name);

    let mut removed_old = Vec::new();
    for existing in scan_mods_dir(mods_dir) {
        let existing_path = PathBuf::from(&existing.path);
        if existing_path != dest && existing_path != source_jar {
            fs::remove_file(&existing_path)
                .map_err(|e| format!("Failed to remove old mod jar {}: {e}", existing.file_name))?;
            removed_old.push(existing.file_name);
        }
    }

    if source_jar != dest {
        fs::copy(source_jar, &dest)
            .map_err(|e| format!("Failed to copy mod jar to {}: {e}", dest.display()))?;
    }

    Ok(ModInstallResult {
        installed_path: dest.to_string_lossy().into_owned(),
        file_name,
        removed_old,
    })
}

pub fn check_mod_install_in_dir(mods_dir: Option<PathBuf>, bundled_jar: Option<PathBuf>) -> ModInstallStatus {
    let Some(dir) = mods_dir else {
        return ModInstallStatus {
            mods_dir: None,
            mods_dir_exists: false,
            installed_jars: Vec::new(),
            bundled_jar_path: bundled_jar.map(|p| p.to_string_lossy().into_owned()),
            expected_protocol_version: EXPECTED_PROTOCOL_VERSION,
            status: "no_minecraft_dir".to_string(),
        };
    };

    let exists = dir.is_dir();
    let installed = if exists { scan_mods_dir(&dir) } else { Vec::new() };
    let status = match installed.len() {
        0 => "missing",
        1 => "ok",
        _ => "multiple",
    };

    ModInstallStatus {
        mods_dir: Some(dir.to_string_lossy().into_owned()),
        mods_dir_exists: exists,
        installed_jars: installed,
        bundled_jar_path: bundled_jar.map(|p| p.to_string_lossy().into_owned()),
        expected_protocol_version: EXPECTED_PROTOCOL_VERSION,
        status: status.to_string(),
    }
}

#[tauri::command]
pub fn check_mod_install(custom_mods_dir: Option<String>) -> ModInstallStatus {
    let mods_dir = custom_mods_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| detect_minecraft_dir().map(|d| d.join("mods")));
    check_mod_install_in_dir(mods_dir, find_bundled_or_built_jar())
}

#[tauri::command]
pub async fn install_mod_jar(
    app: tauri::AppHandle,
    source_jar: Option<String>,
    target_mods_dir: Option<String>,
) -> Result<Option<ModInstallResult>, String> {
    let mods_dir = target_mods_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| detect_minecraft_dir().map(|d| d.join("mods")))
        .ok_or_else(|| "Minecraft mods directory could not be detected".to_string())?;

    let jar_path = match source_jar.filter(|s| !s.trim().is_empty()) {
        Some(p) => PathBuf::from(p),
        None => {
            let picked = app
                .dialog()
                .file()
                .add_filter("NeoForge Mod JAR", &["jar"])
                .blocking_pick_file();
            let Some(fp) = picked else {
                return Ok(None);
            };
            fp.into_path()
                .map_err(|e| format!("Selected jar is not a filesystem path: {e}"))?
        }
    };

    let res = install_jar_into_dir(&jar_path, &mods_dir)?;
    Ok(Some(res))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn identifies_mcstudio_jars_and_parses_versions() {
        assert!(is_mcstudio_jar("mcstudio_bridge-0.1.0.jar"));
        assert!(is_mcstudio_jar("mcstudio-bridge-1.2.3-neoforge.jar"));
        assert!(!is_mcstudio_jar("mcstudio_bridge-0.1.0-sources.jar"));
        assert!(!is_mcstudio_jar("sodium-0.6.0.jar"));

        assert_eq!(
            extract_mod_jar_version("mcstudio_bridge-0.1.0.jar").as_deref(),
            Some("0.1.0")
        );
        assert_eq!(
            extract_mod_jar_version("mcstudio-bridge-0.2.0+mc1.21.1.jar").as_deref(),
            Some("0.2.0+mc1.21.1")
        );
        assert_eq!(extract_mod_jar_version("mcstudio-bridge.jar"), None);
    }

    #[test]
    fn install_replaces_old_jars_and_rejects_non_zip_files() {
        let dir = tempdir().unwrap();
        let mods = dir.path().join("mods");
        fs::create_dir_all(&mods).unwrap();
        fs::write(mods.join("mcstudio_bridge-0.0.9.jar"), b"PK\x03\x04old").unwrap();
        fs::write(mods.join("iris-1.8.0.jar"), b"PK\x03\x04other").unwrap();

        let bad_jar = dir.path().join("mcstudio_bridge-bad.jar");
        fs::write(&bad_jar, b"not a zip").unwrap();
        assert!(install_jar_into_dir(&bad_jar, &mods).is_err());

        let new_jar = dir.path().join("mcstudio_bridge-0.1.0.jar");
        fs::write(&new_jar, b"PK\x03\x04newjar").unwrap();

        let result = install_jar_into_dir(&new_jar, &mods).unwrap();
        assert_eq!(result.file_name, "mcstudio_bridge-0.1.0.jar");
        assert_eq!(result.removed_old, vec!["mcstudio_bridge-0.0.9.jar"]);
        assert!(mods.join("mcstudio_bridge-0.1.0.jar").is_file());
        assert!(!mods.join("mcstudio_bridge-0.0.9.jar").exists());
        assert!(mods.join("iris-1.8.0.jar").is_file());

        let status = check_mod_install_in_dir(Some(mods), Some(new_jar));
        assert_eq!(status.status, "ok");
        assert_eq!(status.installed_jars.len(), 1);
        assert_eq!(status.installed_jars[0].version.as_deref(), Some("0.1.0"));
    }
}
