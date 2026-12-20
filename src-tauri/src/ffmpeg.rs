use crate::cache;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const MAX_CONCURRENT_FFMPEG: usize = 2;
const FFMPEG_PASS_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPlaybackInfo {
    pub ok: bool,
    pub playable_path: String,
    pub remuxed: bool,
    pub transcoded: bool,
    pub ffmpeg_available: bool,
    pub error: Option<String>,
}

struct FfmpegPermit {
    state: Arc<(Mutex<usize>, Condvar)>,
}

impl Drop for FfmpegPermit {
    fn drop(&mut self) {
        let (lock, cvar) = &*self.state;
        if let Ok(mut active) = lock.lock() {
            *active = active.saturating_sub(1);
            cvar.notify_one();
        }
    }
}

fn acquire_ffmpeg_permit() -> FfmpegPermit {
    static SEM: OnceLock<Arc<(Mutex<usize>, Condvar)>> = OnceLock::new();
    let state = SEM
        .get_or_init(|| Arc::new((Mutex::new(0), Condvar::new())))
        .clone();
    {
        let (lock, cvar) = &*state;
        if let Ok(mut active) = lock.lock() {
            while *active >= MAX_CONCURRENT_FFMPEG {
                active = cvar.wait(active).unwrap_or_else(|e| e.into_inner());
            }
            *active += 1;
        }
    }
    FfmpegPermit { state }
}

