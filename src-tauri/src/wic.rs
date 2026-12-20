use image::{DynamicImage, RgbaImage};
use std::path::Path;

const MAX_DECODE_PIXELS: u64 = 120_000_000;

#[cfg(target_os = "windows")]
struct ComGuard(bool);

#[cfg(target_os = "windows")]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn init_com() -> ComGuard {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    // S_OK (0) or S_FALSE (1) means COM was initialized on this thread and must be balanced
    ComGuard(hr.is_ok())
}

/// Fast header-only dimension probe via Windows 11 native WIC (does not decode pixel buffer).
#[cfg(target_os = "windows")]
pub fn dimensions_with_wic(path: &Path) -> Option<(u32, u32)> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, IWICImagingFactory, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let _com = init_com();
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
        let decoder = factory
            .CreateDecoderFromFilename(
                PCWSTR::from_raw(wide.as_ptr()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,
            )
            .ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let mut width = 0u32;
        let mut height = 0u32;
        frame.GetSize(&mut width, &mut height).ok()?;
        if width > 0 && height > 0 {
            Some((width, height))
        } else {
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn dimensions_with_wic(_path: &Path) -> Option<(u32, u32)> {
    None
}

/// Decode HEIC/HEIF/AVIF (and any OS-codec-supported format) via Windows 11 native WIC.
pub fn decode_with_wic(path: &Path) -> Result<DynamicImage, String> {
    decode_with_wic_scaled(path, None)
}

#[cfg(target_os = "windows")]
fn fit_dimensions(w: u32, h: u32, max: u32) -> (u32, u32) {
    if w <= max && h <= max {
        return (w, h);
    }
    if w >= h {
        let nw = max.max(1);
        let nh = ((h as u64 * max as u64) / w.max(1) as u64).max(1) as u32;
        (nw, nh)
    } else {
        let nh = max.max(1);
        let nw = ((w as u64 * max as u64) / h.max(1) as u64).max(1) as u32;
        (nw, nh)
    }
}

/// Decode via Windows 11 native WIC with optional target bounding box (`max_dim`).
/// Uses sequential memory-stream reading for files <= 16 MB (reduces SMB/NAS random IO),
/// fast embedded-thumbnail extraction for small thumbnails (<= 360px),
/// and native `IWICBitmapScaler` downsampling before `CopyPixels`.
#[cfg(target_os = "windows")]
pub fn decode_with_wic_scaled(path: &Path, max_dim: Option<u32>) -> Result<DynamicImage, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICBitmapDecoder, IWICBitmapSource,
        IWICImagingFactory, WICBitmapDitherTypeNone, WICBitmapInterpolationModeFant,
        WICBitmapPaletteTypeMedianCut, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

    const STREAM_READ_LIMIT: u64 = 16 * 1024 * 1024;

    // For files <= 16 MB (typical iPhone HEIC is 1-4 MB), read sequentially into memory first
    // so SMB/network drives don't suffer from dozens of small random seeks during container parsing.
    let mem_bytes: Option<Vec<u8>> = std::fs::metadata(path)
        .ok()
        .filter(|m| m.is_file() && m.len() > 0 && m.len() <= STREAM_READ_LIMIT)
        .and_then(|_| std::fs::read(path).ok());

    unsafe {
        let _com = init_com();

        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("WIC 初始化失败: {}", e))?;

        let _stream_guard;
        let decoder: IWICBitmapDecoder = if let Some(ref bytes) = mem_bytes {
            let wic_stream = factory
                .CreateStream()
                .map_err(|e| format!("创建 WIC 内存流失败: {}", e))?;
            wic_stream
                .InitializeFromMemory(bytes)
                .map_err(|e| format!("初始化 WIC 内存流失败: {}", e))?;
            let dec = factory
                .CreateDecoderFromStream(
                    &wic_stream,
                    std::ptr::null(),
                    WICDecodeMetadataCacheOnDemand,
                )
                .map_err(|e| {
                    format!(
                        "系统无法解码该图片（如为 HEIC/HEIF，请确认已安装微软商店「HEIF 图像扩展」）：{}",
                        e
                    )
                })?;
            _stream_guard = Some(wic_stream);
            dec
        } else {
            _stream_guard = None;
            let wide: Vec<u16> = path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            factory
                .CreateDecoderFromFilename(
                    PCWSTR::from_raw(wide.as_ptr()),
                    None,
                    GENERIC_READ,
                    WICDecodeMetadataCacheOnDemand,
                )
                .map_err(|e| {
                    format!(
                        "系统无法解码该图片（如为 HEIC/HEIF，请确认已安装微软商店「HEIF 图像扩展」）：{}",
                        e
                    )
                })?
        };

        let frame = decoder
            .GetFrame(0)
            .map_err(|e| format!("读取图像帧失败: {}", e))?;

        let mut width = 0u32;
        let mut height = 0u32;
        frame
            .GetSize(&mut width, &mut height)
            .map_err(|e| format!("读取图像尺寸失败: {}", e))?;

        if width == 0 || height == 0 {
            return Err("图像尺寸无效".to_string());
        }
        let pixels = (width as u64).saturating_mul(height as u64);
        let pixel_limit = if max_dim.is_some() {
            MAX_DECODE_PIXELS * 2
        } else {
            MAX_DECODE_PIXELS
        };
        if pixels > pixel_limit {
            return Err(format!(
                "图片分辨率过大（{}×{}），已跳过解码以防止内存溢出",
                width, height
            ));
        }

        let mut source: IWICBitmapSource = frame
            .cast()
            .map_err(|e| format!("转换 WIC 位图源失败: {}", e))?;
        let mut out_w = width;
        let mut out_h = height;

        if let Some(max) = max_dim {
            let mut used_embedded = false;
            if max <= 360 {
                if let Ok(thumb) = frame.GetThumbnail() {
                    let mut tw = 0u32;
                    let mut th = 0u32;
                    if thumb.GetSize(&mut tw, &mut th).is_ok()
                        && tw > 0
                        && th > 0
                        && (tw >= max / 2 || th >= max / 2)
                    {
                        let frame_ratio = width as f64 / height as f64;
                        let thumb_ratio = tw as f64 / th as f64;
                        if (frame_ratio - thumb_ratio).abs() < 0.08 {
                            source = thumb;
                            out_w = tw;
                            out_h = th;
                            used_embedded = true;
                        }
                    }
                }
            }
            if !used_embedded && (out_w > max || out_h > max) {
                let (tw, th) = fit_dimensions(out_w, out_h, max);
                if let Ok(scaler) = factory.CreateBitmapScaler() {
                    if scaler
                        .Initialize(&source, tw, th, WICBitmapInterpolationModeFant)
                        .is_ok()
                    {
                        if let Ok(scaled_src) = scaler.cast::<IWICBitmapSource>() {
                            source = scaled_src;
                            out_w = tw;
                            out_h = th;
                        }
                    }
                }
            }
        }

        let converter = factory
            .CreateFormatConverter()
            .map_err(|e| format!("创建像素格式转换器失败: {}", e))?;

        converter
            .Initialize(
                &source,
                &GUID_WICPixelFormat32bppRGBA,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeMedianCut,
            )
            .map_err(|e| format!("初始化像素转换失败: {}", e))?;

        let stride = out_w
            .checked_mul(4)
            .ok_or_else(|| "图像尺寸溢出".to_string())?;
        let buf_len = (stride as usize)
            .checked_mul(out_h as usize)
            .ok_or_else(|| "图像缓冲区溢出".to_string())?;
        let mut rgba = vec![0u8; buf_len];

        converter
            .CopyPixels(std::ptr::null(), stride, &mut rgba)
            .map_err(|e| format!("复制像素数据失败: {}", e))?;

        let img = RgbaImage::from_raw(out_w, out_h, rgba)
            .ok_or_else(|| "构建 RGBA 图像失败".to_string())?;
        Ok(DynamicImage::ImageRgba8(img))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn decode_with_wic_scaled(_path: &Path, _max_dim: Option<u32>) -> Result<DynamicImage, String> {
    Err("WIC 仅支持 Windows".to_string())
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    use image::GenericImageView;
    use std::path::PathBuf;

    #[test]
    fn wic_scaled_heic_decode_works() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("demo")
            .join("01-city-waterfront.heic");
        assert!(demo.exists(), "demo HEIC fixture missing: {:?}", demo);

        let full = decode_with_wic(&demo).expect("full WIC HEIC decode failed");
        assert_eq!(full.dimensions(), (1280, 854));

        let thumb = decode_with_wic_scaled(&demo, Some(360)).expect("thumb WIC HEIC decode failed");
        let (tw, th) = thumb.dimensions();
        assert!(tw <= 360 && th <= 360 && tw > 0 && th > 0, "unexpected thumb dims: {}x{}", tw, th);

        let preview = decode_with_wic_scaled(&demo, Some(800)).expect("preview WIC HEIC decode failed");
        let (pw, ph) = preview.dimensions();
        assert_eq!(pw, 800);
        assert!(ph > 500 && ph < 600, "unexpected preview height: {}", ph);
    }
}
