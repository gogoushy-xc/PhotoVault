use crate::cache;
use crate::ffmpeg;
use crate::library;
use crate::raw_preview;
use crate::video_thumb;
use crate::wic;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{GenericImageView, ImageEncoder};
use serde::Serialize;
use std::borrow::Cow;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

const MAX_RUST_DECODE_PIXELS: u64 = 120_000_000;
const META_CACHE_CAP: usize = 2048;

struct DecodeSemaphore {
    active: Mutex<usize>,
    cvar: Condvar,
    limit: usize,
}

struct DecodePermit {
    sem: &'static DecodeSemaphore,
}

impl DecodeSemaphore {
    fn acquire(&'static self) -> DecodePermit {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        while *active >= self.limit {
            active = self.cvar.wait(active).unwrap_or_else(|e| e.into_inner());
        }
        *active += 1;
        DecodePermit { sem: self }
    }
}

impl Drop for DecodePermit {
    fn drop(&mut self) {
        let mut active = self.sem.active.lock().unwrap_or_else(|e| e.into_inner());
        *active = active.saturating_sub(1);
        self.sem.cvar.notify_one();
    }
}

static BG_DECODE_SEM: OnceLock<DecodeSemaphore> = OnceLock::new();
static VIDEO_THUMB_SEM: OnceLock<DecodeSemaphore> = OnceLock::new();

fn acquire_bg_decode_permit() -> DecodePermit {
    BG_DECODE_SEM
        .get_or_init(|| {
            let cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(6)
                .clamp(4, 12);
            DecodeSemaphore {
                active: Mutex::new(0),
                cvar: Condvar::new(),
                limit: cores,
            }
        })
        .acquire()
}

fn acquire_video_thumb_permit() -> DecodePermit {
    VIDEO_THUMB_SEM
        .get_or_init(|| DecodeSemaphore {
            active: Mutex::new(0),
            cvar: Condvar::new(),
            limit: 3,
        })
        .acquire()
}

fn may_have_alpha(path: &Path) -> bool {
    matches!(library::ext_of(path).as_str(), "png" | "apng" | "webp" | "ico")
}

fn dim_cache() -> &'static Mutex<HashMap<(String, u64, u64), DimensionsResult>> {
    static MAP: OnceLock<Mutex<HashMap<(String, u64, u64), DimensionsResult>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn meta_cache() -> &'static Mutex<HashMap<(String, u64, u64), MetadataResult>> {
    static MAP: OnceLock<Mutex<HashMap<(String, u64, u64), MetadataResult>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

static INFLIGHT_LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();