fn in_flight_map() -> &'static Mutex<HashMap<String, Arc<Mutex<()>>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn active_ffmpeg_pids() -> &'static Mutex<HashSet<u32>> {
    static PIDS: OnceLock<Mutex<HashSet<u32>>> = OnceLock::new();
    PIDS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn kill_active_processes() {
    let pids: Vec<u32> = {
        let mut guard = active_ffmpeg_pids()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.drain().collect()
    };
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
        for pid in pids {
            unsafe {
                if let Ok(handle) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                    let _ = TerminateProcess(handle, 1);
                    let _ = CloseHandle(handle);
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = pids;
}

#[cfg(target_os = "windows")]
fn assign_to_kill_job(pid: u32) {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    static JOB: OnceLock<Option<isize>> = OnceLock::new();
    let job_raw = *JOB.get_or_init(|| unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else {
            return None;
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok.is_ok() {
            Some(job.0 as isize)
        } else {
            let _ = CloseHandle(job);
            None
        }
    });
    if let Some(raw) = job_raw {
        unsafe {
            if let Ok(proc_handle) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) {
                let _ = AssignProcessToJobObject(HANDLE(raw as *mut std::ffi::c_void), proc_handle);
                let _ = CloseHandle(proc_handle);
            }
        }
    }
}

struct KeyLockGuard {
    key: String,
    lock: Arc<Mutex<()>>,
}

impl Drop for KeyLockGuard {
    fn drop(&mut self) {
        let mut map = in_flight_map().lock().unwrap_or_else(|e| e.into_inner());
        if Arc::strong_count(&self.lock) <= 2 {
            map.remove(&self.key);
        }
    }
}

fn acquire_key_lock(key: &str) -> KeyLockGuard {
    let mut map = in_flight_map().lock().unwrap_or_else(|e| e.into_inner());
    let lock = map
        .entry(key.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone();
    KeyLockGuard {
        key: key.to_string(),
        lock,
    }
}

pub fn needs_remux(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "mkv"
            | "avi"
            | "flv"
            | "ts"
            | "m2ts"
            | "mts"
            | "wmv"
            | "rmvb"
            | "rm"
            | "mpg"
            | "mpeg"
            | "vob"
            | "3gp"
            | "3g2"
            | "ogv"
            | "f4v"
            | "asf"
            | "divx"
            | "mxf"
            | "m2v"
            | "wtv"
            | "dat"
            | "trp"
            | "tp"
            | "ivf"
    )
}

pub fn find_ffmpeg_binary() -> Option<PathBuf> {
    static CACHED: OnceLock<Option<PathBuf>> = OnceLock::new();
    CACHED
        .get_or_init(|| {
            let exe_name = if cfg!(target_os = "windows") {
                "ffmpeg.exe"
            } else {
                "ffmpeg"
            };
            let mut candidates: Vec<PathBuf> = Vec::new();
            if let Ok(exe) = std::env::current_exe() {
                if let Some(dir) = exe.parent() {
                    candidates.push(dir.join(exe_name));
                    candidates.push(dir.join("resources").join(exe_name));
                    candidates.push(dir.join("bin").join(exe_name));
                    if let Some(parent) = dir.parent() {
                        candidates.push(parent.join("resources").join(exe_name));
                        if let Some(grand) = parent.parent() {
                            candidates.push(grand.join("resources").join(exe_name));
                        }
                    }
                }
            }
            if let Ok(cwd) = std::env::current_dir() {
                candidates.push(cwd.join(exe_name));
                candidates.push(cwd.join("resources").join(exe_name));
                candidates.push(cwd.join("src-tauri").join("resources").join(exe_name));
            }
            let mut seen = HashSet::new();
            for c in candidates {
                let norm = c.to_string_lossy().to_ascii_lowercase();
                if seen.insert(norm) && c.is_file() {
                    return Some(c);
                }
            }
            // Fallback to system PATH
            let mut cmd = Command::new(exe_name);
            cmd.arg("-version");
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if cmd.output().map(|o| o.status.success()).unwrap_or(false) {
                return Some(PathBuf::from(exe_name));
            }
            None
        })
        .clone()
}

fn file_meta_sig(path: &Path) -> (f64, u64) {
    match fs::metadata(path) {
        Ok(m) => {
            let size = m.len();
            let mtime_ms = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64() * 1000.0)
                .unwrap_or(0.0);
            (mtime_ms, size)
        }
        Err(_) => (0.0, 0),
    }
}

fn run_ffmpeg_pass(ffmpeg: &Path, input: &Path, output: &Path, extra_args: &[&str]) -> bool {
    if let Some(parent) = output.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = output.with_extension(format!("part.{}.mp4", std::process::id()));
    let _ = fs::remove_file(&tmp);

    let mut cmd = Command::new(ffmpeg);
    cmd.arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y")
        .arg("-i")
        .arg(input)
        .arg("-map")
        .arg("0:v:0")
        .arg("-map")
        .arg("0:a:0?")
        .args(extra_args)
        .arg("-movflags")
        .arg("+faststart")
        .arg(&tmp)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let Ok(mut child) = cmd.spawn() else {
        crate::mpv_engine::runtime_log(&format!(
            "ffmpeg WARN: failed to spawn {} for {}",
            ffmpeg.display(),
            input.display()
        ));
        let _ = fs::remove_file(&tmp);
        return false;
    };
    let pid = child.id();
    #[cfg(target_os = "windows")]
    assign_to_kill_job(pid);
    if let Ok(mut guard) = active_ffmpeg_pids().lock() {
        guard.insert(pid);
    }

    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = pipe.read_to_string(&mut buf);
            buf
        })
    });

    let started = Instant::now();
    let mut timed_out = false;
    let mut status_ok = false;
    loop {
        match child.try_wait() {
            Ok(Some(st)) => {
                status_ok = st.success();
                break;
            }
            Ok(None) => {
                if started.elapsed() >= FFMPEG_PASS_TIMEOUT {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }

    if let Ok(mut guard) = active_ffmpeg_pids().lock() {
        guard.remove(&pid);
    }

    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let ok = status_ok && !timed_out && cache::file_usable(&tmp);

    if ok {
        let _ = fs::remove_file(output);
        if fs::rename(&tmp, output).is_ok() {
            return true;
        }
    }
    let tail = stderr_text
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("");
    crate::mpv_engine::runtime_log(&format!(
        "ffmpeg WARN: pass failed (timeout={timed_out}) input={} err={}",
        input.display(),
        tail.chars().take(200).collect::<String>()
    ));
    let _ = fs::remove_file(&tmp);
    false
}

/// Prepare non-native containers (MKV/AVI/FLV/TS/WMV/RMVB/MPG...) for instant seeking in WebView2.
/// Pass 1: lossless video + audio copy (preserves HDR10/HLG 10-bit).
/// Pass 2: lossless video copy + AAC audio (handles AC3/DTS/TrueHD/Opus).
/// Pass 3: GPU NVENC H.264 -> fallback libx264 ultrafast + AAC.
pub fn prepare_playback(file_path: &Path, cache_dir: &Path) -> VideoPlaybackInfo {
    let raw_str = file_path.to_string_lossy().to_string();
    let ffmpeg = find_ffmpeg_binary();

    if !needs_remux(file_path) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: raw_str,
            remuxed: false,
            transcoded: false,
            ffmpeg_available: ffmpeg.is_some(),
            error: None,
        };
    }

    let Some(ffmpeg_bin) = ffmpeg else {
        return VideoPlaybackInfo {
            ok: false,
            playable_path: raw_str,
            remuxed: false,
            transcoded: false,
            ffmpeg_available: false,
            error: Some("未检测到 ffmpeg.exe，无法解析此容器格式；请将 ffmpeg.exe 放到程序目录或系统 PATH 中。".to_string()),
        };
    };

    let (mtime_ms, size) = file_meta_sig(file_path);
    let target = cache::cache_key_path(cache_dir, &raw_str, mtime_ms, size, "videos", 0, "mp4");
    if cache::file_usable(&target) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: false,
            ffmpeg_available: true,
            error: None,
        };
    }

    let key_guard = acquire_key_lock(&target.to_string_lossy());
    let _guard = key_guard.lock.lock().unwrap_or_else(|e| e.into_inner());
    if cache::file_usable(&target) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: false,
            ffmpeg_available: true,
            error: None,
        };
    }

    let _permit = acquire_ffmpeg_permit();

    // Pass 1: pure lossless remux
    if run_ffmpeg_pass(&ffmpeg_bin, file_path, &target, &["-c:v", "copy", "-c:a", "copy"]) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: false,
            ffmpeg_available: true,
            error: None,
        };
    }

    // Pass 2: lossless video copy + AAC audio
    if run_ffmpeg_pass(
        &ffmpeg_bin,
        file_path,
        &target,
        &["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2"],
    ) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: false,
            ffmpeg_available: true,
            error: None,
        };
    }

    // Pass 3: GPU NVENC H.264 -> fallback libx264 ultrafast
    if run_ffmpeg_pass(
        &ffmpeg_bin,
        file_path,
        &target,
        &[
            "-c:v", "h264_nvenc", "-preset", "p3", "-cq", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2",
        ],
    ) || run_ffmpeg_pass(
        &ffmpeg_bin,
        file_path,
        &target,
        &[
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2",
        ],
    ) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: true,
            ffmpeg_available: true,
            error: None,
        };
    }

    VideoPlaybackInfo {
        ok: false,
        playable_path: raw_str,
        remuxed: false,
        transcoded: false,
        ffmpeg_available: true,
        error: Some("FFmpeg 无法转换此视频流，可点击下方使用系统播放器打开。".to_string()),
    }
}

