use serde::Serialize;
use std::env;
use std::path::Path;
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const CLASSES: &str = r"HKCU\Software\Classes";
const PROGID: &str = "Liubai.Image";
const APP_ID: &str = "Liubai";
const APP_KEY: &str = r"HKCU\Software\Classes\Applications\Liubai.exe";
const CAPABILITIES: &str = r"HKCU\Software\Liubai\Capabilities";
const REGISTERED_APPS: &str = r"HKCU\Software\RegisteredApplications";
const FOLDER_MENU_KEY: &str = r"HKCU\Software\Classes\Directory\shell\Liubai";
const FOLDER_BG_MENU_KEY: &str = r"HKCU\Software\Classes\Directory\Background\shell\Liubai";

const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "webp", "avif", "gif", "bmp", "svg", "ico", "heic", "heif", "hif",
    "tif", "tiff", "mp4", "mov", "webm", "m4v", "mkv", "avi", "flv", "ts", "m2ts", "mts", "wmv", "rmvb", "rm", "mpg", "mpeg", "vob", "3gp", "ogv", "f4v", "asf", "divx",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellStatus {
    pub supported: bool,
    pub installed: bool,
    pub menu_installed: bool,
    pub open_with_installed: bool,
    pub default_registered: bool,
    pub path_matches: bool,
    pub executable: String,
    pub default_app_id: String,
}

fn exe_str() -> String {
    env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn run_reg(args: &[&str]) -> Result<String, String> {
    let out = Command::new("reg.exe")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).to_string())
    }
}

#[cfg(not(target_os = "windows"))]
fn run_reg(_args: &[&str]) -> Result<String, String> {
    Err("仅支持 Windows".to_string())
}

fn add_val(key: &str, name: &str, data: &str) -> Result<(), String> {
    run_reg(&["add", key, "/v", name, "/t", "REG_SZ", "/d", data, "/f"]).map(|_| ())
}

fn add_empty_val(key: &str, name: &str) -> Result<(), String> {
    run_reg(&["add", key, "/v", name, "/t", "REG_NONE", "/f"]).map(|_| ())
}

fn add_default(key: &str, data: &str) -> Result<(), String> {
    run_reg(&["add", key, "/ve", "/t", "REG_SZ", "/d", data, "/f"]).map(|_| ())
}

fn delete_key(key: &str) {
    let _ = run_reg(&["delete", key, "/f"]);
}

fn delete_val(key: &str, name: &str) {
    let _ = run_reg(&["delete", key, "/v", name, "/f"]);
}

fn query_key(key: &str, val: Option<&str>) -> Option<String> {
    match val {
        Some(v) => run_reg(&["query", key, "/v", v]).ok(),
        None => run_reg(&["query", key, "/ve"]).ok(),
    }
}

pub fn status() -> ShellStatus {
    let executable = exe_str();
    #[cfg(not(target_os = "windows"))]
    {
        return ShellStatus {
            supported: false,
            installed: false,
            menu_installed: false,
            open_with_installed: false,
            default_registered: false,
            path_matches: false,
            executable,
            default_app_id: APP_ID.to_string(),
        };
    }
    #[cfg(target_os = "windows")]
    {
        let menu_jpg = query_key(
            &format!(r"{}\SystemFileAssociations\.jpg\shell\Liubai\command", CLASSES),
            None,
        );
        let app_cmd = query_key(&format!(r"{}\shell\open\command", APP_KEY), None);
        let prog_cmd = query_key(&format!(r"{}\{}\shell\open\command", CLASSES, PROGID), None);
        let reg_app = query_key(REGISTERED_APPS, Some(APP_ID));
        let cap_jpg = query_key(&format!(r"{}\FileAssociations", CAPABILITIES), Some(".jpg"));

        let menu_installed = menu_jpg.is_some();
        let open_with_installed = app_cmd.is_some();
        let default_registered = reg_app.is_some() && cap_jpg.is_some();
        let lower_exe = executable.to_ascii_lowercase();
        let path_matches = prog_cmd
            .as_deref()
            .map(|s| s.to_ascii_lowercase().contains(&lower_exe))
            .unwrap_or(false);

        ShellStatus {
            supported: true,
            installed: menu_installed && open_with_installed && default_registered,
            menu_installed,
            open_with_installed,
            default_registered,
            path_matches,
            executable,
            default_app_id: APP_ID.to_string(),
        }
    }
}