fn acquire_target_lock(target: &Path) -> Arc<Mutex<()>> {
    let map = INFLIGHT_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .entry(target.to_path_buf())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

fn release_target_lock(target: &Path, gate: Arc<Mutex<()>>) {
    let map = INFLIGHT_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    if Arc::strong_count(&gate) <= 2 {
        guard.remove(target);
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaUrlResult {
    pub url: String,
    pub cached: bool,
    pub fallback: bool,
    pub original: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DimensionsResult {
    pub width: u32,
    pub height: u32,
    pub display_width: u32,
    pub display_height: u32,
    pub orientation: u32,
    pub size: u64,
    pub mtime_ms: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HdrInfo {
    pub hdr_source: bool,
    pub gain_map: bool,
    pub wide_gamut: bool,
    pub color_space: String,
    pub display_mode: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataResult {
    pub path: String,
    pub name: String,
    pub ext: String,
    #[serde(rename = "type")]
    pub file_type: String,
    pub kind: String,
    pub width: u32,
    pub height: u32,
    pub display_width: u32,
    pub display_height: u32,
    pub orientation: u32,
    pub size: u64,
    pub mtime_ms: f64,
    pub make: Option<String>,
    pub model: Option<String>,
    pub lens: Option<String>,
    pub software: Option<String>,
    pub iso: Option<u32>,
    pub f_number: Option<f64>,
    pub exposure_time: Option<f64>,
    pub focal_length: Option<f64>,
    pub focal_length35: Option<f64>,
    pub date_taken: Option<String>,
    pub hdr: Option<HdrInfo>,
    pub heic: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveVideoResult {
    pub path: String,
    pub url: String,
    pub name: String,
    pub ext: String,
    pub size: u64,
    pub mtime_ms: f64,
}

pub fn get_thumbnail(cache_root: &Path, file_path: &str, max: u32) -> Result<MediaUrlResult, String> {
    build_resized(cache_root, file_path, "thumbs", max.clamp(64, 1024), 82)
}

pub fn get_preview(cache_root: &Path, file_path: &str, max: u32) -> Result<MediaUrlResult, String> {
    build_resized(cache_root, file_path, "previews", max.clamp(320, 3200), 88)
}

fn build_resized(
    cache_root: &Path,
    file_path: &str,
    variant: &str,
    max: u32,
    quality: u8,
) -> Result<MediaUrlResult, String> {
    let path = Path::new(file_path);
    let meta = fs::metadata(path).map_err(|e| format!("无法读取图片：{}", e))?;
    if !meta.is_file() {
        return Err("文件不存在".to_string());
    }
    let ext = library::ext_of(path);
    // SVG is natively vector-rendered by WebView2 at zero decode cost.
    if ext == "svg" {
        return Ok(MediaUrlResult {
            url: file_path.to_string(),
            cached: false,
            fallback: false,
            original: true,
            width: None,
            height: None,
        });
    }
    let mtime_ms = library::mtime_ms_from_meta(&meta);
    let check_alpha = may_have_alpha(path);
    let jpg_target = cache::cache_key_path(cache_root, file_path, mtime_ms, meta.len(), variant, max, "jpg");
    let png_target = if check_alpha {
        Some(cache::cache_key_path(cache_root, file_path, mtime_ms, meta.len(), variant, max, "png"))
    } else {
        None
    };

    if let Some(ref pt) = png_target {
        if cache::file_usable(pt) {
            return Ok(MediaUrlResult {
                url: pt.to_string_lossy().to_string(),
                cached: true,
                fallback: false,
                original: false,
                width: None,
                height: None,
            });
        }
    }
    if cache::file_usable(&jpg_target) {
        return Ok(MediaUrlResult {
            url: jpg_target.to_string_lossy().to_string(),
            cached: true,
            fallback: false,
            original: false,
            width: None,
            height: None,
        });
    }

    let gate = acquire_target_lock(&jpg_target);
    let result = {
        let _lock = gate.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref pt) = png_target.as_ref().filter(|pt| cache::file_usable(pt)) {
            Ok(MediaUrlResult {
                url: pt.to_string_lossy().to_string(),
                cached: true,
                fallback: false,
                original: false,
                width: None,
                height: None,
            })
        } else if cache::file_usable(&jpg_target) {
            Ok(MediaUrlResult {
                url: jpg_target.to_string_lossy().to_string(),
                cached: true,
                fallback: false,
                original: false,
                width: None,
                height: None,
            })
        } else if library::is_supported_video(path) {
            // Isolate slow video thumbnail extraction in its own permit pool so image grids never stall.
            let _permit = acquire_video_thumb_permit();
            match video_thumb::extract_video_thumbnail(path, max) {
                Ok(img) => {
                    let (orig_w, orig_h) = img.dimensions();
                    let resized = if orig_w > max || orig_h > max {
                        img.thumbnail(max, max)
                    } else {
                        img
                    };
                    let rgb = resized.to_rgb8();
                    let mut buf = Vec::new();
                    let mut encoder = JpegEncoder::new_with_quality(&mut buf, quality);
                    if encoder.encode_image(&rgb).is_ok() && cache::atomic_write(&jpg_target, &buf).is_ok() {
                        Ok(MediaUrlResult {
                            url: jpg_target.to_string_lossy().to_string(),
                            cached: false,
                            fallback: false,
                            original: false,
                            width: Some(orig_w),
                            height: Some(orig_h),
                        })
                    } else {
                        Ok(MediaUrlResult {
                            url: String::new(),
                            cached: false,
                            fallback: true,
                            original: false,
                            width: None,
                            height: None,
                        })
                    }
                }
                Err(_) => {
                    // Fallback to bundled ffmpeg fast single-frame poster extraction (supports MKV/FLV/TS/RMVB)
                    if let Some(jpg_bytes) = ffmpeg::extract_video_frame_jpg(path, max) {
                        if cache::atomic_write(&jpg_target, &jpg_bytes).is_ok() {
                            return Ok(MediaUrlResult {
                                url: jpg_target.to_string_lossy().to_string(),
                                cached: false,
                                fallback: false,
                                original: false,
                                width: None,
                                height: None,
                            });
                        }
                    }
                    Ok(MediaUrlResult {
                        url: String::new(),
                        cached: false,
                        fallback: true,
                        original: false,
                        width: None,
                        height: None,
                    })
                }
            }
        } else {
            let _permit = acquire_bg_decode_permit();
            let is_heic = library::is_heic(path);
            let is_raw = library::is_raw_image(path);
            let prefer_wic_fast = is_heic
                || matches!(ext.as_str(), "avif" | "jxl" | "tif" | "tiff" | "jpg" | "jpeg" | "jfif");

            let decoded = if is_raw {
                raw_preview::decode_raw_preview(path)
                    .or_else(|_| wic::decode_with_wic_scaled(path, Some(max)))
            } else if prefer_wic_fast {
                wic::decode_with_wic_scaled(path, Some(max)).or_else(|wic_err| {
                    let over_pixel_limit = image::image_dimensions(path)
                        .ok()
                        .map(|(w, h)| (w as u64).saturating_mul(h as u64) > MAX_RUST_DECODE_PIXELS)
                        .unwrap_or(false);
                    if over_pixel_limit {
                        Err(wic_err)
                    } else {
                        image::open(path).map_err(|e| e.to_string())
                    }
                })
            } else {
                let over_pixel_limit = image::image_dimensions(path)
                    .ok()
                    .map(|(w, h)| (w as u64).saturating_mul(h as u64) > MAX_RUST_DECODE_PIXELS)
                    .unwrap_or(false);
                if over_pixel_limit {
                    wic::decode_with_wic_scaled(path, Some(max))
                } else {
                    image::open(path)
                        .map_err(|e| e.to_string())
                        .or_else(|_| wic::decode_with_wic_scaled(path, Some(max)))
                }
            };
            match decoded {
                Ok(raw_img) => {
                    let (orig_w, orig_h) = raw_img.dimensions();
                    // Resize BEFORE EXIF rotation: rotating a 360px thumbnail is ~60x faster than rotating 24MP!
                    let scaled = if orig_w > max || orig_h > max {
                        raw_img.thumbnail(max, max)
                    } else {
                        raw_img
                    };
                    // Windows WIC HEIF decoder already applies container rotation; avoid double-rotating HEIC.
                    let resized = if is_heic {
                        scaled
                    } else {
                        let orientation = read_exif_orientation(path);
                        apply_exif_orientation(scaled, orientation)
                    };
                    let (fin_w, fin_h) = resized.dimensions();

                    // Single RGBA conversion when alpha may be present (avoids double to_rgba8 copy)
                    let mut wrote_png = None;
                    if check_alpha && resized.color().has_alpha() {
                        if let Some(ref pt) = png_target {
                            let rgba = resized.to_rgba8();
                            if rgba.pixels().any(|p| p.0[3] < 255) {
                                let (rw, rh) = rgba.dimensions();
                                let mut buf = Vec::new();
                                let encoder = PngEncoder::new_with_quality(
                                    &mut buf,
                                    CompressionType::Fast,
                                    FilterType::Adaptive,
                                );
                                if encoder
                                    .write_image(&rgba, rw, rh, image::ExtendedColorType::Rgba8)
                                    .is_ok()
                                    && cache::atomic_write(pt, &buf).is_ok()
                                {
                                    wrote_png = Some(MediaUrlResult {
                                        url: pt.to_string_lossy().to_string(),
                                        cached: false,
                                        fallback: false,
                                        original: false,
                                        width: Some(fin_w),
                                        height: Some(fin_h),
                                    });
                                }
                            }
                        }
                    }

                    if let Some(png_res) = wrote_png {
                        Ok(png_res)
                    } else {
                        let rgb = resized.to_rgb8();
                        let mut buf = Vec::new();
                        let mut encoder = JpegEncoder::new_with_quality(&mut buf, quality);
                        if encoder.encode_image(&rgb).is_ok() && cache::atomic_write(&jpg_target, &buf).is_ok() {
                            Ok(MediaUrlResult {
                                url: jpg_target.to_string_lossy().to_string(),
                                cached: false,
                                fallback: false,
                                original: false,
                                width: Some(fin_w),
                                height: Some(fin_h),
                            })
                        } else {
                            Ok(MediaUrlResult {
                                url: file_path.to_string(),
                                cached: false,
                                fallback: true,
                                original: true,
                                width: Some(fin_w),
                                height: Some(fin_h),
                            })
                        }
                    }
                }
                Err(err) => {
                    crate::mpv_engine::runtime_log(&format!(
                        "media WARN: image decode fallback ({file_path}): {err}"
                    ));
                    Ok(MediaUrlResult {
                        url: file_path.to_string(),
                        cached: false,
                        fallback: true,
                        original: true,
                        width: None,
                        height: None,
                    })
                }
            }
        }
    };
    release_target_lock(&jpg_target, gate);
    result
}

pub fn get_full_image(cache_root: &Path, file_path: &str) -> Result<MediaUrlResult, String> {
    let path = Path::new(file_path);
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("文件不存在".to_string());
    }
    if !library::needs_webview_transcode(path) {
        return Ok(MediaUrlResult {
            url: file_path.to_string(),
            cached: false,
            fallback: false,
            original: true,
            width: None,
            height: None,
        });
    }

    let mtime_ms = library::mtime_ms_from_meta(&meta);
    let target = cache::cache_key_path(cache_root, file_path, mtime_ms, meta.len(), "full", 0, "jpg");
    if cache::file_usable(&target) {
        return Ok(MediaUrlResult {
            url: target.to_string_lossy().to_string(),
            cached: true,
            fallback: false,
            original: false,
            width: None,
            height: None,
        });
    }

    let gate = acquire_target_lock(&target);
    let result = {
        let _lock = gate.lock().unwrap_or_else(|e| e.into_inner());
        if cache::file_usable(&target) {
            Ok(MediaUrlResult {
                url: target.to_string_lossy().to_string(),
                cached: true,
                fallback: false,
                original: false,
                width: None,
                height: None,
            })
        } else {
            let _permit = acquire_bg_decode_permit();
            // Camera RAW: extract embedded high-res JPEG preview directly (2-8ms, zero re-encode!)
            if library::is_raw_image(path) {
                if let Ok(raw_jpeg) = raw_preview::extract_embedded_jpeg_bytes(path) {
                    let dims = image::ImageReader::with_format(
                        std::io::Cursor::new(&raw_jpeg),
                        image::ImageFormat::Jpeg,
                    )
                    .into_dimensions()
                    .ok();
                    cache::atomic_write(&target, &raw_jpeg)?;
                    return Ok(MediaUrlResult {
                        url: target.to_string_lossy().to_string(),
                        cached: false,
                        fallback: false,
                        original: false,
                        width: dims.map(|d| d.0),
                        height: dims.map(|d| d.1),
                    });
                }
            }
            // Windows WIC HEIF/TIFF/JXL/RAW decoder
            let mut img = wic::decode_with_wic(path)?;
            if !library::is_heic(path) {
                let orientation = read_exif_orientation(path);
                img = apply_exif_orientation(img, orientation);
            }
            let (w, h) = img.dimensions();
            let rgb = img.to_rgb8();
            let mut buf = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(&mut buf, 94);
            encoder.encode_image(&rgb).map_err(|e| e.to_string())?;
            cache::atomic_write(&target, &buf)?;
            Ok(MediaUrlResult {
                url: target.to_string_lossy().to_string(),
                cached: false,
                fallback: false,
                original: false,
                width: Some(w),
                height: Some(h),
            })
        }
    };
    release_target_lock(&target, gate);
    result
}

fn apply_exif_orientation(img: image::DynamicImage, orientation: u32) -> image::DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn read_exif_orientation(path: &Path) -> u32 {
    let Ok(file) = File::open(path) else {
        return 1;
    };
    let mut reader = BufReader::new(file);
    let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) else {
        return 1;
    };
    exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .filter(|&v| (1..=8).contains(&v))
        .unwrap_or(1)
}

pub fn get_dimensions(file_path: &str) -> Result<DimensionsResult, String> {
    let path = Path::new(file_path);
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let mtime_ms = library::mtime_ms_from_meta(&meta);
    let cache_key = (file_path.to_string(), mtime_ms as u64, meta.len());
    if let Ok(guard) = dim_cache().lock() {
        if let Some(hit) = guard.get(&cache_key) {
            return Ok(hit.clone());
        }
    }
    if library::is_supported_video(path) {
        return Ok(DimensionsResult {
            width: 0,
            height: 0,
            display_width: 0,
            display_height: 0,
            orientation: 1,
            size: meta.len(),
            mtime_ms,
        });
    }
    let (width, height) = if library::is_raw_image(path) {
        raw_preview::raw_preview_dimensions(path)
            .or_else(|| wic::dimensions_with_wic(path))
            .unwrap_or((0, 0))
    } else {
        image::image_dimensions(path)
            .ok()
            .or_else(|| wic::dimensions_with_wic(path))
            .unwrap_or((0, 0))
    };
    let orientation = if library::is_heic(path) {
        1
    } else {
        read_exif_orientation(path)
    };
    let swap = (5..=8).contains(&orientation);
    let res = DimensionsResult {
        width,
        height,
        display_width: if swap { height } else { width },
        display_height: if swap { width } else { height },
        orientation,
        size: meta.len(),
        mtime_ms,
    };
    if let Ok(mut guard) = dim_cache().lock() {
        if guard.len() >= META_CACHE_CAP {
            guard.clear();
        }
        guard.insert(cache_key, res.clone());
    }
    Ok(res)
}

pub fn get_metadata(file_path: &str) -> Result<MetadataResult, String> {
    let path = Path::new(file_path);
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let mtime_ms = library::mtime_ms_from_meta(&meta);
    let cache_key = (file_path.to_string(), mtime_ms as u64, meta.len());
    if let Ok(guard) = meta_cache().lock() {
        if let Some(hit) = guard.get(&cache_key) {
            return Ok(hit.clone());
        }
    }
    let ext = library::ext_of(path).to_ascii_uppercase();
    if library::is_supported_video(path) {
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();
        return Ok(MetadataResult {
            path: file_path.to_string(),
            name,
            ext: ext.clone(),
            file_type: ext,
            kind: "video".to_string(),
            width: 0,
            height: 0,
            display_width: 0,
            display_height: 0,
            orientation: 1,
            size: meta.len(),
            mtime_ms,
            make: None,
            model: None,
            lens: None,
            software: None,
            iso: None,
            f_number: None,
            exposure_time: None,
            focal_length: None,
            focal_length35: None,
            date_taken: None,
            hdr: None,
            heic: false,
        });
    }
    let heic = library::is_heic(path);
    let is_raw = library::is_raw_image(path);
    let (width, height) = if is_raw {
        raw_preview::raw_preview_dimensions(path)
            .or_else(|| wic::dimensions_with_wic(path))
            .unwrap_or((0, 0))
    } else {
        image::image_dimensions(path)
            .ok()
            .or_else(|| wic::dimensions_with_wic(path))
            .unwrap_or((0, 0))
    };

    let mut orientation = 1u32;
    let mut make = None;
    let mut model = None;
    let mut lens = None;
    let mut software = None;
    let mut iso = None;
    let mut f_number = None;
    let mut exposure_time = None;
    let mut focal_length = None;
    let mut focal_length35 = None;
    let mut date_taken = None;

    if let Ok(file) = File::open(path) {
        let mut reader = BufReader::new(file);
        if let Ok(exif_data) = exif::Reader::new().read_from_container(&mut reader) {
            if !heic {
                if let Some(o) = exif_data
                    .get_field(exif::Tag::Orientation, exif::In::PRIMARY)
                    .and_then(|f| f.value.get_uint(0))
                {
                    if (1..=8).contains(&o) {
                        orientation = o;
                    }
                }
            }
            let str_field = |tag: exif::Tag| -> Option<String> {
                exif_data
                    .get_field(tag, exif::In::PRIMARY)
                    .map(|f| f.display_value().to_string().trim_matches('"').trim().to_string())
                    .filter(|s| !s.is_empty())
            };
            let rat_field = |tag: exif::Tag| -> Option<f64> {
                exif_data
                    .get_field(tag, exif::In::PRIMARY)
                    .and_then(|f| match &f.value {
                        exif::Value::Rational(v) if !v.is_empty() && v[0].denom != 0 => {
                            Some(v[0].num as f64 / v[0].denom as f64)
                        }
                        _ => None,
                    })
            };
            make = str_field(exif::Tag::Make);
            model = str_field(exif::Tag::Model);
            lens = str_field(exif::Tag::LensModel);
            software = str_field(exif::Tag::Software);
            iso = exif_data
                .get_field(exif::Tag::PhotographicSensitivity, exif::In::PRIMARY)
                .and_then(|f| f.value.get_uint(0));
            f_number = rat_field(exif::Tag::FNumber);
            exposure_time = rat_field(exif::Tag::ExposureTime);
            focal_length = rat_field(exif::Tag::FocalLength);
            focal_length35 = exif_data
                .get_field(exif::Tag::FocalLengthIn35mmFilm, exif::In::PRIMARY)
                .and_then(|f| f.value.get_uint(0))
                .map(|v| v as f64);
            date_taken = str_field(exif::Tag::DateTimeOriginal)
                .or_else(|| str_field(exif::Tag::DateTime));
        }
    }

    let swap = (5..=8).contains(&orientation);
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_string();

    let res = MetadataResult {
        path: file_path.to_string(),
        name,
        ext: ext.clone(),
        file_type: ext,
        kind: if heic {
            "heic".to_string()
        } else if is_raw {
            "raw".to_string()
        } else {
            "image".to_string()
        },
        width,
        height,
        display_width: if swap { height } else { width },
        display_height: if swap { width } else { height },
        orientation,
        size: meta.len(),
        mtime_ms,
        make,
        model,
        lens,
        software,
        iso,
        f_number,
        exposure_time,
        focal_length,
        focal_length35,
        date_taken,
        hdr: Some(HdrInfo {
            hdr_source: false,
            gain_map: false,
            wide_gamut: false,
            color_space: "sRGB".to_string(),
            display_mode: "SDR".to_string(),
        }),
        heic,
    };
    if let Ok(mut guard) = meta_cache().lock() {
        if guard.len() >= META_CACHE_CAP {
            guard.clear();
        }
        guard.insert(cache_key, res.clone());
    }
    Ok(res)
}

/// Fast O(1) Live Photo companion video lookup (3 direct stat calls instead of scanning entire directory).
pub fn find_live_video(file_path: &str) -> Option<LiveVideoResult> {
    let path = Path::new(file_path);
    let dir = path.parent()?;
    let stem = path.file_stem()?.to_string_lossy();
    if stem.is_empty() {
        return None;
    }

    for ext in library::LIVE_VIDEO_EXTENSIONS {
        let candidate = dir.join(format!("{}.{}", stem, ext));
        if let Ok(meta) = fs::metadata(&candidate) {
            if meta.is_file() && meta.len() > 0 {
                let path_str = candidate.to_string_lossy().to_string();
                let name = candidate
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_string();
                return Some(LiveVideoResult {
                    path: path_str.clone(),
                    url: path_str,
                    name,
                    ext: (*ext).to_string(),
                    size: meta.len(),
                    mtime_ms: library::mtime_ms_from_meta(&meta),
                });
            }
        }
    }
    None
}

pub fn copy_image_to_clipboard(file_path: &str) -> Result<(), String> {
    let p = Path::new(file_path);
    let is_heic = library::is_heic(p);
    let raw_img = if is_heic || library::ext_of(p) == "avif" {
        wic::decode_with_wic(p)
    } else {
        image::open(p)
            .map_err(|e| e.to_string())
            .or_else(|_| wic::decode_with_wic(p))
    }
    .map_err(|e| format!("无法解码图片到剪贴板：{}", e))?;
    let img = if is_heic {
        raw_img
    } else {
        apply_exif_orientation(raw_img, read_exif_orientation(p))
    };
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard
        .set_image(arboard::ImageData {
            width: w as usize,
            height: h as usize,
            bytes: Cow::Owned(rgba.into_raw()),
        })
        .map_err(|e| e.to_string())
}

pub fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard.set_text(text.to_string()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn transparent_png_thumbnail_preserves_alpha() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_dir = std::env::temp_dir().join(format!("liubai_alpha_test_{}", stamp));
        let cache_dir = temp_dir.join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let src_path = temp_dir.join("sample.png");
        let mut img = RgbaImage::from_pixel(64, 64, Rgba([0, 0, 0, 0]));
        img.put_pixel(32, 32, Rgba([220, 40, 40, 255]));
        img.save(&src_path).unwrap();

        let res = get_thumbnail(&cache_dir, src_path.to_str().unwrap(), 32).unwrap();
        assert!(res.url.ends_with(".png"), "expected png cache for transparent image, got {}", res.url);
        let decoded = image::open(&res.url).unwrap().to_rgba8();
        assert_eq!(decoded.get_pixel(0, 0).0[3], 0, "corner pixel should remain transparent");

        let res_cached = get_thumbnail(&cache_dir, src_path.to_str().unwrap(), 32).unwrap();
        assert!(res_cached.cached);
        assert_eq!(res_cached.url, res.url);

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