/// Hardware-accelerated fallback transcode for ANY video (including MP4/MOV with unsupported HEVC/10-bit/AC3/DTS/MPEG4)
/// when WebView2's native <video> element reports a decode error.
pub fn transcode_fallback(file_path: &Path, cache_dir: &Path) -> VideoPlaybackInfo {
    let raw_str = file_path.to_string_lossy().to_string();
    let Some(ffmpeg_bin) = find_ffmpeg_binary() else {
        return VideoPlaybackInfo {
            ok: false,
            playable_path: raw_str,
            remuxed: false,
            transcoded: false,
            ffmpeg_available: false,
            error: Some("未找到 ffmpeg.exe，无法自动转码兼容此视频编码。".to_string()),
        };
    };

    let (mtime_ms, size) = file_meta_sig(file_path);
    let target = cache::cache_key_path(cache_dir, &raw_str, mtime_ms, size, "videos", 1, "mp4");
    if cache::file_usable(&target) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: true,
            ffmpeg_available: true,
            error: None,
        };
    }

    let key_guard = acquire_key_lock(&target.to_string_lossy());
    let _guard = key_guard.lock.lock().unwrap_or_else(|e| e.into_inner());
    if cache::file_usable(&target) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: true,
            ffmpeg_available: true,
            error: None,
        };
    }

    let _permit = acquire_ffmpeg_permit();

    // First try lossless video copy + AAC (super fast if only audio codec like AC3/DTS/EAC3 failed)
    // Skip copy if the file is already .mp4/.mov and video codec itself might be unsupported HEVC;
    // go straight to GPU h264_nvenc (300+ fps on RTX 4060 Ti/4070) -> fallback libx264 ultrafast!
    if run_ffmpeg_pass(
        &ffmpeg_bin,
        file_path,
        &target,
        &[
            "-c:v", "h264_nvenc", "-preset", "p3", "-cq", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2",
        ],
    ) || run_ffmpeg_pass(
        &ffmpeg_bin,
        file_path,
        &target,
        &[
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2",
        ],
    ) {
        return VideoPlaybackInfo {
            ok: true,
            playable_path: target.to_string_lossy().to_string(),
            remuxed: true,
            transcoded: true,
            ffmpeg_available: true,
            error: None,
        };
    }

    VideoPlaybackInfo {
        ok: false,
        playable_path: raw_str,
        remuxed: false,
        transcoded: false,
        ffmpeg_available: true,
        error: Some("硬件与软件转码均未能解码此视频，建议使用系统播放器打开。".to_string()),
    }
}

