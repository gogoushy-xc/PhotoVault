use serde::Serialize;
use std::collections::HashMap;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

#[cfg(target_os = "windows")]
use tauri::{Emitter, Manager};

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MpvTrackInfo {
    pub id: i64,
    pub track_type: String,
    pub title: String,
    pub lang: String,
    pub codec: String,
    pub selected: bool,
    pub external: bool,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MpvDetails {
    pub available: bool,
    pub path: Option<String>,
    pub video_width: i64,
    pub video_height: i64,
    pub fps: f64,
    pub video_bitrate: i64,
    pub audio_bitrate: i64,
    pub video_codec: String,
    pub audio_codec: String,
    pub hwdec_current: String,
    pub pixelformat: String,
    pub hdr_type: String,
    pub audio_channels: i64,
    pub audio_samplerate: i64,
    pub rotate: i64,
    pub loop_file: String,
    pub ab_loop_a: Option<f64>,
    pub ab_loop_b: Option<f64>,
    pub tracks: Vec<MpvTrackInfo>,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MpvStatus {
    pub available: bool,
    pub dll_path: Option<String>,
    pub active: bool,
    pub visible: bool,
    pub path: Option<String>,
    pub paused: bool,
    pub muted: bool,
    pub volume: f64,
    pub playback_rate: f64,
    pub time_pos: f64,
    pub duration: f64,
    pub video_width: i64,
    pub video_height: i64,
    pub display_width: i64,
    pub display_height: i64,
    pub video_zoom_scale: f64,
    pub box_zoom_mode: bool,
    pub hwdec_current: String,
    pub video_codec: String,
    pub audio_codec: String,
    pub rtx_vsr_enabled: bool,
    pub rtx_vsr_active: bool,
    pub rtx_vsr_scale: f64,
    pub rtx_vsr_status_text: String,
    pub hdr_passthrough_enabled: bool,
    pub hdr_output_active: bool,
    pub rtx_hdr_enabled: bool,
    pub rtx_hdr_active: bool,
    pub display_hdr_active: bool,
    pub hdr_status_text: String,
    pub eof_reached: bool,
    pub frame_ready: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvWheelEvent {
    slot: String,
    delta: i32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvPointerEvent {
    slot: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvActivityEvent {
    slot: String,
    y: i32,
    height: i32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvZoomEvent {
    slot: String,
    scale: f64,
    pan_x: f64,
    pan_y: f64,
    box_zoom_mode: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MpvContextMenuEvent {
    slot: String,
    x: i32,
    y: i32,
}

pub(crate) fn normalize_mpv_path(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"))
        .or_else(|| trimmed.strip_prefix(r"\\?\").map(|s| s.to_string()))
        .unwrap_or_else(|| trimmed.to_string());
    stripped.replace('\\', "/").to_ascii_lowercase()
}

pub(crate) fn is_high_bit_or_hdr_params(
    pix: &str,
    hw_pix: &str,
    colormatrix: &str,
    gamma: &str,
    primaries: &str,
) -> bool {
    let pix = pix.trim().to_ascii_lowercase();
    let hw_pix = hw_pix.trim().to_ascii_lowercase();
    let cm = colormatrix.trim().to_ascii_lowercase();
    let gamma = gamma.trim().to_ascii_lowercase();
    let primaries = primaries.trim().to_ascii_lowercase();
    let has_high_bit = |fmt: &str| {
        if fmt.is_empty()
            || matches!(
                fmt,
                "d3d11"
                    | "dxva2_vld"
                    | "nv12"
                    | "nv21"
                    | "yuv420p"
                    | "yuvj420p"
                    | "yuv422p"
                    | "yuv444p"
                    | "yuyv422"
                    | "bgra"
                    | "rgba"
                    | "bgr0"
                    | "rgb0"
            )
        {
            return false;
        }
        fmt.contains("p010")
            || fmt.contains("p016")
            || fmt.contains("p210")
            || fmt.contains("p216")
            || fmt.contains("p410")
            || fmt.contains("p416")
            || fmt.contains("p10")
            || fmt.contains("p12")
            || fmt.contains("p16")
            || fmt.contains("10le")
            || fmt.contains("10be")
            || fmt.contains("12le")
            || fmt.contains("12be")
            || fmt.contains("16le")
            || fmt.contains("16be")
            || fmt.contains("y210")
            || fmt.contains("y212")
            || fmt.contains("y216")
            || fmt.contains("y410")
            || fmt.contains("y412")
            || fmt.contains("y416")
            || fmt.contains("xv30")
            || fmt.contains("xv36")
            || fmt.contains("xv48")
            || fmt.contains("bgr10")
            || fmt.contains("rgb10")
            || fmt.contains("rgba64")
            || fmt.contains("f16")
            || fmt.contains("f32")
            || fmt.contains("float")
    };
    let is_high_bit = has_high_bit(&pix) || has_high_bit(&hw_pix);
    let is_hdr = matches!(
        gamma.as_str(),
        "pq" | "hlg" | "arib-std-b67" | "st2084" | "dolbyvision" | "v-log" | "s-log1" | "s-log2"
    ) || primaries.contains("2020")
        || primaries.contains("dovi")
        || cm.contains("dolbyvision")
        || cm.contains("2020")
        || cm.contains("ictcp");
    is_high_bit || is_hdr
}

pub(crate) fn is_hdr_stream_params(colormatrix: &str, gamma: &str, primaries: &str) -> bool {
    let cm = colormatrix.trim().to_ascii_lowercase();
    let gm = gamma.trim().to_ascii_lowercase();
    let pr = primaries.trim().to_ascii_lowercase();
    matches!(
        gm.as_str(),
        "pq" | "hlg" | "st2084" | "arib-std-b67" | "dolbyvision" | "dovi"
    ) || cm.contains("dolby")
        || cm.contains("bt.2020")
        || cm.contains("bt.2100")
        || pr.contains("bt.2020")
}

pub(crate) fn scale_quality_options(sharp: bool) -> [(&'static str, &'static str); 6] {
    if sharp {
        [
            ("scale", "ewa_lanczossharp"),
            ("cscale", "ewa_lanczossoft"),
            ("dscale", "mitchell"),
            ("correct-downscaling", "yes"),
            ("linear-downscaling", "yes"),
            ("sigmoid-upscaling", "yes"),
        ]
    } else {
        [
            ("scale", "spline36"),
            ("cscale", "bilinear"),
            ("dscale", "mitchell"),
            ("correct-downscaling", "yes"),
            ("linear-downscaling", "yes"),
            ("sigmoid-upscaling", "no"),
        ]
    }
}

pub(crate) fn is_display_hdr_active(target_max_luma: f64, target_gamma: &str) -> bool {
    let tg = target_gamma.trim().to_ascii_lowercase();
    target_max_luma > 205.0 || matches!(tg.as_str(), "pq" | "hlg" | "scrgb" | "linear")
}

pub(crate) fn build_d3d11vpp_filter(vsr_scale: f64, enable_rtx_hdr: bool) -> Option<String> {
    if vsr_scale > 1.0 && enable_rtx_hdr {
        Some(format!(
            "d3d11vpp=scale={vsr_scale:.1}:scaling-mode=nvidia:nvidia-true-hdr"
        ))
    } else if vsr_scale > 1.0 {
        Some(format!("d3d11vpp=scale={vsr_scale:.1}:scaling-mode=nvidia"))
    } else if enable_rtx_hdr {
        Some("d3d11vpp=nvidia-true-hdr".to_string())
    } else {
        None
    }
}

/// Fail-closed gate for NVIDIA d3d11vpp RTX VSR: only returns true when decoded stream
/// parameters are already populated and explicitly confirmed to be 8-bit SDR.
/// Prevents frame #1 corruption (blue/purple tint) on 10-bit P010 / Dolby Vision / HDR videos.
pub(crate) fn is_confirmed_8bit_sdr(
    pix: &str,
    hw_pix: &str,
    colormatrix: &str,
    gamma: &str,
    primaries: &str,
) -> bool {
    if is_high_bit_or_hdr_params(pix, hw_pix, colormatrix, gamma, primaries) {
        return false;
    }
    let pix = pix.trim().to_ascii_lowercase();
    let hw_pix = hw_pix.trim().to_ascii_lowercase();
    let eff = if !hw_pix.is_empty() {
        hw_pix.as_str()
    } else if !pix.is_empty() && pix != "d3d11" && pix != "dxva2_vld" {
        pix.as_str()
    } else {
        return false;
    };
    matches!(
        eff,
        "nv12" | "yuv420p" | "yuvj420p" | "bgra" | "rgba" | "bgr0" | "rgb0"
    )
}

pub(crate) fn rotated_source_height(vw: i64, vh: i64, rot: i64) -> i64 {
    let r = rot.rem_euclid(360);
    if (r == 90 || r == 270) && vw > 0 {
        vw
    } else {
        vh
    }
}

/// Returns true only when libmpv has opened the expected file, configured the VO with non-zero
/// output dimensions, and delivered an active playback timestamp (prevents showing the previous
/// video's keep-open tail frame on a newly scrolled Feed card).
#[allow(clippy::too_many_arguments)]
pub(crate) fn is_frame_ready(
    expected_path: Option<&str>,
    active_path: &str,
    idle_active: bool,
    core_idle: bool,
    paused: bool,
    eof_reached: bool,
    vo_configured: bool,
    has_playback_time: bool,
    out_w: i64,
    out_h: i64,
) -> bool {
    let Some(expected) = expected_path.filter(|s| !s.trim().is_empty()) else {
        return false;
    };
    if active_path.trim().is_empty()
        || normalize_mpv_path(active_path) != normalize_mpv_path(expected)
    {
        return false;
    }
    if idle_active || !vo_configured || !has_playback_time || out_w <= 0 || out_h <= 0 {
        return false;
    }
    !core_idle || paused || eof_reached
}

static MPV_OP_SEQ: AtomicU64 = AtomicU64::new(1);
static SLOT_LATEST_LOAD_SEQ: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn slot_latest_load_seq_map() -> &'static Mutex<HashMap<String, u64>> {
    SLOT_LATEST_LOAD_SEQ.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Reserve a monotonically increasing sequence number for a newly arriving `mpv_load` IPC call.
pub fn begin_slot_load(slot: &str) -> u64 {
    let seq = MPV_OP_SEQ.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut map) = slot_latest_load_seq_map().lock() {
        map.insert(slot.to_string(), seq);
    }
    seq
}

/// Reserve a sequence number for an arriving `mpv_hide` IPC call so it cannot outrace a newer load.
pub fn next_slot_op_seq() -> u64 {
    MPV_OP_SEQ.fetch_add(1, Ordering::SeqCst)
}

pub fn is_slot_load_newer(slot: &str, op_seq: u64) -> bool {
    slot_latest_load_seq_map()
        .lock()
        .ok()
        .and_then(|m| m.get(slot).copied())
        .map(|latest| latest > op_seq)
        .unwrap_or(false)
}

// ============================================================================
// Windows Native Implementation (Dynamic libmpv-2.dll + Child HWND Host)
// ============================================================================
#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
    use std::sync::mpsc;
    use windows::core::{s, w, PCWSTR};
    use windows::Win32::Foundation::{
        FreeLibrary, HINSTANCE, HMODULE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM,
    };
    use windows::Win32::Graphics::Gdi::{
        ClientToScreen, GetStockObject, ScreenToClient, BLACK_BRUSH, HBRUSH,
    };
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, LoadCursorW, RegisterClassExW, SetCursor, SetWindowPos,
        ShowWindow, CS_DBLCLKS, HMENU, HWND_TOP, IDC_ARROW, IDC_CROSS, IDC_SIZEALL,
        SWP_NOACTIVATE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNOACTIVATE, WM_CANCELMODE,
        WM_CAPTURECHANGED, WM_ERASEBKGND, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_SETCURSOR, WNDCLASSEXW, WS_CLIPCHILDREN,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    const MPV_FORMAT_FLAG: c_int = 3;
    const MPV_FORMAT_INT64: c_int = 4;
    const MPV_FORMAT_DOUBLE: c_int = 5;

    type FnMpvCreate = unsafe extern "C" fn() -> *mut c_void;
    type FnMpvInitialize = unsafe extern "C" fn(*mut c_void) -> c_int;
    type FnMpvTerminateDestroy = unsafe extern "C" fn(*mut c_void);
    type FnMpvSetOptionString =
        unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
    type FnMpvSetOption =
        unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
    type FnMpvCommand = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
    type FnMpvSetPropertyString =
        unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
    type FnMpvSetProperty =
        unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
    type FnMpvGetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char;
    type FnMpvGetProperty =
        unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut c_void) -> c_int;
    type FnMpvFree = unsafe extern "C" fn(*mut c_void);

    struct MpvApi {
        _module: isize,
        dll_path: String,
        create: FnMpvCreate,
        initialize: FnMpvInitialize,
        terminate_destroy: FnMpvTerminateDestroy,
        set_option_string: FnMpvSetOptionString,
        set_option: FnMpvSetOption,
        command: FnMpvCommand,
        set_property_string: FnMpvSetPropertyString,
        set_property: FnMpvSetProperty,
        get_property_string: FnMpvGetPropertyString,
        get_property: FnMpvGetProperty,
        free: FnMpvFree,
    }

    unsafe impl Send for MpvApi {}
    unsafe impl Sync for MpvApi {}

    #[derive(Clone)]
    struct SlotGeom {
        child_hwnd: isize,
        parent_hwnd: isize,
        client_rect: (i32, i32, i32, i32),
        visible: bool,
        vis_seq: u64,
    }

    static DEFAULT_HDR_PASSTHROUGH: AtomicBool = AtomicBool::new(true);
    static DEFAULT_RTX_HDR: AtomicBool = AtomicBool::new(false);
    static DEFAULT_SHARP_SCALE: AtomicBool = AtomicBool::new(false);

    struct SlotEntry {
        ctx: *mut c_void,
        child_hwnd: isize,
        window_label: String,
        current_path: Option<String>,
        rtx_vsr_enabled: bool,
        hdr_passthrough_enabled: bool,
        rtx_hdr_enabled: bool,
        rtx_hdr_unsupported: bool,
        display_height: i64,
        last_applied_scale: f64,
        last_applied_vf: String,
        zoom: f64,
        pan_x: f64,
        pan_y: f64,
        box_zoom_mode: bool,
        log_path: PathBuf,
        log_path_str: String,
    }

    unsafe impl Send for SlotEntry {}

    #[derive(Clone, Copy, PartialEq, Eq, Default)]
    enum DragKind {
        #[default]
        None,
        BoxZoom,
        Pan,
        MiniMove,
    }

    #[derive(Clone, Copy, Default)]
    struct HostDragState {
        kind: DragKind,
        start_x: i32,
        start_y: i32,
        last_x: i32,
        last_y: i32,
        moved: bool,
    }

    struct HostCallback {
        app: AppHandle,
        window_label: String,
        slot: String,
        parent_hwnd: isize,
        last_move_ms: AtomicU64,
        last_move_xy: AtomicI64,
        box_zoom_mode: AtomicBool,
        zoomed: AtomicBool,
        drag: Mutex<HostDragState>,
    }

    static PAN_PENDING: OnceLock<Mutex<HashMap<String, (f64, f64, f64, f64, bool)>>> =
        OnceLock::new();

    fn pan_pending_map() -> &'static Mutex<HashMap<String, (f64, f64, f64, f64, bool)>> {
        PAN_PENDING.get_or_init(|| Mutex::new(HashMap::new()))
    }

    static MPV_API: OnceLock<Option<MpvApi>> = OnceLock::new();
    static SLOTS: OnceLock<Mutex<HashMap<String, SlotEntry>>> = OnceLock::new();
    static SLOT_GEOM: OnceLock<Mutex<HashMap<String, SlotGeom>>> = OnceLock::new();
    static SLOT_INIT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static HWND_MAP: OnceLock<Mutex<HashMap<isize, HostCallback>>> = OnceLock::new();
    static WND_CLASS_REGISTERED: OnceLock<bool> = OnceLock::new();
    static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();
    static LAST_SYNC_LOG: OnceLock<Mutex<HashMap<String, (i32, i32, i32, i32, bool)>>> =
        OnceLock::new();

    fn logs_dir() -> &'static PathBuf {
        LOG_DIR.get_or_init(|| {
            let dir = crate::portable::AppPaths::resolve().data_dir.join("logs");
            let _ = fs::create_dir_all(&dir);
            dir
        })
    }

    fn format_hms_ms() -> String {
        let dur = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let ms = dur.subsec_millis();
        let local_secs = (dur.as_secs() + 8 * 3600) % 86400;
        let h = local_secs / 3600;
        let m = (local_secs % 3600) / 60;
        let s = local_secs % 60;
        format!("{h:02}:{m:02}:{s:02}.{ms:03}")
    }

    pub fn runtime_log(msg: &str) {
        let lock = LOG_LOCK.get_or_init(|| Mutex::new(()));
        let Ok(_g) = lock.lock() else {
            return;
        };
        let path = logs_dir().join("liubai-runtime.log");
        if let Ok(meta) = fs::metadata(&path) {
            if meta.len() > 2 * 1024 * 1024 {
                let _ = fs::remove_file(&path);
            }
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(f, "[{}] {}", format_hms_ms(), msg);
        }
    }

    fn slots_map() -> &'static Mutex<HashMap<String, SlotEntry>> {
        SLOTS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn slot_geom_map() -> &'static Mutex<HashMap<String, SlotGeom>> {
        SLOT_GEOM.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn slot_init_lock() -> &'static Mutex<()> {
        SLOT_INIT_LOCK.get_or_init(|| Mutex::new(()))
    }

    fn hwnd_map() -> &'static Mutex<HashMap<isize, HostCallback>> {
        HWND_MAP.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn candidate_dll_paths() -> Vec<PathBuf> {
        let mut out = Vec::new();
        let names = ["libmpv-2.dll", "mpv-2.dll"];
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for n in names {
                    out.push(dir.join(n));
                    out.push(dir.join("resources").join(n));
                    out.push(dir.join("bin").join(n));
                    if let Some(p) = dir.parent() {
                        out.push(p.join("resources").join(n));
                        if let Some(pp) = p.parent() {
                            out.push(pp.join("resources").join(n));
                        }
                    }
                }
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            for n in names {
                out.push(cwd.join(n));
                out.push(cwd.join("src-tauri").join("resources").join(n));
                out.push(cwd.join("resources").join(n));
            }
        }
        // Fallback to standard DLL search path
        for n in names {
            out.push(PathBuf::from(n));
        }
        out
    }

    fn load_api() -> Option<&'static MpvApi> {
        MPV_API
            .get_or_init(|| {
                for cand in candidate_dll_paths() {
                    let is_bare = cand.components().count() == 1;
                    if !is_bare && !cand.is_file() {
                        continue;
                    }
                    let wide = to_wide(&cand.to_string_lossy());
                    let hmod: HMODULE = match unsafe { LoadLibraryW(PCWSTR(wide.as_ptr())) } {
                        Ok(h) if !h.0.is_null() => h,
                        _ => continue,
                    };
                    macro_rules! load_sym {
                        ($sym:expr, $ty:ty) => {
                            match unsafe { GetProcAddress(hmod, $sym) } {
                                Some(f) => Some(unsafe { std::mem::transmute::<_, $ty>(f) }),
                                None => None,
                            }
                        };
                    }
                    let loaded = (|| -> Option<MpvApi> {
                        Some(MpvApi {
                            _module: hmod.0 as isize,
                            dll_path: cand.to_string_lossy().to_string(),
                            create: load_sym!(s!("mpv_create"), FnMpvCreate)?,
                            initialize: load_sym!(s!("mpv_initialize"), FnMpvInitialize)?,
                            terminate_destroy: load_sym!(
                                s!("mpv_terminate_destroy"),
                                FnMpvTerminateDestroy
                            )?,
                            set_option_string: load_sym!(
                                s!("mpv_set_option_string"),
                                FnMpvSetOptionString
                            )?,
                            set_option: load_sym!(s!("mpv_set_option"), FnMpvSetOption)?,
                            command: load_sym!(s!("mpv_command"), FnMpvCommand)?,
                            set_property_string: load_sym!(
                                s!("mpv_set_property_string"),
                                FnMpvSetPropertyString
                            )?,
                            set_property: load_sym!(s!("mpv_set_property"), FnMpvSetProperty)?,
                            get_property_string: load_sym!(
                                s!("mpv_get_property_string"),
                                FnMpvGetPropertyString
                            )?,
                            get_property: load_sym!(s!("mpv_get_property"), FnMpvGetProperty)?,
                            free: load_sym!(s!("mpv_free"), FnMpvFree)?,
                        })
                    })();
                    if let Some(api) = loaded {
                        return Some(api);
                    }
                    unsafe {
                        let _ = FreeLibrary(hmod);
                    }
                }
                None
            })
            .as_ref()
    }

    fn sync_host_zoom_flags(child_hwnd: isize, box_mode: bool, zoomed: bool) {
        if let Ok(map) = hwnd_map().lock() {
            if let Some(cb) = map.get(&child_hwnd) {
                cb.box_zoom_mode.store(box_mode, Ordering::Relaxed);
                cb.zoomed.store(zoomed, Ordering::Relaxed);
            }
        }
    }

    fn emit_zoom_state(app: &AppHandle, window_label: &str, slot: &str, scale: f64, pan_x: f64, pan_y: f64, box_zoom_mode: bool) {
        if let Some(win) = app.get_webview_window(window_label) {
            let _ = win.emit(
                "mpv:zoom",
                MpvZoomEvent {
                    slot: slot.to_string(),
                    scale,
                    pan_x,
                    pan_y,
                    box_zoom_mode,
                },
            );
        }
    }

    fn queue_pan_delta(app: AppHandle, slot: String, dx: f64, dy: f64, cw: f64, ch: f64) {
        let should_spawn = {
            let Ok(mut map) = pan_pending_map().lock() else {
                return;
            };
            let entry = map.entry(slot.clone()).or_insert((0.0, 0.0, cw, ch, false));
            entry.0 += dx;
            entry.1 += dy;
            entry.2 = cw;
            entry.3 = ch;
            if entry.4 {
                false
            } else {
                entry.4 = true;
                true
            }
        };
        if !should_spawn {
            return;
        }
        std::thread::spawn(move || loop {
            let batch = {
                let Ok(mut map) = pan_pending_map().lock() else {
                    return;
                };
                match map.get_mut(&slot) {
                    Some(e) if e.0.abs() > 0.1 || e.1.abs() > 0.1 => {
                        let out = (e.0, e.1, e.2, e.3);
                        e.0 = 0.0;
                        e.1 = 0.0;
                        Some(out)
                    }
                    Some(e) => {
                        e.4 = false;
                        None
                    }
                    None => None,
                }
            };
            let Some((adx, ady, cw, ch)) = batch else {
                return;
            };
            let Some(api) = load_api() else {
                return;
            };
            let emitted = {
                let Ok(mut smap) = slots_map().lock() else {
                    return;
                };
                if let Some(entry) = smap.get_mut(&slot) {
                    let (dw, dh) = display_video_dims(api, entry.ctx);
                    let (nx, ny) = crate::video_zoom::compute_pan_delta(
                        cw,
                        ch,
                        dw as f64,
                        dh as f64,
                        entry.zoom,
                        entry.pan_x,
                        entry.pan_y,
                        adx,
                        ady,
                    );
                    entry.pan_x = nx;
                    entry.pan_y = ny;
                    let _ = set_prop_f64(api, entry.ctx, "video-pan-x", nx);
                    let _ = set_prop_f64(api, entry.ctx, "video-pan-y", ny);
                    let scale = 2.0_f64.powf(entry.zoom).clamp(1.0, 8.0);
                    Some((entry.window_label.clone(), scale, nx, ny, entry.box_zoom_mode))
                } else {
                    None
                }
            };
            if let Some((wlabel, scale, nx, ny, bmode)) = emitted {
                emit_zoom_state(&app, &wlabel, &slot, scale, nx, ny, bmode);
            }
            std::thread::sleep(std::time::Duration::from_millis(12));
        });
    }

    fn apply_box_zoom_bg(app: AppHandle, slot: String, x0: i32, y0: i32, x1: i32, y1: i32, cw: i32, ch: i32) {
        std::thread::spawn(move || {
            let Some(api) = load_api() else {
                return;
            };
            let emitted = {
                let Ok(mut smap) = slots_map().lock() else {
                    return;
                };
                let Some(entry) = smap.get_mut(&slot) else {
                    return;
                };
                let (dw, dh) = display_video_dims(api, entry.ctx);
                entry.box_zoom_mode = false;
                if let Some((nz, npx, npy, scale)) = crate::video_zoom::compute_box_zoom(
                    cw as f64,
                    ch as f64,
                    dw as f64,
                    dh as f64,
                    entry.zoom,
                    entry.pan_x,
                    entry.pan_y,
                    x0 as f64,
                    y0 as f64,
                    x1 as f64,
                    y1 as f64,
                ) {
                    entry.zoom = nz;
                    entry.pan_x = npx;
                    entry.pan_y = npy;
                    let _ = set_prop_f64(api, entry.ctx, "video-zoom", nz);
                    let _ = set_prop_f64(api, entry.ctx, "video-pan-x", npx);
                    let _ = set_prop_f64(api, entry.ctx, "video-pan-y", npy);
                    sync_host_zoom_flags(entry.child_hwnd, false, scale > 1.01);
                    Some((entry.window_label.clone(), scale, npx, npy, false))
                } else {
                    let scale = 2.0_f64.powf(entry.zoom).clamp(1.0, 8.0);
                    sync_host_zoom_flags(entry.child_hwnd, false, scale > 1.01);
                    Some((entry.window_label.clone(), scale, entry.pan_x, entry.pan_y, false))
                }
            };
            if let Some((wlabel, scale, px, py, bmode)) = emitted {
                emit_zoom_state(&app, &wlabel, &slot, scale, px, py, bmode);
            }
        });
    }

    unsafe extern "system" fn mpv_child_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_ERASEBKGND => return LRESULT(1),
            WM_SETCURSOR => {
                let (box_mode, zoomed) = hwnd_map()
                    .lock()
                    .ok()
                    .and_then(|m| {
                        m.get(&(hwnd.0 as isize)).map(|cb| {
                            (
                                cb.box_zoom_mode.load(Ordering::Relaxed),
                                cb.zoomed.load(Ordering::Relaxed),
                            )
                        })
                    })
                    .unwrap_or((false, false));
                let cur_id = if box_mode {
                    IDC_CROSS
                } else if zoomed {
                    IDC_SIZEALL
                } else {
                    IDC_ARROW
                };
                if let Ok(cur) = LoadCursorW(None, cur_id) {
                    SetCursor(cur);
                    return LRESULT(1);
                }
            }
            WM_MOUSEWHEEL => {
                let delta = ((wparam.0 >> 16) as u16 as i16) as i32;
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        if let Some(win) = cb.app.get_webview_window(&cb.window_label) {
                            let _ = win.emit(
                                "mpv:wheel",
                                MpvWheelEvent {
                                    slot: cb.slot.clone(),
                                    delta,
                                },
                            );
                        }
                    }
                }
                return LRESULT(0);
            }
            WM_LBUTTONDOWN => {
                let x = (lparam.0 & 0xFFFF) as u16 as i16 as i32;
                let y = ((lparam.0 >> 16) & 0xFFFF) as u16 as i16 as i32;
                let mut immediate_click: Option<(AppHandle, String, String)> = None;
                let mut capture = false;
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        let kind = if cb.box_zoom_mode.load(Ordering::Relaxed) {
                            DragKind::BoxZoom
                        } else if cb.slot == "mini" {
                            DragKind::MiniMove
                        } else if cb.zoomed.load(Ordering::Relaxed) {
                            DragKind::Pan
                        } else {
                            DragKind::None
                        };
                        if kind != DragKind::None {
                            capture = true;
                            if let Ok(mut d) = cb.drag.lock() {
                                *d = HostDragState {
                                    kind,
                                    start_x: x,
                                    start_y: y,
                                    last_x: x,
                                    last_y: y,
                                    moved: false,
                                };
                            }
                        } else {
                            immediate_click =
                                Some((cb.app.clone(), cb.window_label.clone(), cb.slot.clone()));
                        }
                    }
                }
                if capture {
                    let _ = SetCapture(hwnd);
                }
                if let Some((app, wlabel, slot)) = immediate_click {
                    if let Some(win) = app.get_webview_window(&wlabel) {
                        let _ = win.emit("mpv:click", MpvPointerEvent { slot });
                    }
                }
                return LRESULT(0);
            }
            WM_LBUTTONUP => {
                let x = (lparam.0 & 0xFFFF) as u16 as i16 as i32;
                let y = ((lparam.0 >> 16) & 0xFFFF) as u16 as i16 as i32;
                let mut finish_box: Option<(AppHandle, String, i32, i32)> = None;
                let mut emit_click: Option<(AppHandle, String, String)> = None;
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        if let Ok(mut d) = cb.drag.lock() {
                            let prev = *d;
                            *d = HostDragState::default();
                            match prev.kind {
                                DragKind::BoxZoom => {
                                    finish_box = Some((
                                        cb.app.clone(),
                                        cb.slot.clone(),
                                        prev.start_x,
                                        prev.start_y,
                                    ));
                                }
                                DragKind::Pan | DragKind::MiniMove => {
                                    if !prev.moved {
                                        emit_click = Some((
                                            cb.app.clone(),
                                            cb.window_label.clone(),
                                            cb.slot.clone(),
                                        ));
                                    }
                                }
                                DragKind::None => {}
                            }
                        }
                    }
                }
                let _ = ReleaseCapture();
                crate::video_zoom::overlay::hide(hwnd.0 as isize);
                if let Some((app, slot, sx, sy)) = finish_box {
                    let mut cr = RECT::default();
                    let _ = GetClientRect(hwnd, &mut cr);
                    apply_box_zoom_bg(
                        app,
                        slot,
                        sx,
                        sy,
                        x,
                        y,
                        (cr.right - cr.left).max(1),
                        (cr.bottom - cr.top).max(1),
                    );
                } else if let Some((app, wlabel, slot)) = emit_click {
                    if let Some(win) = app.get_webview_window(&wlabel) {
                        let _ = win.emit("mpv:click", MpvPointerEvent { slot });
                    }
                }
                return LRESULT(0);
            }
            WM_CAPTURECHANGED | WM_CANCELMODE => {
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        if let Ok(mut d) = cb.drag.lock() {
                            *d = HostDragState::default();
                        }
                    }
                }
                crate::video_zoom::overlay::hide(hwnd.0 as isize);
                return LRESULT(0);
            }
            WM_LBUTTONDBLCLK => {
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        if !cb.box_zoom_mode.load(Ordering::Relaxed) {
                            if let Some(win) = cb.app.get_webview_window(&cb.window_label) {
                                let _ = win.emit(
                                    "mpv:dblclick",
                                    MpvPointerEvent {
                                        slot: cb.slot.clone(),
                                    },
                                );
                            }
                        }
                    }
                }
                return LRESULT(0);
            }
            WM_MOUSEMOVE => {
                let x = (lparam.0 & 0xFFFF) as u16 as i16 as i32;
                let y = ((lparam.0 >> 16) & 0xFFFF) as u16 as i16 as i32;

                // Fast path for active drag (BoxZoom / Pan / MiniMove) bypasses 120ms throttle
                let mut box_rect: Option<(i32, i32)> = None;
                let mut start_mini_drag: Option<(AppHandle, String)> = None;
                let mut pan_step: Option<(AppHandle, String, f64, f64)> = None;
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        if let Ok(mut d) = cb.drag.lock() {
                            match d.kind {
                                DragKind::BoxZoom => {
                                    d.last_x = x;
                                    d.last_y = y;
                                    if (x - d.start_x).abs() >= 4 || (y - d.start_y).abs() >= 4 {
                                        d.moved = true;
                                        box_rect = Some((d.start_x, d.start_y));
                                    }
                                }
                                DragKind::MiniMove => {
                                    if (x - d.start_x).abs() >= 5 || (y - d.start_y).abs() >= 5 {
                                        *d = HostDragState::default();
                                        start_mini_drag =
                                            Some((cb.app.clone(), cb.window_label.clone()));
                                    }
                                }
                                DragKind::Pan => {
                                    let dx = x - d.last_x;
                                    let dy = y - d.last_y;
                                    if !d.moved
                                        && ((x - d.start_x).abs() >= 5 || (y - d.start_y).abs() >= 5)
                                    {
                                        d.moved = true;
                                    }
                                    if d.moved && (dx != 0 || dy != 0) {
                                        d.last_x = x;
                                        d.last_y = y;
                                        pan_step = Some((
                                            cb.app.clone(),
                                            cb.slot.clone(),
                                            dx as f64,
                                            dy as f64,
                                        ));
                                    }
                                }
                                DragKind::None => {}
                            }
                        }
                    }
                }
                if let Some((sx, sy)) = box_rect {
                    crate::video_zoom::overlay::show_rect(hwnd, sx, sy, x, y);
                    return LRESULT(0);
                }
                if let Some((app, wlabel)) = start_mini_drag {
                    let _ = ReleaseCapture();
                    if let Some(win) = app.get_webview_window(&wlabel) {
                        let _ = win.start_dragging();
                    }
                    return LRESULT(0);
                }
                if let Some((app, slot, dx, dy)) = pan_step {
                    let mut cr = RECT::default();
                    let _ = GetClientRect(hwnd, &mut cr);
                    queue_pan_delta(
                        app,
                        slot,
                        dx,
                        dy,
                        (cr.right - cr.left).max(1) as f64,
                        (cr.bottom - cr.top).max(1) as f64,
                    );
                    return LRESULT(0);
                }

                // Fast lock-free pre-filter prevents 1000Hz+ gaming mice from contending on HWND_MAP
                static LAST_GLOBAL_MOVE_MS: AtomicU64 = AtomicU64::new(0);
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                let prev_global = LAST_GLOBAL_MOVE_MS.load(Ordering::Relaxed);
                if now_ms.saturating_sub(prev_global) < 120 {
                    return LRESULT(0);
                }
                let packed = ((x as i64) << 32) | ((y as u32) as i64);
                let mut cr = RECT::default();
                let _ = GetClientRect(hwnd, &mut cr);
                let ch = (cr.bottom - cr.top).max(1);
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        let prev_xy = cb.last_move_xy.swap(packed, Ordering::Relaxed);
                        if prev_xy != packed {
                            let prev_ms = cb.last_move_ms.load(Ordering::Relaxed);
                            if now_ms.saturating_sub(prev_ms) >= 150
                                && cb
                                    .last_move_ms
                                    .compare_exchange(
                                        prev_ms,
                                        now_ms,
                                        Ordering::Relaxed,
                                        Ordering::Relaxed,
                                    )
                                    .is_ok()
                            {
                                LAST_GLOBAL_MOVE_MS.store(now_ms, Ordering::Relaxed);
                                if let Some(win) = cb.app.get_webview_window(&cb.window_label) {
                                    let _ = win.emit(
                                        "mpv:activity",
                                        MpvActivityEvent {
                                            slot: cb.slot.clone(),
                                            y,
                                            height: ch,
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
                return LRESULT(0);
            }
            WM_RBUTTONDOWN => {
                let x = (lparam.0 & 0xFFFF) as u16 as i16 as i32;
                let y = ((lparam.0 >> 16) & 0xFFFF) as u16 as i16 as i32;
                if let Ok(map) = hwnd_map().lock() {
                    if let Some(cb) = map.get(&(hwnd.0 as isize)) {
                        let mut pt = POINT { x, y };
                        let _ = ClientToScreen(hwnd, &mut pt);
                        let _ = ScreenToClient(HWND(cb.parent_hwnd as *mut c_void), &mut pt);
                        if let Some(win) = cb.app.get_webview_window(&cb.window_label) {
                            let _ = win.emit(
                                "mpv:contextmenu",
                                MpvContextMenuEvent {
                                    slot: cb.slot.clone(),
                                    x: pt.x,
                                    y: pt.y,
                                },
                            );
                        }
                    }
                }
                return LRESULT(0);
            }
            _ => {}
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    fn ensure_window_class() {
        WND_CLASS_REGISTERED.get_or_init(|| unsafe {
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let cursor = LoadCursorW(None, IDC_ARROW).unwrap_or_default();
            let brush = HBRUSH(GetStockObject(BLACK_BRUSH).0);
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_DBLCLKS,
                lpfnWndProc: Some(mpv_child_wndproc),
                hInstance: HINSTANCE(hinst.0),
                hCursor: cursor,
                hbrBackground: brush,
                lpszClassName: w!("LiubaiMpvHost"),
                ..Default::default()
            };
            RegisterClassExW(&wc);
            true
        });
    }

    fn create_child_hwnd_on_ui(
        app: &AppHandle,
        window_label: &str,
        slot: &str,
    ) -> Result<(isize, isize), String> {
        let win = app
            .get_webview_window(window_label)
            .ok_or_else(|| format!("找不到窗口: {window_label}"))?;
        let raw_parent = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let app_clone = app.clone();
        let label_owned = window_label.to_string();
        let slot_owned = slot.to_string();

        let (tx, rx) = mpsc::sync_channel::<Result<isize, String>>(1);
        app.run_on_main_thread(move || {
            ensure_window_class();
            unsafe {
                let hinst = GetModuleHandleW(None).unwrap_or_default();
                let parent = HWND(raw_parent as *mut c_void);
                let ex_style = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                let style = WS_POPUP | WS_CLIPCHILDREN;
                match CreateWindowExW(
                    ex_style,
                    w!("LiubaiMpvHost"),
                    w!(""),
                    style,
                    0,
                    0,
                    1,
                    1,
                    parent,
                    HMENU(std::ptr::null_mut()),
                    HINSTANCE(hinst.0),
                    None,
                ) {
                    Ok(child) if !child.0.is_null() => {
                        let raw = child.0 as isize;
                        if let Ok(mut map) = hwnd_map().lock() {
                            map.insert(
                                raw,
                                HostCallback {
                                    app: app_clone,
                                    window_label: label_owned,
                                    slot: slot_owned,
                                    parent_hwnd: raw_parent,
                                    last_move_ms: AtomicU64::new(0),
                                    last_move_xy: AtomicI64::new(i64::MIN),
                                    box_zoom_mode: AtomicBool::new(false),
                                    zoomed: AtomicBool::new(false),
                                    drag: Mutex::new(HostDragState::default()),
                                },
                            );
                        }
                        let _ = tx.send(Ok(raw));
                    }
                    Ok(_) => {
                        let _ = tx.send(Err("CreateWindowExW 返回空句柄".to_string()));
                    }
                    Err(e) => {
                        let _ = tx.send(Err(format!("CreateWindowExW 失败: {e}")));
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;

        let child_hwnd = rx.recv().map_err(|e| e.to_string())??;
        Ok((child_hwnd, raw_parent))
    }

    fn set_opt_str(api: &MpvApi, ctx: *mut c_void, name: &str, val: &str) {
        if let (Ok(k), Ok(v)) = (CString::new(name), CString::new(val)) {
            unsafe {
                (api.set_option_string)(ctx, k.as_ptr(), v.as_ptr());
            }
        }
    }

    fn set_prop_str(api: &MpvApi, ctx: *mut c_void, name: &str, val: &str) -> c_int {
        if let (Ok(k), Ok(v)) = (CString::new(name), CString::new(val)) {
            unsafe { (api.set_property_string)(ctx, k.as_ptr(), v.as_ptr()) }
        } else {
            -1
        }
    }

    fn set_prop_f64(api: &MpvApi, ctx: *mut c_void, name: &str, mut val: f64) -> c_int {
        if let Ok(k) = CString::new(name) {
            unsafe {
                (api.set_property)(
                    ctx,
                    k.as_ptr(),
                    MPV_FORMAT_DOUBLE,
                    &mut val as *mut f64 as *mut c_void,
                )
            }
        } else {
            -1
        }
    }

    fn set_prop_flag(api: &MpvApi, ctx: *mut c_void, name: &str, val: bool) -> c_int {
        if let Ok(k) = CString::new(name) {
            let mut flag: c_int = if val { 1 } else { 0 };
            unsafe {
                (api.set_property)(
                    ctx,
                    k.as_ptr(),
                    MPV_FORMAT_FLAG,
                    &mut flag as *mut c_int as *mut c_void,
                )
            }
        } else {
            -1
        }
    }

    fn get_prop_str(api: &MpvApi, ctx: *mut c_void, name: &str) -> String {
        let Ok(k) = CString::new(name) else {
            return String::new();
        };
        unsafe {
            let ptr = (api.get_property_string)(ctx, k.as_ptr());
            if ptr.is_null() {
                return String::new();
            }
            let s = CStr::from_ptr(ptr).to_string_lossy().to_string();
            (api.free)(ptr as *mut c_void);
            s
        }
    }

    fn get_prop_f64_opt(api: &MpvApi, ctx: *mut c_void, name: &str) -> Option<f64> {
        let Ok(k) = CString::new(name) else {
            return None;
        };
        let mut out: f64 = 0.0;
        let rc = unsafe {
            (api.get_property)(
                ctx,
                k.as_ptr(),
                MPV_FORMAT_DOUBLE,
                &mut out as *mut f64 as *mut c_void,
            )
        };
        if rc == 0 && out.is_finite() {
            Some(out)
        } else {
            None
        }
    }

    fn get_prop_f64(api: &MpvApi, ctx: *mut c_void, name: &str) -> f64 {
        get_prop_f64_opt(api, ctx, name).unwrap_or(0.0)
    }

    fn get_prop_i64(api: &MpvApi, ctx: *mut c_void, name: &str) -> i64 {
        let Ok(k) = CString::new(name) else {
            return 0;
        };
        let mut out: i64 = 0;
        let rc = unsafe {
            (api.get_property)(
                ctx,
                k.as_ptr(),
                MPV_FORMAT_INT64,
                &mut out as *mut i64 as *mut c_void,
            )
        };
        if rc == 0 {
            out
        } else {
            0
        }
    }

    fn get_prop_flag(api: &MpvApi, ctx: *mut c_void, name: &str) -> bool {
        let Ok(k) = CString::new(name) else {
            return false;
        };
        let mut out: c_int = 0;
        let rc = unsafe {
            (api.get_property)(
                ctx,
                k.as_ptr(),
                MPV_FORMAT_FLAG,
                &mut out as *mut c_int as *mut c_void,
            )
        };
        rc == 0 && out != 0
    }

    fn run_mpv_cmd(api: &MpvApi, ctx: *mut c_void, args: &[&str]) -> Result<(), String> {
        let cstrings: Vec<CString> = args
            .iter()
            .map(|a| CString::new(*a).unwrap_or_else(|_| CString::new("").unwrap()))
            .collect();
        let mut ptrs: Vec<*const c_char> = cstrings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        let rc = unsafe { (api.command)(ctx, ptrs.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv command failed (code {rc})"))
        } else {
            Ok(())
        }
    }

    fn read_stream_color_params(
        api: &MpvApi,
        ctx: *mut c_void,
    ) -> (String, String, String, String, String) {
        let pix = get_prop_str(api, ctx, "video-params/pixelformat");
        let hw_pix = get_prop_str(api, ctx, "video-params/hw-pixelformat");
        let colormatrix = get_prop_str(api, ctx, "video-params/colormatrix");
        let gamma = get_prop_str(api, ctx, "video-params/gamma");
        let primaries = get_prop_str(api, ctx, "video-params/primaries");
        (pix, hw_pix, colormatrix, gamma, primaries)
    }

    #[allow(dead_code)]
    fn is_10bit_or_hdr(api: &MpvApi, ctx: *mut c_void) -> bool {
        let (pix, hw_pix, cm, gamma, primaries) = read_stream_color_params(api, ctx);
        is_high_bit_or_hdr_params(&pix, &hw_pix, &cm, &gamma, &primaries)
    }

    fn source_video_height(api: &MpvApi, ctx: *mut c_void) -> i64 {
        let vw = get_prop_i64(api, ctx, "video-params/w");
        let vh = get_prop_i64(api, ctx, "video-params/h");
        if vw <= 0 || vh <= 0 {
            return 0;
        }
        let rot = get_prop_i64(api, ctx, "video-params/rotate");
        rotated_source_height(vw, vh, rot)
    }

    fn display_video_dims(api: &MpvApi, ctx: *mut c_void) -> (i64, i64) {
        let mut w = get_prop_i64(api, ctx, "video-out-params/dw");
        let mut h = get_prop_i64(api, ctx, "video-out-params/dh");
        if w <= 0 || h <= 0 {
            w = get_prop_i64(api, ctx, "video-out-params/w");
            h = get_prop_i64(api, ctx, "video-out-params/h");
        }
        if w <= 0 || h <= 0 {
            w = get_prop_i64(api, ctx, "video-params/w");
            h = get_prop_i64(api, ctx, "video-params/h");
        }
        if w <= 0 || h <= 0 {
            return (0, 0);
        }
        let src_rot = get_prop_i64(api, ctx, "video-params/rotate");
        let user_rot = get_prop_str(api, ctx, "video-rotate")
            .parse::<i64>()
            .unwrap_or(0);
        let total = (src_rot + user_rot).rem_euclid(360);
        if total == 90 || total == 270 {
            (h, w)
        } else {
            (w, h)
        }
    }

    fn effective_video_height(api: &MpvApi, ctx: *mut c_void) -> i64 {
        let src_h = source_video_height(api, ctx);
        if src_h > 0 {
            return src_h;
        }
        get_prop_i64(api, ctx, "video-out-params/h")
    }

    fn compute_rtx_scale(video_h: i64, display_h: i64) -> f64 {
        let target = if display_h >= 720 { display_h } else { 1440 };
        if video_h <= 0 || video_h >= target {
            return 1.0;
        }
        let ratio = (target as f64) / (video_h as f64);
        if ratio >= 1.75 {
            2.0
        } else {
            1.5
        }
    }

    fn clear_rtx_vf(api: &MpvApi, entry: &mut SlotEntry) {
        if !entry.last_applied_vf.is_empty() || entry.last_applied_scale > 1.0 {
            let _ = set_prop_str(api, entry.ctx, "vf", "");
        }
        entry.last_applied_scale = 1.0;
        entry.last_applied_vf.clear();
    }

    fn read_display_hdr_active(api: &MpvApi, ctx: *mut c_void) -> bool {
        let max_luma = get_prop_f64(api, ctx, "video-target-params/max-luma");
        let target_gamma = get_prop_str(api, ctx, "video-target-params/gamma");
        is_display_hdr_active(max_luma, &target_gamma)
    }

    fn sync_colorspace_hint(api: &MpvApi, entry: &SlotEntry) {
        let hint = if entry.hdr_passthrough_enabled || entry.rtx_hdr_enabled {
            "auto"
        } else {
            "no"
        };
        let _ = set_prop_str(api, entry.ctx, "target-colorspace-hint", hint);
    }

    fn sync_rtx_filter(api: &MpvApi, entry: &mut SlotEntry) {
        if !entry.rtx_vsr_enabled && !entry.rtx_hdr_enabled {
            clear_rtx_vf(api, entry);
            return;
        }
        if get_prop_flag(api, entry.ctx, "idle-active") {
            clear_rtx_vf(api, entry);
            return;
        }
        let Some(expected_path) = entry.current_path.as_deref() else {
            clear_rtx_vf(api, entry);
            return;
        };
        // Ensure mpv has actually switched to the requested file (never inspect stale params
        // from the previous video during loadfile teardown/reopen).
        let active_path = get_prop_str(api, entry.ctx, "path");
        if active_path.is_empty()
            || normalize_mpv_path(&active_path) != normalize_mpv_path(expected_path)
        {
            clear_rtx_vf(api, entry);
            return;
        }
        let hwdec = get_prop_str(api, entry.ctx, "hwdec-current");
        if !hwdec.eq_ignore_ascii_case("d3d11va") {
            clear_rtx_vf(api, entry);
            return;
        }
        let src_h = source_video_height(api, entry.ctx);
        let (pix, hw_pix, cm, gamma, primaries) = read_stream_color_params(api, entry.ctx);
        // Fail-closed: never attach d3d11vpp unless stream params are populated AND confirmed
        // 8-bit SDR (10-bit P010 / Dolby Vision / HDR produces blue/corrupted frames in d3d11vpp).
        if src_h <= 0 || !is_confirmed_8bit_sdr(&pix, &hw_pix, &cm, &gamma, &primaries) {
            clear_rtx_vf(api, entry);
            return;
        }
        let vsr_scale = if entry.rtx_vsr_enabled {
            compute_rtx_scale(src_h, entry.display_height)
        } else {
            1.0
        };
        let display_hdr = read_display_hdr_active(api, entry.ctx);
        let want_rtx_hdr = entry.rtx_hdr_enabled && display_hdr && !entry.rtx_hdr_unsupported;

        if let Some(vf) = build_d3d11vpp_filter(vsr_scale, want_rtx_hdr) {
            if entry.last_applied_vf != vf {
                let rc = set_prop_str(api, entry.ctx, "vf", &vf);
                if rc < 0 && want_rtx_hdr {
                    // Graceful fallback if local libmpv-2.dll is older and lacks nvidia-true-hdr
                    entry.rtx_hdr_unsupported = true;
                    runtime_log(&format!(
                        "sync_rtx_filter WARN: d3d11vpp nvidia-true-hdr rejected (rc={rc}), falling back to VSR-only"
                    ));
                    if let Some(fallback_vf) = build_d3d11vpp_filter(vsr_scale, false) {
                        let _ = set_prop_str(api, entry.ctx, "vf", &fallback_vf);
                        entry.last_applied_vf = fallback_vf;
                        entry.last_applied_scale = vsr_scale;
                    } else {
                        clear_rtx_vf(api, entry);
                    }
                } else {
                    entry.last_applied_vf = vf;
                    entry.last_applied_scale = vsr_scale;
                }
            }
        } else {
            clear_rtx_vf(api, entry);
        }
    }

    fn ensure_slot(
        app: &AppHandle,
        slot: &str,
        window_label: &str,
        rtx_vsr: bool,
        display_height: i64,
    ) -> Result<(), String> {
        let api = load_api().ok_or_else(|| "未检测到 libmpv-2.dll".to_string())?;
        {
            let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            if let Some(existing) = map.get(slot) {
                if existing.window_label == window_label {
                    return Ok(());
                }
            }
        }
        // Serialize slot creation to prevent concurrent mpv_load calls from leaking HWNDs/contexts.
        let _init_guard = slot_init_lock()
            .lock()
            .map_err(|_| "slot init lock poisoned")?;
        {
            let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            if let Some(existing) = map.get(slot) {
                if existing.window_label == window_label {
                    return Ok(());
                }
            }
        }
        // Destroy stale slot if window_label changed
        let _ = destroy_slot(app, slot);

        let (child_hwnd, parent_hwnd) = create_child_hwnd_on_ui(app, window_label, slot)?;
        let ctx = unsafe { (api.create)() };
        if ctx.is_null() {
            if let Ok(mut hmap) = hwnd_map().lock() {
                hmap.remove(&child_hwnd);
            }
            let _ = app.run_on_main_thread(move || unsafe {
                let _ = DestroyWindow(HWND(child_hwnd as *mut c_void));
            });
            return Err("mpv_create 返回空指针".to_string());
        }

        // Critical: cast Win32 HWND via u32 -> i64 to avoid negative wid bug on x64 Windows
        let mut wid_i64: i64 = (child_hwnd as usize as u32) as i64;
        if let Ok(k) = CString::new("wid") {
            unsafe {
                (api.set_option)(
                    ctx,
                    k.as_ptr(),
                    MPV_FORMAT_INT64,
                    &mut wid_i64 as *mut i64 as *mut c_void,
                );
            }
        }

        // High-performance Windows 11 D3D11 + NVIDIA RTX VSR + HDR10 pipeline
        // Owned WS_POPUP renders cleanly with Flip swapchain; sync-interval=0 avoids 239Hz VRR lock
        let mpv_log_name = if slot == "main" {
            "mpv.log".to_string()
        } else {
            format!("mpv-{slot}.log")
        };
        let mpv_log_path = logs_dir().join(mpv_log_name);
        if let Ok(meta) = fs::metadata(&mpv_log_path) {
            if meta.len() > 2 * 1024 * 1024 {
                let _ = fs::remove_file(&mpv_log_path);
            }
        }
        let mpv_log_str = mpv_log_path.to_string_lossy().replace('\\', "/");
        set_opt_str(api, ctx, "log-file", &mpv_log_str);
        set_opt_str(api, ctx, "msg-level", "all=warn,vo=v,vd=v,vf=v");
        set_opt_str(api, ctx, "vo", "gpu-next");
        set_opt_str(api, ctx, "gpu-api", "d3d11");
        set_opt_str(api, ctx, "d3d11-flip", "yes");
        set_opt_str(api, ctx, "d3d11-sync-interval", "0");
        set_opt_str(api, ctx, "hwdec", "d3d11va");
        // Keep last frame open at EOF so eof-reached=yes and duration remain readable by frontend polling
        set_opt_str(api, ctx, "keep-open", "yes");
        set_opt_str(api, ctx, "idle", "yes");
        set_opt_str(api, ctx, "osc", "no");
        set_opt_str(api, ctx, "osd-level", "0");
        set_opt_str(api, ctx, "input-default-bindings", "no");
        set_opt_str(api, ctx, "input-vo-keyboard", "no");
        set_opt_str(api, ctx, "sub-auto", "fuzzy");
        let sharp_scale = DEFAULT_SHARP_SCALE.load(Ordering::Relaxed);
        for (k, v) in scale_quality_options(sharp_scale) {
            set_opt_str(api, ctx, k, v);
        }
        let hdr_passthrough = DEFAULT_HDR_PASSTHROUGH.load(Ordering::Relaxed);
        let rtx_hdr = DEFAULT_RTX_HDR.load(Ordering::Relaxed);
        set_opt_str(
            api,
            ctx,
            "target-colorspace-hint",
            if hdr_passthrough || rtx_hdr { "auto" } else { "no" },
        );
        set_opt_str(api, ctx, "inverse-tone-mapping", "no");
        set_opt_str(api, ctx, "tone-mapping", "bt.2446a");
        set_opt_str(api, ctx, "hr-seek", "yes");
        set_opt_str(api, ctx, "demuxer-max-bytes", "128MiB");
        set_opt_str(api, ctx, "demuxer-max-back-bytes", "32MiB");
        set_opt_str(api, ctx, "background-color", "#0d0f12");

        let rc = unsafe { (api.initialize)(ctx) };
        if rc < 0 {
            runtime_log(&format!(
                "ensure_slot ERROR: slot={slot} window={window_label} mpv_initialize rc={rc}"
            ));
            if let Ok(mut hmap) = hwnd_map().lock() {
                hmap.remove(&child_hwnd);
            }
            let ctx_addr = ctx as usize;
            let app_cleanup = app.clone();
            std::thread::spawn(move || {
                unsafe { (api.terminate_destroy)(ctx_addr as *mut c_void) };
                let _ = app_cleanup.run_on_main_thread(move || unsafe {
                    let _ = DestroyWindow(HWND(child_hwnd as *mut c_void));
                });
            });
            return Err(format!("mpv_initialize 失败 (code {rc})"));
        }
        runtime_log(&format!(
            "ensure_slot ok: slot={slot} window={window_label} child_hwnd=0x{:X} parent_hwnd=0x{:X} log={mpv_log_str}",
            child_hwnd, parent_hwnd
        ));

        let entry = SlotEntry {
            ctx,
            child_hwnd,
            window_label: window_label.to_string(),
            current_path: None,
            rtx_vsr_enabled: rtx_vsr,
            hdr_passthrough_enabled: hdr_passthrough,
            rtx_hdr_enabled: rtx_hdr,
            rtx_hdr_unsupported: false,
            display_height: if display_height >= 720 {
                display_height
            } else {
                1440
            },
            last_applied_scale: 1.0,
            last_applied_vf: String::new(),
            zoom: 0.0,
            pan_x: 0.0,
            pan_y: 0.0,
            box_zoom_mode: false,
            log_path: mpv_log_path,
            log_path_str: mpv_log_str,
        };

        {
            let mut gmap = slot_geom_map()
                .lock()
                .map_err(|_| "slot geom lock poisoned")?;
            gmap.insert(
                slot.to_string(),
                SlotGeom {
                    child_hwnd,
                    parent_hwnd,
                    client_rect: (0, 0, 1, 1),
                    visible: false,
                    vis_seq: 0,
                },
            );
        }

        let replaced = {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            map.insert(slot.to_string(), entry)
        };
        if let Some(old) = replaced {
            let old_hwnd = old.child_hwnd;
            let old_ctx = old.ctx as usize;
            if let Ok(mut hmap) = hwnd_map().lock() {
                hmap.remove(&old_hwnd);
            }
            let app_clone = app.clone();
            std::thread::spawn(move || {
                unsafe { (api.terminate_destroy)(old_ctx as *mut c_void) };
                let _ = app_clone.run_on_main_thread(move || unsafe {
                    let _ = DestroyWindow(HWND(old_hwnd as *mut c_void));
                });
            });
        }
        Ok(())
    }

    pub fn is_available() -> (bool, Option<String>) {
        match load_api() {
            Some(api) => (true, Some(api.dll_path.clone())),
            None => (false, None),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_file(
        app: &AppHandle,
        slot: &str,
        window_label: &str,
        file_path: &str,
        start_time: f64,
        muted: bool,
        volume: f64,
        playback_rate: f64,
        rtx_vsr: bool,
        display_height: i64,
    ) -> Result<MpvStatus, String> {
        let seq = begin_slot_load(slot);
        load_file_with_seq(
            app,
            slot,
            window_label,
            file_path,
            start_time,
            muted,
            volume,
            playback_rate,
            rtx_vsr,
            display_height,
            seq,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_file_with_seq(
        app: &AppHandle,
        slot: &str,
        window_label: &str,
        file_path: &str,
        start_time: f64,
        muted: bool,
        volume: f64,
        playback_rate: f64,
        rtx_vsr: bool,
        display_height: i64,
        load_seq: u64,
    ) -> Result<MpvStatus, String> {
        if is_slot_load_newer(slot, load_seq) {
            return Ok(get_status_inner(slot, false));
        }
        ensure_slot(app, slot, window_label, rtx_vsr, display_height)?;
        let api = load_api().ok_or_else(|| "libmpv-2.dll 不可用".to_string())?;
        {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            if is_slot_load_newer(slot, load_seq) {
                drop(map);
                return Ok(get_status_inner(slot, false));
            }
            let entry = map
                .get_mut(slot)
                .ok_or_else(|| format!("mpv slot 不存在: {slot}"))?;
            entry.rtx_vsr_enabled = rtx_vsr;
            if display_height >= 720 {
                entry.display_height = display_height;
            }
            let _ = set_prop_flag(api, entry.ctx, "mute", muted);
            let _ = set_prop_f64(api, entry.ctx, "volume", (volume * 100.0).clamp(0.0, 100.0));
            let _ = set_prop_f64(api, entry.ctx, "speed", playback_rate.clamp(0.25, 4.0));
            let _ = set_prop_flag(api, entry.ctx, "pause", false);
            if start_time > 0.25 {
                let start_opt = format!("+{start_time:.2}");
                let _ = set_prop_str(api, entry.ctx, "start", &start_opt);
            } else {
                let _ = set_prop_str(api, entry.ctx, "start", "none");
            }
            // Rotate mpv.log during long sessions if verbose file I/O pushed it over 2 MiB
            if let Ok(meta) = fs::metadata(&entry.log_path) {
                if meta.len() > 2 * 1024 * 1024 {
                    let _ = set_prop_str(api, entry.ctx, "log-file", "");
                    let _ = fs::remove_file(&entry.log_path);
                    let _ = set_prop_str(api, entry.ctx, "log-file", &entry.log_path_str);
                }
            }
            // Reset zoom/pan and clear vf before loading a new file so previous zoom/d3d11vpp never leaks
            let _ = set_prop_f64(api, entry.ctx, "video-zoom", 0.0);
            let _ = set_prop_f64(api, entry.ctx, "video-pan-x", 0.0);
            let _ = set_prop_f64(api, entry.ctx, "video-pan-y", 0.0);
            entry.zoom = 0.0;
            entry.pan_x = 0.0;
            entry.pan_y = 0.0;
            entry.box_zoom_mode = false;
            sync_host_zoom_flags(entry.child_hwnd, false, false);
            let child_to_hide_ov = entry.child_hwnd;
            let _ = app.run_on_main_thread(move || unsafe {
                crate::video_zoom::overlay::hide(child_to_hide_ov);
            });
            let _ = set_prop_str(api, entry.ctx, "vf", "");
            entry.last_applied_scale = 1.0;
            entry.last_applied_vf.clear();
            if let Err(e) = run_mpv_cmd(api, entry.ctx, &["loadfile", file_path, "replace"]) {
                runtime_log(&format!(
                    "load_file error: slot={slot} path=\"{file_path}\" err={e}"
                ));
                return Err(e);
            }
            entry.current_path = Some(file_path.to_string());
            runtime_log(&format!(
                "load_file: slot={slot} path=\"{file_path}\" start={start_time:.2} muted={muted} rtx_vsr={rtx_vsr} disp_h={display_height}"
            ));
        }
        // Do NOT run sync_rtx_filter immediately after loadfile: the new stream has not opened
        // yet, and reading stale/empty video-params would prematurely attach d3d11vpp to frame #1.
        Ok(get_status_inner(slot, false))
    }

    pub fn set_bounds(
        app: &AppHandle,
        slot: &str,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        visible: bool,
    ) -> Result<bool, String> {
        let (child_raw, parent_raw, show_requested, seq) = {
            let mut gmap = slot_geom_map()
                .lock()
                .map_err(|_| "slot geom lock poisoned")?;
            let Some(geom) = gmap.get_mut(slot) else {
                return Ok(false);
            };
            geom.client_rect = (x, y, width, height);
            geom.visible = visible && width > 2 && height > 2;
            geom.vis_seq = geom.vis_seq.wrapping_add(1);
            (geom.child_hwnd, geom.parent_hwnd, geom.visible, geom.vis_seq)
        };
        let slot_owned = slot.to_string();
        let _ = app.run_on_main_thread(move || unsafe {
            let still_current = slot_geom_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&slot_owned).map(|e| e.vis_seq == seq && e.visible))
                .unwrap_or(false);
            if show_requested && !still_current {
                return;
            }
            let child = HWND(child_raw as *mut c_void);
            let parent = HWND(parent_raw as *mut c_void);
            let minimized = IsIconic(parent).as_bool();
            let show = show_requested && !minimized && width > 2 && height > 2;
            if show {
                let mut pt = POINT { x, y };
                let _ = ClientToScreen(parent, &mut pt);
                let _ = SetWindowPos(
                    child,
                    HWND_TOP,
                    pt.x,
                    pt.y,
                    width.max(1),
                    height.max(1),
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
                let _ = ShowWindow(child, SW_SHOWNOACTIVATE);
            } else {
                let _ = ShowWindow(child, SW_HIDE);
            }
        });
        Ok(true)
    }

    pub fn sync_parent_geometry(app: &AppHandle, slot: &str) {
        let parent_raw = {
            let Ok(gmap) = slot_geom_map().lock() else {
                return;
            };
            let Some(geom) = gmap.get(slot) else {
                return;
            };
            geom.parent_hwnd
        };
        let slot_owned = slot.to_string();
        let apply = move || unsafe {
            let Some(geom) = slot_geom_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&slot_owned).cloned())
            else {
                return;
            };
            let (x, y, width, height) = geom.client_rect;
            let child = HWND(geom.child_hwnd as *mut c_void);
            let parent = HWND(geom.parent_hwnd as *mut c_void);
            let minimized = IsIconic(parent).as_bool();
            let show = geom.visible && !minimized && width > 2 && height > 2;
            let mut pt = POINT { x, y };
            if show {
                let _ = ClientToScreen(parent, &mut pt);
                let was_visible = IsWindowVisible(child).as_bool();
                let mut flags = SWP_NOACTIVATE | SWP_SHOWWINDOW;
                if was_visible {
                    flags |= SWP_NOZORDER;
                }
                let _ = SetWindowPos(
                    child,
                    HWND_TOP,
                    pt.x,
                    pt.y,
                    width.max(1),
                    height.max(1),
                    flags,
                );
            } else {
                let _ = ShowWindow(child, SW_HIDE);
            }
            let log_state = (pt.x, pt.y, width, height, show);
            let should_log = LAST_SYNC_LOG
                .get_or_init(|| Mutex::new(HashMap::new()))
                .lock()
                .map(|mut m| {
                    if m.get(&slot_owned) == Some(&log_state) {
                        false
                    } else {
                        m.insert(slot_owned.clone(), log_state);
                        true
                    }
                })
                .unwrap_or(false);
            if should_log {
                runtime_log(&format!(
                    "sync_parent_geometry: slot={slot_owned} screen=({},{}) size=({width},{height}) minimized={minimized} show={show}",
                    pt.x, pt.y
                ));
            }
        };
        let on_owner_thread = unsafe {
            let owner_tid = GetWindowThreadProcessId(HWND(parent_raw as *mut c_void), None);
            owner_tid != 0 && owner_tid == GetCurrentThreadId()
        };
        if on_owner_thread {
            apply();
        } else {
            let _ = app.run_on_main_thread(apply);
        }
    }

    pub fn hide_slot(app: &AppHandle, slot: &str, pause: bool) -> Result<bool, String> {
        hide_slot_with_seq(app, slot, pause, u64::MAX)
    }

    pub fn hide_slot_with_seq(
        app: &AppHandle,
        slot: &str,
        pause: bool,
        op_seq: u64,
    ) -> Result<bool, String> {
        if is_slot_load_newer(slot, op_seq) {
            return Ok(false);
        }
        let (child_raw, seq) = {
            let mut gmap = slot_geom_map()
                .lock()
                .map_err(|_| "slot geom lock poisoned")?;
            if is_slot_load_newer(slot, op_seq) {
                return Ok(false);
            }
            let Some(geom) = gmap.get_mut(slot) else {
                return Ok(false);
            };
            geom.visible = false;
            geom.vis_seq = geom.vis_seq.wrapping_add(1);
            (geom.child_hwnd, geom.vis_seq)
        };
        let slot_owned = slot.to_string();
        let _ = app.run_on_main_thread(move || unsafe {
            let still_hidden = slot_geom_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&slot_owned).map(|e| e.vis_seq == seq && !e.visible))
                .unwrap_or(false);
            if !still_hidden {
                return;
            }
            crate::video_zoom::overlay::hide(child_raw);
            let _ = ShowWindow(HWND(child_raw as *mut c_void), SW_HIDE);
            runtime_log(&format!("hide_slot: slot={slot_owned} pause={pause}"));
        });
        if pause {
            if let Some(api) = load_api() {
                if let Ok(map) = slots_map().lock() {
                    if !is_slot_load_newer(slot, op_seq) {
                        if let Some(entry) = map.get(slot) {
                            let _ = set_prop_flag(api, entry.ctx, "pause", true);
                        }
                    }
                }
            }
        }
        Ok(true)
    }

    pub fn destroy_slot(app: &AppHandle, slot: &str) -> Result<bool, String> {
        if let Ok(mut gmap) = slot_geom_map().lock() {
            gmap.remove(slot);
        }
        let removed = {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            map.remove(slot)
        };
        let Some(entry) = removed else {
            return Ok(false);
        };
        runtime_log(&format!(
            "destroy_slot: slot={slot} child_hwnd=0x{:X}",
            entry.child_hwnd
        ));
        if let Ok(mut hmap) = hwnd_map().lock() {
            hmap.remove(&entry.child_hwnd);
        }
        let child_raw = entry.child_hwnd;
        let ctx_addr = entry.ctx as usize;
        let _ = app.run_on_main_thread(move || unsafe {
            crate::video_zoom::overlay::hide(child_raw);
            let _ = ShowWindow(HWND(child_raw as *mut c_void), SW_HIDE);
        });
        let app_clone = app.clone();
        std::thread::spawn(move || {
            if let Some(api) = load_api() {
                unsafe {
                    (api.terminate_destroy)(ctx_addr as *mut c_void);
                }
            }
            let _ = app_clone.run_on_main_thread(move || unsafe {
                crate::video_zoom::overlay::destroy(child_raw);
                let _ = DestroyWindow(HWND(child_raw as *mut c_void));
            });
        });
        Ok(true)
    }

    pub fn shutdown_all_async(app: &AppHandle) -> Option<mpsc::Receiver<()>> {
        if let Ok(mut gmap) = slot_geom_map().lock() {
            gmap.clear();
        }
        let entries: Vec<SlotEntry> = {
            let Ok(mut map) = slots_map().lock() else {
                return None;
            };
            map.drain().map(|(_, v)| v).collect()
        };
        if entries.is_empty() {
            return None;
        }
        if let Ok(mut hmap) = hwnd_map().lock() {
            for e in &entries {
                hmap.remove(&e.child_hwnd);
            }
        }
        let items: Vec<(usize, isize)> = entries
            .into_iter()
            .map(|e| (e.ctx as usize, e.child_hwnd))
            .collect();
        let hwnds_to_hide: Vec<isize> = items.iter().map(|&(_, h)| h).collect();
        let _ = app.run_on_main_thread(move || unsafe {
            for raw in hwnds_to_hide {
                let _ = ShowWindow(HWND(raw as *mut c_void), SW_HIDE);
            }
        });
        let (tx, rx) = mpsc::sync_channel::<()>(1);
        std::thread::spawn(move || {
            if let Some(api) = load_api() {
                for (ctx_addr, _) in items {
                    unsafe {
                        (api.terminate_destroy)(ctx_addr as *mut c_void);
                    }
                }
            }
            let _ = tx.send(());
        });
        Some(rx)
    }

    pub fn command(slot: &str, args: Vec<String>) -> Result<bool, String> {
        let api = load_api().ok_or_else(|| "libmpv-2.dll 不可用".to_string())?;
        let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
        let entry = map
            .get(slot)
            .ok_or_else(|| format!("mpv slot 未初始化: {slot}"))?;
        let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        run_mpv_cmd(api, entry.ctx, &refs)?;
        Ok(true)
    }

    pub fn set_property(slot: &str, name: &str, value: serde_json::Value) -> Result<bool, String> {
        let api = load_api().ok_or_else(|| "libmpv-2.dll 不可用".to_string())?;
        let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
        let entry = map
            .get(slot)
            .ok_or_else(|| format!("mpv slot 未初始化: {slot}"))?;
        let rc = match value {
            serde_json::Value::Bool(b) => set_prop_flag(api, entry.ctx, name, b),
            serde_json::Value::Number(n) => {
                if let Some(f) = n.as_f64() {
                    set_prop_f64(api, entry.ctx, name, f)
                } else {
                    -1
                }
            }
            serde_json::Value::String(s) => set_prop_str(api, entry.ctx, name, &s),
            _ => -1,
        };
        if rc < 0 {
            Err(format!("mpv set_property({name}) 失败 (code {rc})"))
        } else {
            Ok(true)
        }
    }

    pub fn set_rtx_vsr(slot: &str, enabled: bool, display_height: i64) -> Result<MpvStatus, String> {
        let api = load_api().ok_or_else(|| "libmpv-2.dll 不可用".to_string())?;
        {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            if let Some(entry) = map.get_mut(slot) {
                entry.rtx_vsr_enabled = enabled;
                if display_height >= 720 {
                    entry.display_height = display_height;
                }
                entry.last_applied_scale = 0.0;
                entry.last_applied_vf.clear();
                sync_rtx_filter(api, entry);
            }
        }
        Ok(get_status(slot))
    }

    pub fn set_scale_quality(slot: &str, quality: &str) -> Result<MpvStatus, String> {
        let sharp = quality.eq_ignore_ascii_case("sharp");
        DEFAULT_SHARP_SCALE.store(sharp, Ordering::Relaxed);
        let Some(api) = load_api() else {
            return Ok(MpvStatus {
                available: false,
                ..Default::default()
            });
        };
        {
            let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            let opts = scale_quality_options(sharp);
            for entry in map.values() {
                for (k, v) in opts {
                    let _ = set_prop_str(api, entry.ctx, k, v);
                }
            }
        }
        Ok(get_status(slot))
    }

    pub fn set_hdr_config(
        slot: &str,
        hdr_passthrough: bool,
        rtx_hdr: bool,
    ) -> Result<MpvStatus, String> {
        DEFAULT_HDR_PASSTHROUGH.store(hdr_passthrough, Ordering::Relaxed);
        DEFAULT_RTX_HDR.store(rtx_hdr, Ordering::Relaxed);
        let Some(api) = load_api() else {
            return Ok(MpvStatus {
                available: false,
                hdr_passthrough_enabled: hdr_passthrough,
                rtx_hdr_enabled: rtx_hdr,
                ..Default::default()
            });
        };
        {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            for entry in map.values_mut() {
                entry.hdr_passthrough_enabled = hdr_passthrough;
                entry.rtx_hdr_enabled = rtx_hdr;
                entry.last_applied_vf.clear();
                sync_colorspace_hint(api, entry);
                sync_rtx_filter(api, entry);
            }
        }
        Ok(get_status(slot))
    }

    pub fn get_status(slot: &str) -> MpvStatus {
        get_status_inner(slot, true)
    }

    fn get_status_inner(slot: &str, allow_rtx_sync: bool) -> MpvStatus {
        let Some(api) = load_api() else {
            return MpvStatus {
                available: false,
                rtx_vsr_status_text: "未检测到 libmpv-2.dll（回退内置播放器）".to_string(),
                ..Default::default()
            };
        };

        let mut map = match slots_map().lock() {
            Ok(g) => g,
            Err(_) => {
                return MpvStatus {
                    available: true,
                    dll_path: Some(api.dll_path.clone()),
                    ..Default::default()
                }
            }
        };

        let Some(entry) = map.get_mut(slot) else {
            return MpvStatus {
                available: true,
                dll_path: Some(api.dll_path.clone()),
                rtx_vsr_status_text: "libmpv 原生引擎就绪".to_string(),
                ..Default::default()
            };
        };

        // Re-sync RTX VSR / RTX Video HDR only after the new video stream is decoded and verified 8-bit SDR
        if allow_rtx_sync && (entry.rtx_vsr_enabled || entry.rtx_hdr_enabled) {
            sync_rtx_filter(api, entry);
        }

        let idle_active = get_prop_flag(api, entry.ctx, "idle-active");
        let core_idle = get_prop_flag(api, entry.ctx, "core-idle");
        let vo_configured = get_prop_flag(api, entry.ctx, "vo-configured");
        let active_mpv_path = get_prop_str(api, entry.ctx, "path");
        let paused = get_prop_flag(api, entry.ctx, "pause");
        let muted = get_prop_flag(api, entry.ctx, "mute");
        let volume = (get_prop_f64(api, entry.ctx, "volume") / 100.0).clamp(0.0, 1.0);
        let playback_rate = {
            let sp = get_prop_f64(api, entry.ctx, "speed");
            if sp > 0.0 {
                sp
            } else {
                1.0
            }
        };
        let playback_time_opt = get_prop_f64_opt(api, entry.ctx, "playback-time");
        let time_pos = playback_time_opt.unwrap_or_else(|| get_prop_f64(api, entry.ctx, "time-pos"));
        let duration = get_prop_f64(api, entry.ctx, "duration");
        let out_w = get_prop_i64(api, entry.ctx, "video-out-params/w");
        let out_h = get_prop_i64(api, entry.ctx, "video-out-params/h");
        let video_width = if out_w > 0 {
            out_w
        } else {
            get_prop_i64(api, entry.ctx, "video-params/w")
        };
        let video_height = if out_h > 0 {
            out_h
        } else {
            effective_video_height(api, entry.ctx)
        };
        let hwdec_current = get_prop_str(api, entry.ctx, "hwdec-current");
        let video_codec = get_prop_str(api, entry.ctx, "video-codec");
        let audio_codec = get_prop_str(api, entry.ctx, "audio-codec-name");
        let vf = get_prop_str(api, entry.ctx, "vf");
        let eof_reached = get_prop_flag(api, entry.ctx, "eof-reached");
        let frame_ready = is_frame_ready(
            entry.current_path.as_deref(),
            &active_mpv_path,
            idle_active,
            core_idle,
            paused,
            eof_reached,
            vo_configured,
            playback_time_opt.is_some(),
            out_w,
            out_h,
        );
        let (pix, hw_pix, cm, gamma, primaries) = read_stream_color_params(api, entry.ctx);
        let high_bit_or_hdr = is_high_bit_or_hdr_params(&pix, &hw_pix, &cm, &gamma, &primaries);
        let is_hdr_stream = is_hdr_stream_params(&cm, &gamma, &primaries);
        let display_hdr_active = read_display_hdr_active(api, entry.ctx);

        let has_vsr_vf = vf.contains("d3d11vpp") && vf.contains("scaling-mode=nvidia");
        let has_rtx_hdr_vf = vf.contains("d3d11vpp") && vf.contains("nvidia-true-hdr");
        let is_d3d11va = hwdec_current.eq_ignore_ascii_case("d3d11va");
        let rtx_vsr_active =
            entry.rtx_vsr_enabled && !high_bit_or_hdr && has_vsr_vf && is_d3d11va;
        let rtx_hdr_active =
            entry.rtx_hdr_enabled && !high_bit_or_hdr && has_rtx_hdr_vf && is_d3d11va && display_hdr_active;
        let hdr_output_active =
            entry.hdr_passthrough_enabled && is_hdr_stream && display_hdr_active;
        let scale = if rtx_vsr_active {
            entry.last_applied_scale.max(1.5)
        } else {
            1.0
        };

        let hdr_status_text = if hdr_output_active {
            "原生 HDR 直通已生效（10-bit 原片真 HDR 直出，非 RTX 转换）".to_string()
        } else if is_hdr_stream && !display_hdr_active {
            "HDR 原片 · Windows HDR 未开启（已自动安全色调映射，请在系统屏幕设置开启 HDR）".to_string()
        } else if is_hdr_stream && !entry.hdr_passthrough_enabled {
            "HDR 片源 · 原生直通已关闭（色调映射）".to_string()
        } else if rtx_hdr_active {
            "NVIDIA RTX Video HDR 已生效（普通 8-bit SDR 实时转 HDR，可与超分同开）".to_string()
        } else if entry.rtx_hdr_enabled && entry.rtx_hdr_unsupported {
            "RTX Video HDR 不可用 · 请更新 libmpv-2.dll".to_string()
        } else if entry.rtx_hdr_enabled && !display_hdr_active {
            "RTX Video HDR 待机 · 请先在 Windows 开启 HDR".to_string()
        } else if entry.rtx_hdr_enabled && high_bit_or_hdr {
            "RTX Video HDR 跳过 · 10-bit 片源".to_string()
        } else if entry.hdr_passthrough_enabled {
            if display_hdr_active {
                "当前为 SDR 片源 · 原生 HDR 直通仅对真 HDR 原片生效（点底栏 HDR 胶囊可开启 RTX Video HDR）".to_string()
            } else {
                "Windows HDR 未开启 · 原生直通与 RTX Video HDR 均待机（请在系统屏幕设置开启 HDR）".to_string()
            }
        } else {
            "HDR 直通已关闭".to_string()
        };

        let rtx_vsr_status_text = if !entry.rtx_vsr_enabled {
            "RTX 超分未开启".to_string()
        } else if high_bit_or_hdr {
            "10-bit / HDR 原片已走原生直通，NVIDIA d3d11vpp 硬件管线不叠加 RTX 超分（防色深截断/紫屏）".to_string()
        } else if rtx_vsr_active {
            format!("RTX 超分已生效 · {:.1}x (d3d11va)", scale)
        } else if video_height > 0 && video_height >= entry.display_height {
            "当前片源已达原生高分阈值，RTX 超分待机（可在设置 → 02 阅读调整触发分辨率档位）".to_string()
        } else if !hwdec_current.is_empty() && !is_d3d11va {
            format!("RTX 超分未激活 · {}", hwdec_current)
        } else {
            "RTX 超分就绪".to_string()
        };

        let (display_width, display_height) = display_video_dims(api, entry.ctx);
        let video_zoom_scale = 2.0_f64.powf(entry.zoom).clamp(1.0, 8.0);
        let box_zoom_mode = entry.box_zoom_mode;
        let status = MpvStatus {
            available: true,
            dll_path: Some(api.dll_path.clone()),
            active: !idle_active && entry.current_path.is_some(),
            visible: false,
            path: entry.current_path.clone(),
            paused,
            muted,
            volume,
            playback_rate,
            time_pos,
            duration,
            video_width,
            video_height,
            display_width,
            display_height,
            video_zoom_scale,
            box_zoom_mode,
            hwdec_current,
            video_codec,
            audio_codec,
            rtx_vsr_enabled: entry.rtx_vsr_enabled,
            rtx_vsr_active,
            rtx_vsr_scale: scale,
            rtx_vsr_status_text,
            hdr_passthrough_enabled: entry.hdr_passthrough_enabled,
            hdr_output_active,
            rtx_hdr_enabled: entry.rtx_hdr_enabled,
            rtx_hdr_active,
            display_hdr_active,
            hdr_status_text,
            eof_reached,
            frame_ready,
        };
        drop(map);
        let visible = slot_geom_map()
            .lock()
            .ok()
            .and_then(|g| g.get(slot).map(|e| e.visible))
            .unwrap_or(false);
        MpvStatus { visible, ..status }
    }

    pub fn get_details(slot: &str) -> MpvDetails {
        let Some(api) = load_api() else {
            return MpvDetails::default();
        };
        let Ok(map) = slots_map().lock() else {
            return MpvDetails::default();
        };
        let Some(entry) = map.get(slot) else {
            return MpvDetails {
                available: true,
                ..Default::default()
            };
        };

        let out_w = get_prop_i64(api, entry.ctx, "video-out-params/w");
        let out_h = get_prop_i64(api, entry.ctx, "video-out-params/h");
        let video_width = if out_w > 0 { out_w } else { get_prop_i64(api, entry.ctx, "video-params/w") };
        let video_height = if out_h > 0 { out_h } else { effective_video_height(api, entry.ctx) };
        let fps = get_prop_f64_opt(api, entry.ctx, "container-fps")
            .or_else(|| get_prop_f64_opt(api, entry.ctx, "estimated-vf-fps"))
            .unwrap_or(0.0);
        let video_bitrate = get_prop_i64(api, entry.ctx, "video-bitrate");
        let audio_bitrate = get_prop_i64(api, entry.ctx, "audio-bitrate");
        let video_codec = get_prop_str(api, entry.ctx, "video-codec");
        let audio_codec = get_prop_str(api, entry.ctx, "audio-codec-name");
        let hwdec_current = get_prop_str(api, entry.ctx, "hwdec-current");
        let hw_pix = get_prop_str(api, entry.ctx, "video-params/hw-pixelformat");
        let pix = get_prop_str(api, entry.ctx, "video-params/pixelformat");
        let pixelformat = if !hw_pix.is_empty() { hw_pix.clone() } else { pix.clone() };
        let colormatrix = get_prop_str(api, entry.ctx, "video-params/colormatrix");
        let gamma = get_prop_str(api, entry.ctx, "video-params/gamma");
        let primaries = get_prop_str(api, entry.ctx, "video-params/primaries");
        let hdr_type = if colormatrix.to_ascii_lowercase().contains("dolby") {
            "Dolby Vision".to_string()
        } else if gamma.eq_ignore_ascii_case("pq") {
            "HDR10 (PQ)".to_string()
        } else if gamma.eq_ignore_ascii_case("hlg") {
            "HLG HDR".to_string()
        } else if is_high_bit_or_hdr_params(&pix, &hw_pix, &colormatrix, &gamma, &primaries) {
            "10-bit / 广色域".to_string()
        } else {
            "SDR (8-bit)".to_string()
        };
        let audio_channels = get_prop_i64(api, entry.ctx, "audio-params/channel-count");
        let audio_samplerate = get_prop_i64(api, entry.ctx, "audio-params/samplerate");
        let rotate = get_prop_i64(api, entry.ctx, "video-rotate");
        let loop_file = get_prop_str(api, entry.ctx, "loop-file");
        let ab_loop_a = get_prop_f64_opt(api, entry.ctx, "ab-loop-a");
        let ab_loop_b = get_prop_f64_opt(api, entry.ctx, "ab-loop-b");

        let mut tracks = Vec::new();
        let track_json = get_prop_str(api, entry.ctx, "track-list");
        if let Ok(serde_json::Value::Array(arr)) = serde_json::from_str::<serde_json::Value>(&track_json) {
            for item in arr {
                let ttype = item.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string();
                if ttype != "audio" && ttype != "sub" {
                    continue;
                }
                tracks.push(MpvTrackInfo {
                    id: item.get("id").and_then(|v| v.as_i64()).unwrap_or(0),
                    track_type: ttype,
                    title: item.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    lang: item.get("lang").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    codec: item.get("codec").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    selected: item.get("selected").and_then(|v| v.as_bool()).unwrap_or(false),
                    external: item.get("external").and_then(|v| v.as_bool()).unwrap_or(false),
                });
            }
        }

        MpvDetails {
            available: true,
            path: entry.current_path.clone(),
            video_width,
            video_height,
            fps,
            video_bitrate,
            audio_bitrate,
            video_codec,
            audio_codec,
            hwdec_current,
            pixelformat,
            hdr_type,
            audio_channels,
            audio_samplerate,
            rotate,
            loop_file,
            ab_loop_a,
            ab_loop_b,
            tracks,
        }
    }

    pub fn take_screenshot(slot: &str) -> Result<String, String> {
        let api = load_api().ok_or_else(|| "libmpv-2.dll 不可用".to_string())?;
        let map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
        let entry = map.get(slot).ok_or_else(|| "播放器未加载视频".to_string())?;
        let src_path = entry
            .current_path
            .as_deref()
            .ok_or_else(|| "当前没有正在播放的视频".to_string())?;
        let p = std::path::Path::new(src_path);
        let save_dir = p
            .parent()
            .filter(|d| d.is_dir())
            .map(|d| d.to_path_buf())
            .or_else(dirs::picture_dir)
            .or_else(dirs::desktop_dir)
            .unwrap_or_else(std::env::temp_dir);
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("video");
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let out_path = save_dir.join(format!("{stem}_frame_{ts}.png"));
        let out_str = out_path.to_string_lossy().to_string();
        run_mpv_cmd(api, entry.ctx, &["screenshot-to-file", &out_str, "video"])?;
        Ok(out_str)
    }

    pub fn set_zoom_mode(app: &AppHandle, slot: &str, enabled: bool) -> Result<bool, String> {
        let info = {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            let Some(entry) = map.get_mut(slot) else {
                return Ok(false);
            };
            entry.box_zoom_mode = enabled;
            let scale = 2.0_f64.powf(entry.zoom).clamp(1.0, 8.0);
            sync_host_zoom_flags(entry.child_hwnd, enabled, scale > 1.01);
            (
                entry.child_hwnd,
                entry.window_label.clone(),
                scale,
                entry.pan_x,
                entry.pan_y,
            )
        };
        if !enabled {
            let hwnd_raw = info.0;
            let _ = app.run_on_main_thread(move || unsafe {
                crate::video_zoom::overlay::hide(hwnd_raw);
            });
        }
        emit_zoom_state(app, &info.1, slot, info.2, info.3, info.4, enabled);
        Ok(true)
    }

    pub fn reset_zoom(app: &AppHandle, slot: &str) -> Result<bool, String> {
        let Some(api) = load_api() else {
            return Ok(false);
        };
        let info = {
            let mut map = slots_map().lock().map_err(|_| "slot lock poisoned")?;
            let Some(entry) = map.get_mut(slot) else {
                return Ok(false);
            };
            entry.zoom = 0.0;
            entry.pan_x = 0.0;
            entry.pan_y = 0.0;
            entry.box_zoom_mode = false;
            let _ = set_prop_f64(api, entry.ctx, "video-zoom", 0.0);
            let _ = set_prop_f64(api, entry.ctx, "video-pan-x", 0.0);
            let _ = set_prop_f64(api, entry.ctx, "video-pan-y", 0.0);
            sync_host_zoom_flags(entry.child_hwnd, false, false);
            (entry.child_hwnd, entry.window_label.clone())
        };
        let hwnd_raw = info.0;
        let _ = app.run_on_main_thread(move || unsafe {
            crate::video_zoom::overlay::hide(hwnd_raw);
        });
        emit_zoom_state(app, &info.1, slot, 1.0, 0.0, 0.0, false);
        Ok(true)
    }
}

// ============================================================================
// Non-Windows Stub
// ============================================================================
#[cfg(not(target_os = "windows"))]
mod imp {
    use super::*;

    pub fn is_available() -> (bool, Option<String>) {
        (false, None)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn load_file(
        _app: &AppHandle,
        _slot: &str,
        _window_label: &str,
        _file_path: &str,
        _start_time: f64,
        _muted: bool,
        _volume: f64,
        _playback_rate: f64,
        _rtx_vsr: bool,
        _display_height: i64,
    ) -> Result<MpvStatus, String> {
        Err("libmpv 原生引擎仅支持 Windows".to_string())
    }

    pub fn set_bounds(
        _app: &AppHandle,
        _slot: &str,
        _x: i32,
        _y: i32,
        _width: i32,
        _height: i32,
        _visible: bool,
    ) -> Result<bool, String> {
        Ok(false)
    }

    pub fn sync_parent_geometry(_app: &AppHandle, _slot: &str) {}

    pub fn runtime_log(_msg: &str) {}

    #[allow(clippy::too_many_arguments)]
    pub fn load_file_with_seq(
        _app: &AppHandle,
        _slot: &str,
        _window_label: &str,
        _file_path: &str,
        _start_time: f64,
        _muted: bool,
        _volume: f64,
        _playback_rate: f64,
        _rtx_vsr: bool,
        _display_height: i64,
        _load_seq: u64,
    ) -> Result<MpvStatus, String> {
        Err("libmpv 原生引擎仅支持 Windows".to_string())
    }

    pub fn hide_slot(_app: &AppHandle, _slot: &str, _pause: bool) -> Result<bool, String> {
        Ok(false)
    }

    pub fn hide_slot_with_seq(
        _app: &AppHandle,
        _slot: &str,
        _pause: bool,
        _op_seq: u64,
    ) -> Result<bool, String> {
        Ok(false)
    }

    pub fn destroy_slot(_app: &AppHandle, _slot: &str) -> Result<bool, String> {
        Ok(false)
    }

    pub fn shutdown_all_async(_app: &AppHandle) -> Option<std::sync::mpsc::Receiver<()>> {
        None
    }

    pub fn command(_slot: &str, _args: Vec<String>) -> Result<bool, String> {
        Err("libmpv 原生引擎仅支持 Windows".to_string())
    }

    pub fn set_property(_slot: &str, _name: &str, _value: serde_json::Value) -> Result<bool, String> {
        Err("libmpv 原生引擎仅支持 Windows".to_string())
    }

    pub fn set_rtx_vsr(
        _slot: &str,
        _enabled: bool,
        _display_height: i64,
    ) -> Result<MpvStatus, String> {
        Ok(MpvStatus::default())
    }

    pub fn set_scale_quality(_slot: &str, _quality: &str) -> Result<MpvStatus, String> {
        Ok(MpvStatus::default())
    }

    pub fn set_hdr_config(
        _slot: &str,
        hdr_passthrough: bool,
        rtx_hdr: bool,
    ) -> Result<MpvStatus, String> {
        Ok(MpvStatus {
            hdr_passthrough_enabled: hdr_passthrough,
            rtx_hdr_enabled: rtx_hdr,
            ..Default::default()
        })
    }

    pub fn get_status(_slot: &str) -> MpvStatus {
        MpvStatus::default()
    }

    pub fn get_details(_slot: &str) -> MpvDetails {
        MpvDetails::default()
    }

    pub fn take_screenshot(_slot: &str) -> Result<String, String> {
        Err("libmpv 原生引擎仅支持 Windows".to_string())
    }

    pub fn set_zoom_mode(_app: &AppHandle, _slot: &str, _enabled: bool) -> Result<bool, String> {
        Ok(false)
    }

    pub fn reset_zoom(_app: &AppHandle, _slot: &str) -> Result<bool, String> {
        Ok(false)
    }
}

pub use imp::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rtx_vsr_gate_blocks_empty_and_hdr_and_dolby_vision_params() {
        // Switching videos before decoder populates params: must fail closed
        assert!(!is_confirmed_8bit_sdr("", "", "", "", ""));
        assert!(!is_confirmed_8bit_sdr("d3d11", "", "", "", ""));
        // iPhone 10-bit P010 Dolby Vision Profile 8 HDR
        assert!(is_high_bit_or_hdr_params(
            "d3d11",
            "p010",
            "dolbyvision",
            "pq",
            "bt.2020"
        ));
        assert!(!is_confirmed_8bit_sdr(
            "d3d11",
            "p010",
            "dolbyvision",
            "pq",
            "bt.2020"
        ));
        // Even if only colormatrix=dolbyvision or gamma=hlg is set
        assert!(!is_confirmed_8bit_sdr(
            "d3d11",
            "nv12",
            "dolbyvision",
            "bt.1886",
            "bt.709"
        ));
        assert!(!is_confirmed_8bit_sdr(
            "d3d11",
            "nv12",
            "bt.709",
            "hlg",
            "bt.709"
        ));
        // Confirmed 8-bit SDR NV12 -> allowed
        assert!(is_confirmed_8bit_sdr(
            "d3d11",
            "nv12",
            "bt.709",
            "bt.1886",
            "bt.709"
        ));
        assert!(is_confirmed_8bit_sdr("yuv420p", "", "bt.709", "bt.1886", "bt.709"));
    }

    #[test]
    fn normalize_path_and_rotated_height_match_windows_unc_and_portrait() {
        assert_eq!(
            normalize_mpv_path(r"\\192.168.1.10\Media\Test\IMG_3482.MP4"),
            normalize_mpv_path(r"\\?\UNC\192.168.1.10\Media\Test\img_3482.mp4")
        );
        assert_eq!(rotated_source_height(1920, 1080, 90), 1920);
        assert_eq!(rotated_source_height(1920, 1080, 0), 1080);
        assert_eq!(rotated_source_height(1080, 1920, 0), 1920);
    }

    #[test]
    fn frame_ready_blocks_stale_previous_video_and_unopened_stream() {
        let next = Some(r"\\192.168.1.10\Media\Test\IMG_3482.mp4");
        // Still displaying previous video's keep-open tail frame
        assert!(!is_frame_ready(
            next,
            r"\\192.168.1.10\Media\Test\IMG_3481.mp4",
            false,
            false,
            false,
            false,
            true,
            true,
            1920,
            1080
        ));
        // Path updated to new video, still opening / decoding first frame (core_idle or no playback-time)
        assert!(!is_frame_ready(
            next,
            r"\\192.168.1.10\Media\Test\IMG_3482.mp4",
            false,
            true,
            false,
            false,
            true,
            false,
            1920,
            1080
        ));
        // New video decoded & presented to VO
        assert!(is_frame_ready(
            next,
            r"\\?\UNC\192.168.1.10\Media\Test\img_3482.mp4",
            false,
            false,
            false,
            false,
            true,
            true,
            1920,
            1080
        ));
        // Paused on ready frame is still ready
        assert!(is_frame_ready(
            next,
            r"\\192.168.1.10\Media\Test\IMG_3482.mp4",
            false,
            true,
            true,
            false,
            true,
            true,
            1920,
            1080
        ));
    }

    #[test]
    fn slot_op_seq_prevents_stale_hide_or_load_from_outracing_newer_load() {
        let slot = "test-seq-slot";
        let hide_seq = next_slot_op_seq();
        let load_seq_1 = begin_slot_load(slot);
        let load_seq_2 = begin_slot_load(slot);
        assert!(is_slot_load_newer(slot, hide_seq));
        assert!(is_slot_load_newer(slot, load_seq_1));
        assert!(!is_slot_load_newer(slot, load_seq_2));
        let newer_hide = next_slot_op_seq();
        assert!(!is_slot_load_newer(slot, newer_hide));
    }

    #[test]
    fn d3d11vpp_filter_combines_rtx_vsr_and_nvidia_true_hdr_cleanly() {
        assert_eq!(build_d3d11vpp_filter(1.0, false), None);
        assert_eq!(
            build_d3d11vpp_filter(2.0, false).as_deref(),
            Some("d3d11vpp=scale=2.0:scaling-mode=nvidia")
        );
        assert_eq!(
            build_d3d11vpp_filter(1.0, true).as_deref(),
            Some("d3d11vpp=nvidia-true-hdr")
        );
        assert_eq!(
            build_d3d11vpp_filter(1.5, true).as_deref(),
            Some("d3d11vpp=scale=1.5:scaling-mode=nvidia:nvidia-true-hdr")
        );
    }

    #[test]
    fn test_scale_quality_options_mapping() {
        let sharp = scale_quality_options(true);
        assert!(sharp.contains(&("scale", "ewa_lanczossharp")));
        assert!(sharp.contains(&("cscale", "ewa_lanczossoft")));
        assert!(sharp.contains(&("sigmoid-upscaling", "yes")));
        let balanced = scale_quality_options(false);
        assert!(balanced.contains(&("scale", "spline36")));
        assert!(balanced.contains(&("sigmoid-upscaling", "no")));
    }

    #[test]
    fn hdr_display_and_stream_detection_handle_pq_hlg_dovi_and_sdr() {
        assert!(is_display_hdr_active(1000.0, "pq"));
        assert!(is_display_hdr_active(400.0, ""));
        assert!(is_display_hdr_active(203.0, "scrgb"));
        assert!(!is_display_hdr_active(203.0, "bt.1886"));
        assert!(!is_display_hdr_active(0.0, ""));

        assert!(is_hdr_stream_params("bt.2020-ncl", "pq", "bt.2020"));
        assert!(is_hdr_stream_params("dolbyvision", "pq", "bt.2020"));
        assert!(is_hdr_stream_params("bt.2020-ncl", "hlg", "bt.2020"));
        assert!(!is_hdr_stream_params("bt.709", "bt.1886", "bt.709"));
    }
}
