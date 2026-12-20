use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
}

fn state_path(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("window-state.json")
}

pub fn load(data_dir: &Path) -> Option<WindowState> {
    let raw = fs::read_to_string(state_path(data_dir)).ok()?;
    let saved: WindowState = serde_json::from_str(&raw).ok()?;
    if saved.width < 480 || saved.height < 360 || saved.width > 7680 || saved.height > 4320 {
        return None;
    }
    Some(saved)
}

fn is_position_on_any_monitor(win: &WebviewWindow, x: i32, y: i32, w: u32, h: u32) -> bool {
    let Ok(monitors) = win.available_monitors() else {
        return false;
    };
    let right = x.saturating_add(w as i32);
    let bottom = y.saturating_add(h as i32);
    monitors.into_iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let mx2 = pos.x.saturating_add(size.width as i32);
        let my2 = pos.y.saturating_add(size.height as i32);
        right > pos.x + 80 && x < mx2 - 80 && bottom > pos.y + 60 && y < my2 - 60
    })
}

pub fn restore(win: &WebviewWindow, data_dir: &Path) {
    let Some(saved) = load(data_dir) else {
        return;
    };
    let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
    if is_position_on_any_monitor(win, saved.x, saved.y, saved.width, saved.height) {
        let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
    } else {
        let _ = win.center();
    }
    if saved.maximized {
        let _ = win.maximize();
    }
}

pub fn save(win: &WebviewWindow, data_dir: &Path) {
    if win.is_minimized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false) {
        return;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let prev = load(data_dir);

    let (width, height, x, y) = if maximized {
        if let Some(p) = prev {
            (p.width, p.height, p.x, p.y)
        } else {
            (1280, 840, 120, 80)
        }
    } else {
        // Save inner_size so it matches restore()'s set_size() (inner/client area in Tauri v2)
        // without accumulating Win11 non-client frame pixels on every restart.
        let size = match win.inner_size() {
            Ok(s) if s.width >= 480 && s.height >= 360 => s,
            _ => return,
        };
        let pos = win.outer_position().unwrap_or(PhysicalPosition::new(120, 80));
        (size.width, size.height, pos.x, pos.y)
    };

    let next = WindowState {
        width,
        height,
        x,
        y,
        maximized,
    };
    if let Ok(json) = serde_json::to_string_pretty(&next) {
        let _ = fs::write(state_path(data_dir), json);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn window_state_roundtrip_and_bounds_guard() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("liubai_winstate_test_{stamp}"));
        fs::create_dir_all(&dir).unwrap();

        let valid = WindowState {
            width: 1280,
            height: 840,
            x: 120,
            y: 80,
            maximized: false,
        };
        fs::write(state_path(&dir), serde_json::to_string(&valid).unwrap()).unwrap();
        let loaded = load(&dir).expect("valid state should load");
        assert_eq!((loaded.width, loaded.height, loaded.x, loaded.y), (1280, 840, 120, 80));

        let too_small = WindowState {
            width: 200,
            height: 200,
            x: 0,
            y: 0,
            maximized: false,
        };
        fs::write(state_path(&dir), serde_json::to_string(&too_small).unwrap()).unwrap();
        assert!(load(&dir).is_none(), "undersized window state must be rejected");

        let _ = fs::remove_dir_all(&dir);
    }
}