pub fn install(include_folder_menu: bool) -> Result<ShellStatus, String> {
    let exe = exe_str();
    let cmd = format!("\"{}\" \"%1\"", exe);
    let icon = format!("\"{}\",0", exe);

    // 1. ProgID: Liubai.Image
    let prog_key = format!(r"{}\{}", CLASSES, PROGID);
    add_default(&prog_key, "留白图片")?;
    add_default(&format!(r"{}\DefaultIcon", prog_key), &icon)?;
    add_default(&format!(r"{}\shell\open\command", prog_key), &cmd)?;

    // 2. Applications\Liubai.exe (Open With)
    add_val(APP_KEY, "FriendlyAppName", "留白")?;
    add_default(&format!(r"{}\DefaultIcon", APP_KEY), &icon)?;
    add_default(&format!(r"{}\shell\open\command", APP_KEY), &cmd)?;

    // 3. Capabilities & RegisteredApplications (Windows 11 Default Apps)
    add_val(CAPABILITIES, "ApplicationName", "留白")?;
    add_val(CAPABILITIES, "ApplicationDescription", "轻快的本地图片浏览器")?;
    add_val(REGISTERED_APPS, APP_ID, r"Software\Liubai\Capabilities")?;

    for ext in IMAGE_EXTENSIONS {
        let dot_ext = format!(".{}", ext);
        add_empty_val(&format!(r"{}\SupportedTypes", APP_KEY), &dot_ext)?;
        add_val(&format!(r"{}\FileAssociations", CAPABILITIES), &dot_ext, PROGID)?;
        add_empty_val(&format!(r"{}\{}\OpenWithProgids", CLASSES, dot_ext), PROGID)?;

        let sfa = format!(r"{}\SystemFileAssociations\{}\shell\Liubai", CLASSES, dot_ext);
        add_default(&sfa, "使用 留白 查看")?;
        add_val(&sfa, "Icon", &icon)?;
        add_default(&format!(r"{}\command", sfa), &cmd)?;
    }

    if include_folder_menu {
        add_default(FOLDER_MENU_KEY, "使用 留白 浏览图片")?;
        add_val(FOLDER_MENU_KEY, "Icon", &icon)?;
        add_default(&format!(r"{}\command", FOLDER_MENU_KEY), &cmd)?;

        let bg_cmd = format!("\"{}\" \"%V\"", exe);
        add_default(FOLDER_BG_MENU_KEY, "使用 留白 浏览此文件夹")?;
        add_val(FOLDER_BG_MENU_KEY, "Icon", &icon)?;
        add_default(&format!(r"{}\command", FOLDER_BG_MENU_KEY), &bg_cmd)?;
    }

    Ok(status())
}

pub fn install_folder_menu_only() -> Result<ShellStatus, String> {
    let exe = exe_str();
    let cmd = format!("\"{}\" \"%1\"", exe);
    let icon = format!("\"{}\",0", exe);
    let bg_cmd = format!("\"{}\" \"%V\"", exe);

    add_default(FOLDER_MENU_KEY, "使用 留白 浏览图片")?;
    add_val(FOLDER_MENU_KEY, "Icon", &icon)?;
    add_default(&format!(r"{}\command", FOLDER_MENU_KEY), &cmd)?;

    add_default(FOLDER_BG_MENU_KEY, "使用 留白 浏览此文件夹")?;
    add_val(FOLDER_BG_MENU_KEY, "Icon", &icon)?;
    add_default(&format!(r"{}\command", FOLDER_BG_MENU_KEY), &bg_cmd)?;

    Ok(status())
}

pub fn remove() -> Result<ShellStatus, String> {
    delete_key(&format!(r"{}\{}", CLASSES, PROGID));
    delete_key(APP_KEY);
    delete_key(r"HKCU\Software\Liubai");
    delete_val(REGISTERED_APPS, APP_ID);
    delete_key(FOLDER_MENU_KEY);
    delete_key(FOLDER_BG_MENU_KEY);

    for ext in IMAGE_EXTENSIONS {
        let dot_ext = format!(".{}", ext);
        delete_val(&format!(r"{}\{}\OpenWithProgids", CLASSES, dot_ext), PROGID);
        delete_key(&format!(
            r"{}\SystemFileAssociations\{}\shell\Liubai",
            CLASSES, dot_ext
        ));
    }

    Ok(status())
}

pub fn open_default_apps() -> Result<(), String> {
    open::that("ms-settings:defaultapps").map_err(|e| e.to_string())
}

pub fn show_in_folder(file_path: &str) -> Result<(), String> {
    let p = Path::new(file_path);
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("explorer.exe");
        if p.is_dir() {
            cmd.arg(file_path);
        } else {
            // Use raw_arg so paths containing commas or spaces are quoted properly for explorer /select
            let safe = file_path.replace('"', "");
            cmd.raw_arg(format!("/select,\"{}\"", safe));
        }
        cmd.spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let target = p.parent().unwrap_or(p);
        open::that(target).map_err(|e| e.to_string())
    }
}
