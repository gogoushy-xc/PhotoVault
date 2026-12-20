//! Pure math for video box-zoom / pan / aspect-locked mini window sizing,
//! plus a lightweight Win32 layered click-through viewfinder overlay used only
//! while dragging a zoom selection rectangle over native libmpv video.

pub(crate) fn fitted_video_size(cw: f64, ch: f64, vw: f64, vh: f64) -> (f64, f64) {
    if cw <= 1.0 || ch <= 1.0 {
        return (1.0, 1.0);
    }
    if vw <= 1.0 || vh <= 1.0 {
        return (cw, ch);
    }
    let (vr, cr) = (vw / vh, cw / ch);
    if vr > cr { (cw, cw / vr) } else { (ch * vr, ch) }
}

pub(crate) fn clamp_pan(cw: f64, ch: f64, w0: f64, h0: f64, scale: f64, pan_x: f64, pan_y: f64) -> (f64, f64) {
    let ws = (w0 * scale).max(1.0);
    let hs = (h0 * scale).max(1.0);
    let max_x = ((ws - cw) / (2.0 * ws)).max(0.0);
    let max_y = ((hs - ch) / (2.0 * hs)).max(0.0);
    (pan_x.clamp(-max_x, max_x), pan_y.clamp(-max_y, max_y))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn compute_box_zoom(
    cw: f64, ch: f64, vw: f64, vh: f64,
    cur_zoom: f64, cur_pan_x: f64, cur_pan_y: f64,
    x0: f64, y0: f64, x1: f64, y1: f64,
) -> Option<(f64, f64, f64, f64)> {
    if cw < 16.0 || ch < 16.0 {
        return None;
    }
    let (left, right) = (x0.min(x1).clamp(0.0, cw), x0.max(x1).clamp(0.0, cw));
    let (top, bottom) = (y0.min(y1).clamp(0.0, ch), y0.max(y1).clamp(0.0, ch));
    let (bw, bh) = (right - left, bottom - top);
    if bw < 16.0 || bh < 16.0 {
        return None;
    }
    let (w0, h0) = fitted_video_size(cw, ch, vw, vh);
    let cur_scale = 2.0_f64.powf(cur_zoom).clamp(1.0, 8.0);
    let u = ((left + right) * 0.5 - cw * 0.5) / (w0 * cur_scale) - cur_pan_x;
    let v = ((top + bottom) * 0.5 - ch * 0.5) / (h0 * cur_scale) - cur_pan_y;
    let next_scale = (cur_scale * (cw / bw).min(ch / bh)).clamp(1.0, 8.0);
    let (pan_x, pan_y) = clamp_pan(cw, ch, w0, h0, next_scale, -u, -v);
    Some((next_scale.log2(), pan_x, pan_y, next_scale))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn compute_pan_delta(
    cw: f64, ch: f64, vw: f64, vh: f64,
    cur_zoom: f64, cur_pan_x: f64, cur_pan_y: f64, dx: f64, dy: f64,
) -> (f64, f64) {
    let scale = 2.0_f64.powf(cur_zoom).clamp(1.0, 8.0);
    if scale <= 1.001 {
        return (0.0, 0.0);
    }
    let (w0, h0) = fitted_video_size(cw, ch, vw, vh);
    clamp_pan(cw, ch, w0, h0, scale, cur_pan_x + dx / (w0 * scale), cur_pan_y + dy / (h0 * scale))
}

pub(crate) fn clamp_mini_window_size(req_w: f64, req_h: f64, work_w: f64, work_h: f64) -> (f64, f64) {
    let mut w = if req_w.is_finite() && req_w > 1.0 { req_w } else { 420.0 };
    let mut h = if req_h.is_finite() && req_h > 1.0 { req_h } else { 240.0 };
    let ratio = (w / h).clamp(0.25, 4.0);
    let (max_w, max_h) = ((work_w * 0.78).max(320.0), (work_h * 0.78).max(240.0));
    if w > max_w || h > max_h {
        let s = (max_w / w).min(max_h / h);
        w *= s;
        h *= s;
    }
    if w < 180.0 {
        w = 180.0;
        h = w / ratio;
    }
    if h < 150.0 {
        h = 150.0;
        w = h * ratio;
    }
    if w > max_w || h > max_h {
        let s = (max_w / w).min(max_h / h);
        w *= s;
        h *= s;
    }
    (w.round().max(160.0), h.round().max(140.0))
}

#[cfg(target_os = "windows")]
pub(crate) mod overlay {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, ClientToScreen, CreatePen, CreateSolidBrush, DeleteObject, EndPaint, FillRect,
        InvalidateRect, LineTo, MoveToEx, SelectObject, UpdateWindow, PAINTSTRUCT, PS_SOLID,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect, RegisterClassExW,
        SetLayeredWindowAttributes, SetWindowPos, ShowWindow, HMENU, HWND_TOP, LWA_COLORKEY,
        SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE, WM_ERASEBKGND, WM_PAINT, WNDCLASSEXW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
    };

    const KEY_COLOR: COLORREF = COLORREF(0x00FF00FF);
    const ACCENT_BGR: COLORREF = COLORREF(0x00D26A5E);
    const WHITE_BGR: COLORREF = COLORREF(0x00FFFFFF);

    #[derive(Clone, Copy, Default)]
    struct OverlayBox {
        overlay_hwnd: isize,
        rect: Option<(i32, i32, i32, i32)>,
    }

    static REGISTERED: OnceLock<bool> = OnceLock::new();
    static BY_OWNER: OnceLock<Mutex<HashMap<isize, OverlayBox>>> = OnceLock::new();
    static OWNER_BY_OVERLAY: OnceLock<Mutex<HashMap<isize, isize>>> = OnceLock::new();

    fn by_owner() -> &'static Mutex<HashMap<isize, OverlayBox>> {
        BY_OWNER.get_or_init(|| Mutex::new(HashMap::new()))
    }
    fn owner_by_overlay() -> &'static Mutex<HashMap<isize, isize>> {
        OWNER_BY_OVERLAY.get_or_init(|| Mutex::new(HashMap::new()))
    }

    unsafe fn draw_rect_outline(hdc: windows::Win32::Graphics::Gdi::HDC, l: i32, t: i32, r: i32, b: i32) {
        let _ = MoveToEx(hdc, l, t, None);
        let _ = LineTo(hdc, r, t);
        let _ = LineTo(hdc, r, b);
        let _ = LineTo(hdc, l, b);
        let _ = LineTo(hdc, l, t);
    }

    unsafe extern "system" fn overlay_wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if msg == WM_ERASEBKGND {
            return LRESULT(1);
        }
        if msg == WM_PAINT {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            let mut cr = RECT::default();
            let _ = GetClientRect(hwnd, &mut cr);
            let key_brush = CreateSolidBrush(KEY_COLOR);
            let _ = FillRect(hdc, &cr, key_brush);
            let _ = DeleteObject(key_brush);

            let sel = owner_by_overlay()
                .lock().ok()
                .and_then(|m| m.get(&(hwnd.0 as isize)).copied())
                .and_then(|o| by_owner().lock().ok().and_then(|bm| bm.get(&o).and_then(|b| b.rect)));

            if let Some((l, t, r, b)) = sel {
                if r - l >= 4 && b - t >= 4 {
                    let pen_accent = CreatePen(PS_SOLID, 2, ACCENT_BGR);
                    let pen_white = CreatePen(PS_SOLID, 1, WHITE_BGR);
                    let pen_corner = CreatePen(PS_SOLID, 3, WHITE_BGR);
                    let old = SelectObject(hdc, pen_accent);
                    draw_rect_outline(hdc, l, t, r, b);
                    SelectObject(hdc, pen_white);
                    draw_rect_outline(hdc, l + 2, t + 2, (r - 2).max(l + 2), (b - 2).max(t + 2));
                    SelectObject(hdc, pen_corner);
                    let cl = ((r - l).min(b - t) / 4).clamp(6, 16);
                    for (ax, ay, bx, by, cx, cy) in [
                        (l, t + cl, l, t, l + cl, t),
                        (r - cl, t, r, t, r, t + cl),
                        (r, b - cl, r, b, r - cl, b),
                        (l + cl, b, l, b, l, b - cl),
                    ] {
                        let _ = MoveToEx(hdc, ax, ay, None);
                        let _ = LineTo(hdc, bx, by);
                        let _ = LineTo(hdc, cx, cy);
                    }
                    SelectObject(hdc, old);
                    let _ = DeleteObject(pen_corner);
                    let _ = DeleteObject(pen_white);
                    let _ = DeleteObject(pen_accent);
                }
            }
            let _ = EndPaint(hwnd, &ps);
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    fn ensure_class() {
        REGISTERED.get_or_init(|| unsafe {
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(overlay_wndproc),
                hInstance: HINSTANCE(hinst.0),
                lpszClassName: w!("LiubaiBoxZoomOverlay"),
                ..Default::default()
            };
            RegisterClassExW(&wc);
            true
        });
    }

    pub unsafe fn show_rect(owner_hwnd: HWND, x0: i32, y0: i32, x1: i32, y1: i32) {
        ensure_class();
        let owner_raw = owner_hwnd.0 as isize;
        let existing = by_owner().lock().ok().and_then(|m| m.get(&owner_raw).map(|b| b.overlay_hwnd)).unwrap_or(0);
        let ov_raw = if existing != 0 {
            existing
        } else {
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let ex = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            match CreateWindowExW(ex, w!("LiubaiBoxZoomOverlay"), w!(""), WS_POPUP, 0, 0, 1, 1, owner_hwnd, HMENU(std::ptr::null_mut()), HINSTANCE(hinst.0), None) {
                Ok(h) if !h.0.is_null() => {
                    let _ = SetLayeredWindowAttributes(h, KEY_COLOR, 255, LWA_COLORKEY);
                    let raw = h.0 as isize;
                    if let Ok(mut map) = owner_by_overlay().lock() { map.insert(raw, owner_raw); }
                    raw
                }
                _ => return,
            }
        };

        let mut cr = RECT::default();
        let _ = GetClientRect(owner_hwnd, &mut cr);
        let (cw, ch) = ((cr.right - cr.left).max(1), (cr.bottom - cr.top).max(1));
        let (l, r) = (x0.min(x1).clamp(0, cw - 1), x0.max(x1).clamp(0, cw - 1));
        let (t, b) = (y0.min(y1).clamp(0, ch - 1), y0.max(y1).clamp(0, ch - 1));
        if let Ok(mut map) = by_owner().lock() {
            map.insert(owner_raw, OverlayBox { overlay_hwnd: ov_raw, rect: Some((l, t, r, b)) });
        }
        let mut pt = POINT { x: 0, y: 0 };
        let _ = ClientToScreen(owner_hwnd, &mut pt);
        let ov_hwnd = HWND(ov_raw as *mut c_void);
        let _ = SetWindowPos(ov_hwnd, HWND_TOP, pt.x, pt.y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        let _ = InvalidateRect(ov_hwnd, None, true);
        let _ = UpdateWindow(ov_hwnd);
    }

    pub unsafe fn hide(owner_raw: isize) {
        let ov_raw = by_owner().lock().ok().and_then(|mut m| m.get_mut(&owner_raw).map(|b| { b.rect = None; b.overlay_hwnd })).unwrap_or(0);
        if ov_raw != 0 { let _ = ShowWindow(HWND(ov_raw as *mut c_void), SW_HIDE); }
    }

    pub unsafe fn destroy(owner_raw: isize) {
        let ov_raw = by_owner().lock().ok().and_then(|mut m| m.remove(&owner_raw).map(|b| b.overlay_hwnd)).unwrap_or(0);
        if ov_raw != 0 {
            if let Ok(mut map) = owner_by_overlay().lock() { map.remove(&ov_raw); }
            let _ = DestroyWindow(HWND(ov_raw as *mut c_void));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn box_zoom_bottom_right_quarter_reaches_exact_2x_and_clamped_pan() {
        let (zoom, pan_x, pan_y, scale) = compute_box_zoom(1600.0, 900.0, 1920.0, 1080.0, 0.0, 0.0, 0.0, 800.0, 450.0, 1600.0, 900.0).unwrap();
        assert!((scale - 2.0).abs() < 1e-6 && (zoom - 1.0).abs() < 1e-6);
        assert!((pan_x - (-0.25)).abs() < 1e-6 && (pan_y - (-0.25)).abs() < 1e-6);
    }

    #[test]
    fn box_zoom_supports_nested_zoom_and_rejects_tiny_boxes() {
        assert!(compute_box_zoom(1600.0, 900.0, 1600.0, 900.0, 0.0, 0.0, 0.0, 100.0, 100.0, 108.0, 108.0).is_none());
        let (z1, px1, py1, s1) = compute_box_zoom(1600.0, 900.0, 1600.0, 900.0, 0.0, 0.0, 0.0, 400.0, 225.0, 1200.0, 675.0).unwrap();
        let (z2, px2, py2, s2) = compute_box_zoom(1600.0, 900.0, 1600.0, 900.0, z1, px1, py1, 400.0, 225.0, 1200.0, 675.0).unwrap();
        assert!((s1 - 2.0).abs() < 1e-6 && (s2 - 4.0).abs() < 1e-6 && (z2 - 2.0).abs() < 1e-6);
        assert!(px2.abs() < 1e-6 && py2.abs() < 1e-6);
    }

    #[test]
    fn pan_delta_clamps_to_edges_and_locks_at_1x() {
        assert_eq!(compute_pan_delta(1600.0, 900.0, 1600.0, 900.0, 0.0, 0.0, 0.0, 200.0, 200.0), (0.0, 0.0));
        let (px, py) = compute_pan_delta(1600.0, 900.0, 1600.0, 900.0, 1.0, 0.0, 0.0, 9999.0, -9999.0);
        assert!((px - 0.25).abs() < 1e-6 && (py - (-0.25)).abs() < 1e-6);
    }

    #[test]
    fn clamp_mini_window_size_preserves_portrait_and_landscape_aspect() {
        let (pw, ph) = clamp_mini_window_size(240.0, 426.67, 1920.0, 1080.0);
        assert!((pw / ph - (9.0 / 16.0)).abs() < 0.01);
        let (lw, lh) = clamp_mini_window_size(2400.0, 1350.0, 1920.0, 1080.0);
        assert!(lw <= 1920.0 * 0.78 + 1.0 && lh <= 1080.0 * 0.78 + 1.0);
        assert!((lw / lh - (16.0 / 9.0)).abs() < 0.01);
    }
}
