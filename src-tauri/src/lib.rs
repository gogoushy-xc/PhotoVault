pub mod cache;
pub mod commands;
pub mod ffmpeg;
pub mod library;
pub mod media;
pub mod mpv_engine;
pub mod portable;
pub mod raw_preview;
pub mod shell;
pub mod stream;
pub mod video_thumb;
pub mod video_zoom;
pub mod wic;
pub mod window_state;

use commands::AppState;
use portable::AppPaths;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use tauri::{Emitter, Manager};

fn extract_arg_target(args: &[String], demo_dir: &Path) -> Option<String> {
    if args.iter().any(|a| a == "--demo") {
        return Some(demo_dir.to_string_lossy().to_string());
    }
    for raw in args.iter().skip(1) {
        if raw.is_empty() || raw.starts_with("--") {
            continue;
        }
        let p = PathBuf::from(raw);
        if let Ok(meta) = std::fs::metadata(&p) {
            if meta.is_dir() || (meta.is_file() && library::is_supported_media(&p)) {
                let clean = library::strip_verbatim(&std::fs::canonicalize(&p).unwrap_or(p));
                return Some(clean.to_string_lossy().to_string());
            }
        }
    }
    None
}

pub fn run() {
    // v3.0: Do NOT inject DirectCompositionVideoOverlays into WebView2 (triggers Win11 + NVIDIA MPO desktop stutter).
    // Native D3D11 video decoding & NVIDIA RTX VSR are handled cleanly by embedded libmpv-2.dll.

    let paths = AppPaths::resolve();
    let args: Vec<String> = std::env::args().collect();
    let initial_target = extract_arg_target(&args, &paths.demo_dir);

    // Background cache bucket sweep on startup
    let sweep_dir = paths.cache_dir.clone();
    thread::spawn(move || {
        cache::sweep_buckets(&sweep_dir);
    });

    let demo_for_single = paths.demo_dir.clone();
    let state = AppState {
        paths,
        startup_target: Mutex::new(initial_target),
        scan_tokens: Mutex::new(HashMap::new()),
        watcher: Mutex::new(None),
        ui_zoom: Mutex::new(1.0),
        mini_payload: Mutex::new(None),
    };

    tauri::Builder::default()
        .register_uri_scheme_protocol("stream", |_ctx, request| {
            stream::handle_request(request)
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(move |app, argv, _cwd| {
            if let Some(target) = extract_arg_target(&argv, &demo_for_single) {
                let _ = app.emit("app:open-target", target);
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .manage(state)
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let data_dir = app.state::<AppState>().paths.data_dir.clone();
                window_state::restore(&win, &data_dir);
                let win_for_close = win.clone();
                let app_for_close = app.handle().clone();
                static CLOSING: std::sync::atomic::AtomicBool =
                    std::sync::atomic::AtomicBool::new(false);
                win.on_window_event(move |event| match event {
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                        mpv_engine::sync_parent_geometry(&app_for_close, "main");
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        if CLOSING.swap(true, std::sync::atomic::Ordering::SeqCst) {
                            return;
                        }
                        window_state::save(&win_for_close, &data_dir);
                        if let Some(st) = app_for_close.try_state::<AppState>() {
                            if let Ok(mut tokens) = st.scan_tokens.lock() {
                                for flag in tokens.values() {
                                    flag.store(true, std::sync::atomic::Ordering::Relaxed);
                                }
                                tokens.clear();
                            }
                            if let Ok(mut watcher) = st.watcher.lock() {
                                *watcher = None;
                            }
                        }
                        ffmpeg::kill_active_processes();
                        if let Some(mini) = app_for_close.get_webview_window("mini-player") {
                            let _ = mini.close();
                        }
                        if let Some(rx) = mpv_engine::shutdown_all_async(&app_for_close) {
                            api.prevent_close();
                            let _ = win_for_close.hide();
                            let app_exit = app_for_close.clone();
                            thread::spawn(move || {
                                let _ = rx.recv_timeout(std::time::Duration::from_millis(600));
                                app_exit.exit(0);
                            });
                        } else {
                            app_for_close.exit(0);
                        }
                    }
                    _ => {}
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_initial,
            commands::app_resolve_path,
            commands::dialog_open_folder,
            commands::dialog_open_files,
            commands::library_scan_folder,
            commands::library_load_paths,
            commands::library_cancel_scan,
            commands::library_watch_folder,
            commands::fs_list_roots,
            commands::fs_list_subdirs,
            commands::fs_browse_dir,
            commands::fs_folder_cover,
            commands::media_thumb,
            commands::media_preview,
            commands::media_full,
            commands::media_meta,
            commands::media_dimensions,
            commands::media_live_video,
            commands::file_trash,
            commands::file_trash_many,
            commands::file_show,
            commands::file_copy_path,
            commands::file_copy_image,
            commands::file_open_external,
            commands::app_open_external,
            commands::shell_status,
            commands::shell_install,
            commands::shell_remove,
            commands::shell_default_apps,
            commands::app_toggle_fullscreen,
            commands::app_exit_fullscreen,
            commands::app_set_always_on_top,
            commands::app_get_always_on_top,
            commands::app_set_ui_zoom,
            commands::app_get_ui_zoom,
            commands::cache_stats,
            commands::cache_clear,
            commands::video_prepare_playback,
            commands::video_subtitle_vtt,
            commands::mini_window_open,
            commands::mini_window_get_state,
            commands::mini_window_close,
            commands::mini_window_focus_main,
            commands::video_transcode_fallback,
            commands::mini_window_step,
            commands::mini_window_set_size,
            commands::mpv_status,
            commands::mpv_load,
            commands::mpv_set_bounds,
            commands::mpv_hide,
            commands::mpv_command,
            commands::mpv_set_property,
            commands::mpv_set_rtx_vsr,
            commands::mpv_set_hdr_config,
            commands::mpv_set_scale_quality,
            commands::mpv_get_details,
            commands::mpv_screenshot,
            commands::mpv_set_zoom_mode,
            commands::mpv_reset_zoom,
            commands::dialog_open_subtitle,
            commands::app_log_client_error,
        ])
        .run(tauri::generate_context!())
        .expect("启动 留白 (Liubai) 失败");
}