/// Auto-detect sibling `<stem>.vtt` or `<stem>.srt` subtitle file and return WebVTT text.
pub fn load_sibling_subtitle_vtt(video_path: &Path) -> Option<String> {
    let vtt_path = video_path.with_extension("vtt");
    if vtt_path.is_file() {
        if let Ok(content) = fs::read_to_string(&vtt_path) {
            return Some(content);
        }
    }
    let srt_path = video_path.with_extension("srt");
    if srt_path.is_file() {
        if let Ok(bytes) = fs::read(&srt_path) {
            let text = String::from_utf8_lossy(&bytes).into_owned();
            return Some(srt_to_vtt(&text));
        }
    }
    None
}

fn srt_to_vtt(srt: &str) -> String {
    let cleaned = srt.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut out = String::with_capacity(cleaned.len() + 16);
    out.push_str("WEBVTT\n\n");
    for line in cleaned.lines() {
        if line.contains("-->") {
            out.push_str(&line.replace(',', "."));
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

/// Fast single-frame JPEG poster extraction via bundled ffmpeg (fallback when Windows Shell has no codec,
/// e.g. MKV/FLV/TS/RMVB). Uses fast input seeking and outputs directly to stdout with an 8s timeout.
pub fn extract_video_frame_jpg(input: &Path, max_dim: u32) -> Option<Vec<u8>> {
    let ffmpeg = find_ffmpeg_binary()?;
    let max = max_dim.clamp(64, 1024);
    let vf = format!(
        "scale='if(gte(iw,ih),min(iw,{max}),-2)':'if(gte(iw,ih),-2,min(ih,{max}))'"
    );

    for seek in ["0.5", "0"] {
        let mut cmd = Command::new(&ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            seek,
            "-i",
        ])
        .arg(input)
        .args([
            "-frames:v",
            "1",
            "-vf",
            &vf,
            "-q:v",
            "4",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let Ok(mut child) = cmd.spawn() else {
            return None;
        };
        let pid = child.id();
        #[cfg(target_os = "windows")]
        assign_to_kill_job(pid);
        if let Ok(mut pids) = active_ffmpeg_pids().lock() {
            pids.insert(pid);
        }

        let mut stdout = child.stdout.take();
        let reader_handle = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(ref mut out) = stdout {
                let _ = out.take(2 * 1024 * 1024).read_to_end(&mut buf);
            }
            buf
        });

        let start = Instant::now();
        let mut finished = false;
        while start.elapsed() < Duration::from_secs(8) {
            match child.try_wait() {
                Ok(Some(status)) => {
                    finished = status.success();
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        if !finished {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Ok(mut pids) = active_ffmpeg_pids().lock() {
            pids.remove(&pid);
        }

        let bytes = reader_handle.join().unwrap_or_default();
        if finished && bytes.len() > 256 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
            return Some(bytes);
        }
    }

    None
}
