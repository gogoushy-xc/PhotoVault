use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub exe_dir: PathBuf,
    pub data_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub demo_dir: PathBuf,
    pub is_portable: bool,
}

impl AppPaths {
    pub fn resolve() -> Self {
        let exe_path = env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
        let exe_dir = exe_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));

        let is_portable = exe_dir.join("PORTABLE").exists()
            || exe_dir.join("portable.txt").exists()
            || env::var("LIUBAI_PORTABLE").map(|v| v == "1").unwrap_or(false);

        let data_dir = if is_portable {
            exe_dir.join("data")
        } else {
            dirs::data_local_dir()
                .unwrap_or_else(|| exe_dir.clone())
                .join("Liubai")
        };

        let cache_dir = data_dir.join("media-cache");

        // Locate demo folder: next to exe, or in resources/demo, or project root demo
        let demo_candidates = [
            exe_dir.join("demo"),
            exe_dir.join("resources").join("demo"),
            exe_dir.join("..").join("..").join("demo"),
            PathBuf::from("demo"),
        ];
        let demo_dir = demo_candidates
            .into_iter()
            .find(|p| p.is_dir())
            .unwrap_or_else(|| exe_dir.join("demo"));

        let _ = fs::create_dir_all(&data_dir);
        let _ = fs::create_dir_all(cache_dir.join("thumbs"));
        let _ = fs::create_dir_all(cache_dir.join("previews"));
        let _ = fs::create_dir_all(cache_dir.join("full"));
        let _ = fs::create_dir_all(cache_dir.join("videos"));

        Self {
            exe_dir,
            data_dir,
            cache_dir,
            demo_dir,
            is_portable,
        }
    }
}

/// Must be called at the very start of main() before Tauri initializes WebView2,
/// ensuring localStorage / IndexedDB / WebView2 cache stay inside ./data/webview2.
pub fn configure_portable_env() {
    let paths = AppPaths::resolve();
    if paths.is_portable {
        let wv2 = paths.data_dir.join("webview2");
        let _ = fs::create_dir_all(&wv2);
        env::set_var("WEBVIEW2_USER_DATA_FOLDER", &wv2);
    }
}
