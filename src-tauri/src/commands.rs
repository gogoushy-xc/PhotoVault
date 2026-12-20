use crate::cache::{self, CacheStats};
use crate::ffmpeg::{self, VideoPlaybackInfo};
use crate::library::{
    self, BrowseResult, DirEntryInfo, LoadPathsResult, ScanResult, SystemRoots,
};
use crate::media::{self, DimensionsResult, LiveVideoResult, MediaUrlResult, MetadataResult};
use crate::mpv_engine::{self, MpvDetails, MpvStatus};
use crate::portable::AppPaths;
use crate::shell::{self, ShellStatus};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub paths: AppPaths,
    pub startup_target: Mutex<Option<String>>,
    pub scan_tokens: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub watcher: Mutex<Option<RecommendedWatcher>>,
    pub ui_zoom: Mutex<f64>,
    pub mini_payload: Mutex<Option<MiniWindowPayload>>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniWindowPayload {
    pub file_path: String,
    pub stream_path: String,
    pub name: String,
    pub current_time: f64,
    pub paused: bool,
    pub muted: bool,
    pub volume: f64,
    pub playback_rate: f64,
    pub theme: String,
    pub rtx_vsr: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniReturnEvent {
    pub file_path: Option<String>,
    pub current_time: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialInfo {
    pub version: String,
    pub platform: String,
    pub is_packaged: bool,
    pub is_portable: bool,
    pub executable: String,
    pub demo_dir: String,
    pub startup_target: Option<String>,
    pub e2e: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedTarget {
    pub kind: String,
    pub path: String,
    pub folder: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderCoverResponse {
    pub url: String,
    pub direct_count: usize,
    pub dir_mtime_ms: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashManyFailure {
    pub path: String,
    pub message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashManyResponse {
    pub trashed: Vec<String>,
    pub failed: Vec<TrashManyFailure>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressPayload {
    pub scan_id: String,
    pub folders: usize,
    pub images: usize,
    pub current: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderChangedPayload {
    pub folder: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearCacheResponse {
    pub removed: bool,
}

#[tauri::command]
pub fn app_initial(state: State<'_, AppState>) -> InitialInfo {
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let startup_target = state.startup_target.lock().ok().and_then(|g| g.clone());
    InitialInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: if cfg!(target_os = "windows") {
            "win32".to_string()
        } else {
            std::env::consts::OS.to_string()
        },
        is_packaged: !cfg!(debug_assertions),
        is_portable: state.paths.is_portable,
        executable: exe,
        demo_dir: state.paths.demo_dir.to_string_lossy().to_string(),
        startup_target,
        e2e: false,
    }
}

#[tauri::command]
pub fn app_resolve_path(target: String) -> Result<ResolvedTarget, String> {
    if target.trim().is_empty() {
        return Err("路径无效".to_string());
    }
    let p = PathBuf::from(&target);
    let clean = library::strip_verbatim(&fs::canonicalize(&p).unwrap_or(p));
    let meta = fs::metadata(&clean).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        let s = clean.to_string_lossy().to_string();
        return Ok(ResolvedTarget {
            kind: "folder".to_string(),
            path: s.clone(),
            folder: s,
        });
    }
    if meta.is_file() && library::is_supported_media(&clean) {
        let folder = clean
            .parent()
            .map(|d| d.to_string_lossy().to_string())
            .unwrap_or_default();
        return Ok(ResolvedTarget {
            kind: if library::is_supported_video(&clean) {
                "video".to_string()
            } else {
                "image".to_string()
            },
            path: clean.to_string_lossy().to_string(),
            folder,
        });
    }
    Err("仅支持图片、视频文件或文件夹".to_string())
}

#[tauri::command]
pub async fn dialog_open_folder(app: AppHandle) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("打开图片文件夹")
            .blocking_pick_folder()
            .and_then(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn dialog_open_files(app: AppHandle) -> Option<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("选择图片或视频")
            .add_filter("图片与视频", library::ALL_MEDIA_EXTENSIONS)
            .blocking_pick_files()
            .map(|list| {
                list.into_iter()
                    .filter_map(|fp| fp.into_path().ok())
                    .map(|p| p.to_string_lossy().to_string())
                    .collect()
            })
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn library_scan_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    folder: String,
    recursive: Option<bool>,
    scan_id: Option<String>,
) -> Result<ScanResult, String> {
    if folder.trim().is_empty() {
        return Err("文件夹路径无效".to_string());
    }
    let sid = scan_id.unwrap_or_default();
    let cancel = Arc::new(AtomicBool::new(false));
    if !sid.is_empty() {
        if let Ok(mut map) = state.scan_tokens.lock() {
            map.insert(sid.clone(), Arc::clone(&cancel));
        }
    }
    let rec = recursive.unwrap_or(false);
    let sid_clone = sid.clone();
    let app_clone = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        library::scan_folder(Path::new(&folder), rec, 50_000, &cancel, |folders, images, current| {
            if !sid_clone.is_empty() {
                let _ = app_clone.emit(
                    "library:scan-progress",
                    ScanProgressPayload {
                        scan_id: sid_clone.clone(),
                        folders,
                        images,
                        current: current.to_string(),
                    },
                );
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?;

    if !sid.is_empty() {
        if let Ok(mut map) = state.scan_tokens.lock() {
            map.remove(&sid);
        }
    }
    Ok(res)
}

#[tauri::command]
pub async fn library_load_paths(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    recursive: Option<bool>,
    scan_id: Option<String>,
) -> Result<LoadPathsResult, String> {
    if paths.is_empty() {
        return Err("没有可打开的文件".to_string());
    }
    let sid = scan_id.unwrap_or_default();
    let cancel = Arc::new(AtomicBool::new(false));
    if !sid.is_empty() {
        if let Ok(mut map) = state.scan_tokens.lock() {
            map.insert(sid.clone(), Arc::clone(&cancel));
        }
    }
    let rec = recursive.unwrap_or(false);
    let sid_clone = sid.clone();
    let app_clone = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        library::load_paths(&paths, rec, 50_000, &cancel, |folders, images, current| {
            if !sid_clone.is_empty() {
                let _ = app_clone.emit(
                    "library:scan-progress",
                    ScanProgressPayload {
                        scan_id: sid_clone.clone(),
                        folders,
                        images,
                        current: current.to_string(),
                    },
                );
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?;

    if !sid.is_empty() {
        if let Ok(mut map) = state.scan_tokens.lock() {
            map.remove(&sid);
        }
    }
    Ok(res)
}

#[tauri::command]
pub fn library_cancel_scan(state: State<'_, AppState>, scan_id: String) -> bool {
    if let Ok(map) = state.scan_tokens.lock() {
        if let Some(flag) = map.get(&scan_id) {
            flag.store(true, Ordering::Relaxed);
            return true;
        }
    }
    false
}

#[tauri::command]
pub async fn library_watch_folder(
    app: AppHandle,
    folder: Option<String>,
) -> bool {
    let app_for_task = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = app_for_task.try_state::<AppState>() else {
            return false;
        };
        if let Ok(mut guard) = state.watcher.lock() {
            *guard = None;
            if let Some(dir) = folder.filter(|s| !s.trim().is_empty()) {
                let folder_emit = dir.clone();
                let app_clone = app_for_task.clone();
                // Trailing-edge debounce: coalesce burst FS writes/deletes and always deliver final event
                let pending_seq = Arc::new(AtomicU64::new(0));
                match notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
                    if res.is_ok() {
                        let seq = pending_seq.fetch_add(1, Ordering::Relaxed) + 1;
                        let seq_ref = pending_seq.clone();
                        let app_t = app_clone.clone();
                        let folder_t = folder_emit.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_millis(320));
                            if seq_ref.load(Ordering::Relaxed) == seq {
                                let _ = app_t.emit(
                                    "library:folder-changed",
                                    FolderChangedPayload { folder: folder_t },
                                );
                            }
                        });
                    }
                }) {
                    Ok(mut w) => {
                        if let Err(err) = w.watch(Path::new(&dir), RecursiveMode::Recursive) {
                            mpv_engine::runtime_log(&format!(
                                "watch WARN: failed to watch {dir}: {err}"
                            ));
                        } else {
                            *guard = Some(w);
                        }
                    }
                    Err(err) => {
                        mpv_engine::runtime_log(&format!(
                            "watch WARN: failed to init watcher for {dir}: {err}"
                        ));
                    }
                }
            }
        }
        true
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub async fn fs_list_roots() -> SystemRoots {
    tauri::async_runtime::spawn_blocking(library::list_system_roots)
        .await
        .unwrap_or(SystemRoots {
            quick: vec![],
            drives: vec![],
        })
}

#[tauri::command]
pub async fn fs_list_subdirs(dir_path: String) -> Vec<DirEntryInfo> {
    if dir_path.trim().is_empty() {
        return vec![];
    }
    tauri::async_runtime::spawn_blocking(move || {
        library::list_subdirectories(Path::new(&dir_path)).unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn fs_browse_dir(dir_path: String) -> Result<BrowseResult, String> {
    if dir_path.trim().is_empty() {
        return Err("目录路径无效".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || library::browse_directory(Path::new(&dir_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn fs_folder_cover(
    state: State<'_, AppState>,
    dir_path: String,
) -> Result<Option<FolderCoverResponse>, String> {
    if dir_path.trim().is_empty() {
        return Ok(None);
    }
    let cache_dir = state.paths.cache_dir.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let cover = library::find_folder_cover(Path::new(&dir_path))?;
        let thumb = media::get_thumbnail(&cache_dir, &cover.image_path, 360).ok()?;
        Some(FolderCoverResponse {
            url: thumb.url,
            direct_count: cover.direct_count,
            dir_mtime_ms: cover.dir_mtime_ms,
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(res)
}

#[tauri::command]
pub async fn media_thumb(
    state: State<'_, AppState>,
    file_path: String,
    max: Option<u32>,
) -> Result<MediaUrlResult, String> {
    let cache_dir = state.paths.cache_dir.clone();
    let size = max.unwrap_or(360);
    // Cache hits return immediately with 0 semaphore wait; misses are bounded inside media.rs
    tauri::async_runtime::spawn_blocking(move || media::get_thumbnail(&cache_dir, &file_path, size))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_preview(
    state: State<'_, AppState>,
    file_path: String,
    max: Option<u32>,
) -> Result<MediaUrlResult, String> {
    let cache_dir = state.paths.cache_dir.clone();
    let size = max.unwrap_or(1600);
    tauri::async_runtime::spawn_blocking(move || media::get_preview(&cache_dir, &file_path, size))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_full(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<MediaUrlResult, String> {
    let cache_dir = state.paths.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || media::get_full_image(&cache_dir, &file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_meta(file_path: String) -> Result<MetadataResult, String> {
    tauri::async_runtime::spawn_blocking(move || media::get_metadata(&file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_dimensions(file_path: String) -> Result<DimensionsResult, String> {
    tauri::async_runtime::spawn_blocking(move || media::get_dimensions(&file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_live_video(file_path: String) -> Option<LiveVideoResult> {
    tauri::async_runtime::spawn_blocking(move || media::find_live_video(&file_path))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub async fn file_trash(file_path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        trash::delete(&file_path).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn file_trash_many(paths: Vec<String>) -> TrashManyResponse {
    tauri::async_runtime::spawn_blocking(move || {
        let valid: Vec<String> = paths
            .into_iter()
            .filter(|p| !p.trim().is_empty())
            .collect();
        if valid.is_empty() {
            return TrashManyResponse {
                trashed: vec![],
                failed: vec![],
            };
        }
        // Single Windows Shell batch delete (~10x faster than per-file SHFileOperation calls)
        if trash::delete_all(&valid).is_ok() {
            return TrashManyResponse {
                trashed: valid,
                failed: vec![],
            };
        }
        let mut trashed = Vec::new();
        let mut failed = Vec::new();
        for p in valid {
            match trash::delete(&p) {
                Ok(_) => trashed.push(p),
                Err(e) => failed.push(TrashManyFailure {
                    path: p,
                    message: e.to_string(),
                }),
            }
        }
        TrashManyResponse { trashed, failed }
    })
    .await
    .unwrap_or(TrashManyResponse {
        trashed: vec![],
        failed: vec![],
    })
}

#[tauri::command]
pub fn file_show(file_path: String) -> Result<bool, String> {
    shell::show_in_folder(&file_path)?;
    Ok(true)
}

#[tauri::command]
pub fn file_copy_path(file_path: String) -> Result<bool, String> {
    media::copy_text_to_clipboard(&file_path)?;
    Ok(true)
}

#[tauri::command]
pub async fn file_copy_image(file_path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        media::copy_image_to_clipboard(&file_path)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn app_open_external(url: String) -> Result<bool, String> {
    if !url.starts_with("https://") {
        return Err("仅支持 HTTPS 链接".to_string());
    }
    open::that(url).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn file_open_external(file_path: String) -> Result<bool, String> {
    if file_path.trim().is_empty() {
        return Err("文件路径无效".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&file_path);
        let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
        if !meta.is_file() || !library::is_supported_media(&p) {
            return Err("仅支持使用系统默认程序打开图片或视频文件".to_string());
        }
        open::that(&p).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn shell_status() -> Result<ShellStatus, String> {
    tauri::async_runtime::spawn_blocking(shell::status)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn shell_install() -> Result<ShellStatus, String> {
    tauri::async_runtime::spawn_blocking(|| shell::install(true))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn shell_remove() -> Result<ShellStatus, String> {
    tauri::async_runtime::spawn_blocking(shell::remove)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn shell_default_apps() -> Result<bool, String> {
    shell::open_default_apps()?;
    Ok(true)
}

#[tauri::command]
pub fn app_toggle_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    let cur = window.is_fullscreen().unwrap_or(false);
    let next = !cur;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    let _ = window.emit("app:fullscreen", next);
    Ok(next)
}

#[tauri::command]
pub fn app_exit_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    if window.is_fullscreen().unwrap_or(false) {
        window.set_fullscreen(false).map_err(|e| e.to_string())?;
    }
    let _ = window.emit("app:fullscreen", false);
    Ok(false)
}

#[tauri::command]
pub fn app_set_always_on_top(window: WebviewWindow, value: bool) -> Result<bool, String> {
    window.set_always_on_top(value).map_err(|e| e.to_string())?;
    Ok(window.is_always_on_top().unwrap_or(value))
}

#[tauri::command]
pub fn app_get_always_on_top(window: WebviewWindow) -> bool {
    window.is_always_on_top().unwrap_or(false)
}

#[tauri::command]
pub fn app_set_ui_zoom(
    window: WebviewWindow,
    state: State<'_, AppState>,
    value: f64,
) -> Result<f64, String> {
    let factor = value.clamp(1.0, 1.5);
    window.set_zoom(factor).map_err(|e| e.to_string())?;
    if let Ok(mut z) = state.ui_zoom.lock() {
        *z = factor;
    }
    Ok(factor)
}

#[tauri::command]
pub fn app_get_ui_zoom(state: State<'_, AppState>) -> f64 {
    state.ui_zoom.lock().map(|g| *g).unwrap_or(1.0)
}

#[tauri::command]
pub async fn cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    let cache_dir = state.paths.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || cache::get_cache_stats(&cache_dir))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cache_clear(state: State<'_, AppState>) -> Result<ClearCacheResponse, String> {
    let cache_dir = state.paths.cache_dir.clone();
    let removed = tauri::async_runtime::spawn_blocking(move || cache::clear_cache(&cache_dir))
        .await
        .map_err(|e| e.to_string())?;
    Ok(ClearCacheResponse { removed })
}

#[tauri::command]
pub async fn video_prepare_playback(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<VideoPlaybackInfo, String> {
    let cache_dir = state.paths.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ffmpeg::prepare_playback(Path::new(&file_path), &cache_dir)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn video_subtitle_vtt(file_path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ffmpeg::load_sibling_subtitle_vtt(Path::new(&file_path))
    })
    .await
    .map_err(|e| e.to_string())
}

static MINI_RETURNING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub async fn mini_window_open(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: MiniWindowPayload,
) -> Result<bool, String> {
    MINI_RETURNING.store(false, Ordering::SeqCst);
    mpv_engine::runtime_log(&format!(
        "mini_window_open: path=\"{}\" t={:.2}",
        payload.file_path, payload.current_time
    ));
    if let Ok(mut guard) = state.mini_payload.lock() {
        *guard = Some(payload.clone());
    }

    if let Some(win) = app.get_webview_window("mini-player") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_always_on_top(true);
        let _ = win.emit("mini:load", &payload);
        return Ok(true);
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "mini-player",
        WebviewUrl::App("mini-window.html".into()),
    )
    .title("留白 — 悬浮播放器")
    .inner_size(420.0, 260.0)
    .min_inner_size(160.0, 140.0)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true)
    .shadow(true)
    .visible(true)
    .build()
    .map_err(|e| e.to_string())?;

    if let Ok(Some(monitor)) = win.current_monitor() {
        let m_pos = monitor.position();
        let m_size = monitor.size();
        let scale = monitor.scale_factor();
        let win_w = (420.0 * scale) as i32;
        let win_h = (260.0 * scale) as i32;
        let margin = (24.0 * scale) as i32;
        let taskbar = (64.0 * scale) as i32;
        let x = m_pos.x + (m_size.width as i32) - win_w - margin;
        let y = m_pos.y + (m_size.height as i32) - win_h - taskbar;
        let _ = win.set_position(PhysicalPosition::new(x.max(m_pos.x), y.max(m_pos.y)));
    }

    let app_for_close = app.clone();
    win.on_window_event(move |event| match event {
        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
            mpv_engine::sync_parent_geometry(&app_for_close, "mini");
        }
        tauri::WindowEvent::Destroyed => {
            let returning = MINI_RETURNING.swap(false, Ordering::SeqCst);
            mpv_engine::runtime_log(&format!(
                "mini_window_destroyed: returning={returning}"
            ));
            // Never lock SLOTS or call mpv_terminate_destroy synchronously on the Win32 UI thread
            let app_bg = app_for_close.clone();
            std::thread::spawn(move || {
                let _ = mpv_engine::destroy_slot(&app_bg, "mini");
            });
            if let Some(st) = app_for_close.try_state::<AppState>() {
                if let Ok(mut guard) = st.mini_payload.lock() {
                    *guard = None;
                }
            }
            if !returning {
                if let Some(main_win) = app_for_close.get_webview_window("main") {
                    let _ = main_win.emit("mini:closed", true);
                }
            }
        }
        _ => {}
    });

    // Emit after brief boot delay in case the window finished mounting after creation
    let win_clone = win.clone();
    let payload_clone = payload.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(320));
        let _ = win_clone.emit("mini:load", &payload_clone);
    });

    Ok(true)
}

#[tauri::command]
pub fn mini_window_get_state(state: State<'_, AppState>) -> Option<MiniWindowPayload> {
    state.mini_payload.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub async fn mini_window_close(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    MINI_RETURNING.store(false, Ordering::SeqCst);
    mpv_engine::runtime_log("mini_window_close requested");
    if let Ok(mut guard) = state.mini_payload.lock() {
        *guard = None;
    }
    if let Some(win) = app.get_webview_window("mini-player") {
        let _ = win.close();
    } else if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("mini:closed", true);
    }
    Ok(true)
}

#[tauri::command]
pub async fn mini_window_focus_main(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: Option<String>,
    current_time: Option<f64>,
) -> Result<bool, String> {
    let saved_payload = state.mini_payload.lock().ok().and_then(|mut g| g.take());
    let live_status = tauri::async_runtime::spawn_blocking(|| mpv_engine::get_status("mini"))
        .await
        .ok();
    let resolved_path = file_path
        .filter(|s| !s.trim().is_empty())
        .or_else(|| live_status.as_ref().and_then(|s| s.path.clone()))
        .or_else(|| saved_payload.as_ref().map(|p| p.file_path.clone()));
    let resolved_time = current_time
        .filter(|t| t.is_finite() && *t > 0.0)
        .or_else(|| {
            live_status
                .as_ref()
                .map(|s| s.time_pos)
                .filter(|t| t.is_finite() && *t > 0.0)
        })
        .or_else(|| saved_payload.as_ref().map(|p| p.current_time))
        .unwrap_or(0.0);

    MINI_RETURNING.store(true, Ordering::SeqCst);
    mpv_engine::runtime_log(&format!(
        "mini_window_focus_main: path={:?} t={:.2}",
        resolved_path, resolved_time
    ));

    let app_destroy = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || mpv_engine::destroy_slot(&app_destroy, "mini")).await;
    if let Some(mini) = app.get_webview_window("mini-player") {
        let _ = mini.close();
    } else {
        MINI_RETURNING.store(false, Ordering::SeqCst);
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        let _ = main_win.emit(
            "mini:return",
            MiniReturnEvent {
                file_path: resolved_path,
                current_time: resolved_time,
            },
        );
    }
    Ok(true)
}

#[tauri::command]
pub async fn video_transcode_fallback(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<VideoPlaybackInfo, String> {
    let cache_dir = state.paths.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ffmpeg::transcode_fallback(Path::new(&file_path), &cache_dir)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn mini_window_step(app: AppHandle, delta: i32) -> Result<bool, String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("mini:step", delta);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub async fn mini_window_set_size(
    app: AppHandle,
    width: f64,
    height: f64,
) -> Result<(f64, f64), String> {
    let Some(win) = app.get_webview_window("mini-player") else {
        return Ok((width, height));
    };
    let (work_w, work_h, scale, m_pos, m_size) = if let Ok(Some(mon)) = win.current_monitor() {
        let sc = mon.scale_factor().max(1.0);
        let sz = mon.size();
        let pos = mon.position();
        (sz.width as f64 / sc, sz.height as f64 / sc, sc, Some(*pos), Some(*sz))
    } else {
        (1920.0, 1080.0, 1.0, None, None)
    };
    let (tw, th) = crate::video_zoom::clamp_mini_window_size(width, height, work_w, work_h);
    let _ = win.set_size(tauri::LogicalSize::new(tw, th));
    if let (Some(mp), Some(ms), Ok(cur_pos)) = (m_pos, m_size, win.outer_position()) {
        let pw = (tw * scale).round() as i32;
        let ph = (th * scale).round() as i32;
        let max_x = mp.x + (ms.width as i32) - pw - 8;
        let max_y = mp.y + (ms.height as i32) - ph - 48;
        let nx = cur_pos.x.clamp(mp.x + 8, max_x.max(mp.x + 8));
        let ny = cur_pos.y.clamp(mp.y + 8, max_y.max(mp.y + 8));
        if nx != cur_pos.x || ny != cur_pos.y {
            let _ = win.set_position(PhysicalPosition::new(nx, ny));
        }
    }
    mpv_engine::sync_parent_geometry(&app, "mini");
    Ok((tw, th))
}

#[tauri::command]
pub async fn mpv_status(slot: Option<String>) -> MpvStatus {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::get_status(&s))
        .await
        .unwrap_or_default()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mpv_load(
    app: AppHandle,
    slot: Option<String>,
    window_label: Option<String>,
    file_path: String,
    start_time: Option<f64>,
    muted: Option<bool>,
    volume: Option<f64>,
    playback_rate: Option<f64>,
    rtx_vsr: Option<bool>,
    display_height: Option<i64>,
) -> Result<MpvStatus, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    let w = window_label.unwrap_or_else(|| "main".to_string());
    let load_seq = mpv_engine::begin_slot_load(&s);
    tauri::async_runtime::spawn_blocking(move || {
        mpv_engine::load_file_with_seq(
            &app,
            &s,
            &w,
            &file_path,
            start_time.unwrap_or(0.0),
            muted.unwrap_or(true),
            volume.unwrap_or(0.85),
            playback_rate.unwrap_or(1.0),
            rtx_vsr.unwrap_or(true),
            display_height.unwrap_or(1440),
            load_seq,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mpv_set_bounds(
    app: AppHandle,
    slot: Option<String>,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    visible: Option<bool>,
) -> Result<bool, String> {
    mpv_engine::set_bounds(
        &app,
        slot.as_deref().unwrap_or("main"),
        x,
        y,
        width,
        height,
        visible.unwrap_or(true),
    )
}

#[tauri::command]
pub async fn mpv_hide(
    app: AppHandle,
    slot: Option<String>,
    pause: Option<bool>,
) -> Result<bool, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    let p = pause.unwrap_or(true);
    let op_seq = mpv_engine::next_slot_op_seq();
    tauri::async_runtime::spawn_blocking(move || mpv_engine::hide_slot_with_seq(&app, &s, p, op_seq))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_command(slot: Option<String>, args: Vec<String>) -> Result<bool, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::command(&s, args))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_set_property(
    slot: Option<String>,
    name: String,
    value: serde_json::Value,
) -> Result<bool, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::set_property(&s, &name, value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_set_rtx_vsr(
    slot: Option<String>,
    enabled: bool,
    display_height: Option<i64>,
) -> Result<MpvStatus, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    let h = display_height.unwrap_or(1440);
    tauri::async_runtime::spawn_blocking(move || mpv_engine::set_rtx_vsr(&s, enabled, h))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_set_scale_quality(
    slot: Option<String>,
    quality: String,
) -> Result<mpv_engine::MpvStatus, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    let q = if quality.eq_ignore_ascii_case("sharp") { "sharp" } else { "balanced" };
    mpv_engine::set_scale_quality(&s, q)
}

#[tauri::command]
pub async fn mpv_set_hdr_config(
    slot: Option<String>,
    hdr_passthrough: bool,
    rtx_hdr: bool,
) -> Result<MpvStatus, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        mpv_engine::set_hdr_config(&s, hdr_passthrough, rtx_hdr)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_get_details(slot: Option<String>) -> MpvDetails {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::get_details(&s))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn mpv_screenshot(slot: Option<String>) -> Result<String, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::take_screenshot(&s))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_set_zoom_mode(
    app: AppHandle,
    slot: Option<String>,
    enabled: bool,
) -> Result<bool, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::set_zoom_mode(&app, &s, enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mpv_reset_zoom(app: AppHandle, slot: Option<String>) -> Result<bool, String> {
    let s = slot.unwrap_or_else(|| "main".to_string());
    tauri::async_runtime::spawn_blocking(move || mpv_engine::reset_zoom(&app, &s))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn dialog_open_subtitle(app: AppHandle) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("加载外挂字幕")
            .add_filter("字幕文件", &["srt", "ass", "ssa", "vtt", "sub", "idx", "sup"])
            .blocking_pick_file()
            .and_then(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub fn app_log_client_error(source: String, message: String) {
    mpv_engine::runtime_log(&format!("frontend [{source}]: {message}"));
}
