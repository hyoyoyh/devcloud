use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

pub const FS_CHANGE_EVENT: &str = "mcstudio://fs-change";
const DEBOUNCE_WINDOW: Duration = Duration::from_millis(150);

#[derive(Default)]
pub struct FileWatcherState {
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FsChangeEvent {
    pub channel: String,
    pub root: String,
    pub rel_path: String,
    pub kind: String,
}

pub fn normalize_extensions(exts: &[String]) -> Vec<String> {
    exts.iter()
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn matches_extension(path: &Path, normalized_exts: &[String]) -> bool {
    if normalized_exts.is_empty() {
        return true;
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    normalized_exts.iter().any(|allowed| allowed == &lower)
}

pub fn to_relative_posix_path(root: &Path, target: &Path) -> Option<String> {
    let rel = target.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            std::path::Component::Normal(p) => Some(p.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

pub fn classify_event_kind(kind: &EventKind) -> Option<&'static str> {
    match kind {
        EventKind::Create(_) => Some("create"),
        EventKind::Modify(_) => Some("modify"),
        EventKind::Remove(_) => Some("remove"),
        _ => None,
    }
}

#[tauri::command]
pub fn watch_directory(
    app: AppHandle,
    state: State<'_, FileWatcherState>,
    channel: String,
    root: String,
    extensions: Vec<String>,
) -> Result<bool, String> {
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Ok(false);
    }
    let canonical_root = std::fs::canonicalize(&root_path).unwrap_or_else(|_| root_path.clone());
    let allowed = normalize_extensions(&extensions);
    let channel_for_cb = channel.clone();
    let root_for_cb = root.clone();
    let raw_root_for_cb = root_path.clone();
    let canonical_for_cb = canonical_root.clone();
    let debounce_map: Mutex<HashMap<String, Instant>> = Mutex::new(HashMap::new());

    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        let Ok(event) = res else {
            return;
        };
        let Some(kind_label) = classify_event_kind(&event.kind) else {
            return;
        };
        let now = Instant::now();
        for path in &event.paths {
            if !matches_extension(path, &allowed) {
                continue;
            }
            let rel = to_relative_posix_path(&canonical_for_cb, path)
                .or_else(|| to_relative_posix_path(&raw_root_for_cb, path));
            let Some(rel_path) = rel else {
                continue;
            };
            let dedup_key = format!("{kind_label}:{rel_path}");
            if let Ok(mut map) = debounce_map.lock() {
                if let Some(prev) = map.get(&dedup_key) {
                    if now.duration_since(*prev) < DEBOUNCE_WINDOW {
                        continue;
                    }
                }
                map.insert(dedup_key, now);
            }
            let _ = app.emit(
                FS_CHANGE_EVENT,
                FsChangeEvent {
                    channel: channel_for_cb.clone(),
                    root: root_for_cb.clone(),
                    rel_path,
                    kind: kind_label.to_string(),
                },
            );
        }
    })
    .map_err(|e| format!("Failed to initialize file watcher: {e}"))?;

    watcher
        .watch(&canonical_root, RecursiveMode::Recursive)
        .map_err(|e| format!("Failed to watch {}: {e}", canonical_root.display()))?;

    let mut guard = state
        .watchers
        .lock()
        .map_err(|_| "File watcher state lock poisoned".to_string())?;
    guard.insert(channel, watcher);
    Ok(true)
}

#[tauri::command]
pub fn unwatch_directory(
    state: State<'_, FileWatcherState>,
    channel: String,
) -> Result<(), String> {
    let mut guard = state
        .watchers
        .lock()
        .map_err(|_| "File watcher state lock poisoned".to_string())?;
    guard.remove(&channel);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{CreateKind, DataChange, ModifyKind, RemoveKind};

    #[test]
    fn extension_matching_is_case_insensitive_and_ignores_dots() {
        let exts = normalize_extensions(&[".PNG".to_string(), "bbmodel".to_string()]);
        assert_eq!(exts, vec!["png", "bbmodel"]);
        assert!(matches_extension(Path::new("a/b/Steve.PNG"), &exts));
        assert!(matches_extension(Path::new("hero.bbmodel"), &exts));
        assert!(!matches_extension(Path::new("readme.txt"), &exts));
        assert!(matches_extension(Path::new("anything.dat"), &[]));
    }

    #[test]
    fn relative_posix_path_uses_forward_slashes() {
        let root = Path::new("C:/pack");
        let target = root.join("textures").join("entity").join("steve.png");
        assert_eq!(
            to_relative_posix_path(root, &target),
            Some("textures/entity/steve.png".to_string())
        );
        assert_eq!(to_relative_posix_path(root, Path::new("D:/other/a.png")), None);
    }

    #[test]
    fn event_kinds_classify_expected_variants() {
        assert_eq!(classify_event_kind(&EventKind::Create(CreateKind::File)), Some("create"));
        assert_eq!(
            classify_event_kind(&EventKind::Modify(ModifyKind::Data(DataChange::Any))),
            Some("modify")
        );
        assert_eq!(classify_event_kind(&EventKind::Remove(RemoveKind::File)), Some("remove"));
        assert_eq!(classify_event_kind(&EventKind::Other), None);
    }
}
