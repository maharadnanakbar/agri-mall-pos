#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Window};
use tauri_plugin_dialog::DialogExt;

fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let doc = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(doc.join("Agri Mall POS").join("backups"))
}

fn safe_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect()
}

/// Write `content` to `path` atomically: temp file in the same directory,
/// then rename (atomic on the same filesystem). A crash or power loss
/// mid-write leaves either the old file or the new one — never a
/// truncated file.
fn write_atomic(path: &PathBuf, content: &str) -> Result<(), String> {
    let tmp_name = format!(
        ".{}-tmp-{}-{}",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("tmp"),
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp = path.with_file_name(tmp_name);
    if let Err(e) = fs::write(&tmp, content) {
        return Err(e.to_string());
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

/// If `filename` already exists in `dir`, return a free sibling name with a
/// counter suffix (`name-2.json`, `name-3.json`, ...). Backup filenames are
/// second-resolution, so two backups in the same second must not overwrite
/// each other.
fn unique_backup_path(dir: &PathBuf, filename: &str) -> PathBuf {
    let first = dir.join(safe_name(filename));
    if !first.exists() {
        return first;
    }
    let stem = first
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("backup")
        .to_string();
    let ext = first
        .extension()
        .and_then(|s| s.to_str())
        .map(|e| format!(".{}", e))
        .unwrap_or_default();
    let mut i = 2;
    loop {
        let cand = dir.join(format!("{}-{}{}", stem, i, ext));
        if !cand.exists() {
            return cand;
        }
        i += 1;
    }
}

/// Write a timestamped backup JSON into Documents/Agri Mall POS/backups/,
/// keeping only the newest 30. The write is atomic (temp file + rename)
/// and the name gets a -2/-3 counter suffix when it already exists, so two
/// backups in the same second never overwrite each other.
/// Returns the full path.
#[tauri::command]
fn save_backup(app: AppHandle, filename: String, content: String) -> Result<String, String> {
    let dir = backups_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_backup_path(&dir, &filename);
    write_atomic(&path, &content)?;
    // rotation: keep newest 30 backup files (backup-pattern names only —
    // the folder may hold the user's unrelated files)
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| is_backup_file(p))
        .collect();
    files.sort();
    while files.len() > 30 {
        let old = files.remove(0);
        let _ = fs::remove_file(old);
    }
    Ok(path.to_string_lossy().to_string())
}

/// True only for backup files this app writes:
/// `AgriMallPOS-backup-YYYYMMDD-HHMMSS.json` (backupNow; `-2`, `-3`, ...
/// suffix when the name already exists) and
/// `AgriMallPOS-drive-backup-YYYYMMDD-HHMM.json` (Drive copy).
/// Rotation must only ever delete these — never the user's unrelated
/// JSON files in a shared folder (e.g. their Google Drive folder).
fn is_backup_file(p: &PathBuf) -> bool {
    let name = match p.file_name().and_then(|n| n.to_str()) {
        Some(n) => n,
        None => return false,
    };
    name.starts_with("AgriMallPOS-") && name.contains("-backup-") && name.ends_with(".json")
}

/// Write a backup JSON into an arbitrary directory (e.g. the shop's Google
/// Drive for Desktop folder), keeping only the newest 30 AgriMallPOS backup
/// files there. Other files in the folder are never touched.
/// Returns the full path.
#[tauri::command]
fn save_backup_to_dir(app: AppHandle, dir: String, filename: String, content: String) -> Result<String, String> {
    let dir = PathBuf::from(dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_backup_path(&dir, &filename);
    write_atomic(&path, &content)?;
    // rotation: keep newest 30 backup files (backup-pattern names only —
    // the folder may hold the user's unrelated files)
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| is_backup_file(p))
        .collect();
    files.sort();
    while files.len() > 30 {
        let old = files.remove(0);
        let _ = fs::remove_file(old);
    }
    let _ = app; // (dir is user-chosen; no app path lookup needed)
    Ok(path.to_string_lossy().to_string())
}

/// Save an arbitrary text file via the native Save dialog (CSV exports etc).
#[tauri::command]
fn save_text_file(app: AppHandle, filename: String, content: String) -> Result<String, String> {
    let picked = app
        .dialog()
        .file()
        .set_file_name(safe_name(&filename))
        .blocking_save_file();
    match picked {
        Some(fp) => {
            let path: PathBuf = fp
                .as_path()
                .ok_or_else(|| "no path".to_string())?
                .to_path_buf();
            write_atomic(&path, &content)?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Err("cancelled".to_string()),
    }
}

#[tauri::command]
fn win_minimize(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_maximize(window: Window) -> Result<(), String> {
    let m = window.is_maximized().map_err(|e| e.to_string())?;
    if m {
        window.unmaximize().map_err(|e| e.to_string())
    } else {
        window.maximize().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn win_close(window: Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_is_maximized(window: Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_start_dragging(window: Window) -> Result<(), String> {
    // Maximized window par start_dragging Windows par no-op hai — pehle
    // unmaximize karein, phir drag (v1.3.5: owner ka drag isi liye fail tha).
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    window.start_dragging().map_err(|e| e.to_string())
}

/// Persist the live DB JSON to the per-user app-data dir (survives restarts
/// even if WebView localStorage is ever cleared). Overwrites each time.
#[tauri::command]
fn save_local_db(app: AppHandle, content: String) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("agrimall-pos-local.json");
    write_atomic(&path, &content)?;
    Ok(path.to_string_lossy().to_string())
}

/// Read back the persisted live DB JSON, or empty string when none exists.
#[tauri::command]
fn load_local_db(app: AppHandle) -> Result<String, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("agrimall-pos-local.json");
    match fs::read_to_string(&path) {
        Ok(s) => Ok(s),
        Err(_) => Ok(String::new()),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            save_backup,
            save_backup_to_dir,
            save_text_file,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_is_maximized,
            win_start_dragging,
            save_local_db,
            load_local_db
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
