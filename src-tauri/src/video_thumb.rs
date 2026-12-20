use image::{DynamicImage, RgbaImage};
use std::path::Path;

/// Extract a video poster thumbnail via Windows native IShellItemImageFactory on an isolated STA thread
/// so we never collide with MTA COM workers (e.g. WIC) on the shared tokio blocking pool.
#[cfg(target_os = "windows")]
pub fn extract_video_thumbnail(path: &Path, max: u32) -> Result<DynamicImage, String> {
    let owned = path.to_path_buf();
    std::thread::spawn(move || extract_video_thumbnail_sta(&owned, max))
        .join()
        .map_err(|_| "视频封面提取线程异常退出".to_string())?
}

#[cfg(target_os = "windows")]
fn extract_video_thumbnail_sta(path: &Path, max: u32) -> Result<DynamicImage, String> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_THUMBNAILONLY,
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(self.0 .0));
                }
            }
        }
    }

    struct DcGuard(HDC);
    impl Drop for DcGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = DeleteDC(self.0);
                }
            }
        }
    }

    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let target_size = max.clamp(64, 1024) as i32;

    unsafe {
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let _com = ComGuard(hr.is_ok());

        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(PCWSTR::from_raw(wide.as_ptr()), None)
                .map_err(|e| format!("无法打开视频 Shell 项: {}", e))?;

        let size = SIZE {
            cx: target_size,
            cy: target_size,
        };
        // Strictly require a real video frame thumbnail (never cache generic Windows file icons)
        let hbitmap = factory
            .GetImage(size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)
            .map_err(|e| format!("系统未能提取视频封面: {}", e))?;
        let _bmp_guard = BitmapGuard(hbitmap);

        let mut bmp = BITMAP::default();
        let got = GetObjectW(
            HGDIOBJ(hbitmap.0),
            size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut BITMAP as *mut c_void),
        );
        if got == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
            return Err("视频封面位图尺寸无效".to_string());
        }

        let width = bmp.bmWidth as u32;
        let height = bmp.bmHeight as u32;
        if width > 4096 || height > 4096 {
            return Err("视频封面尺寸超出限制".to_string());
        }

        let hdc = CreateCompatibleDC(HDC::default());
        if hdc.is_invalid() {
            return Err("创建 GDI 设备上下文失败".to_string());
        }
        let _dc_guard = DcGuard(hdc);

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32), // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: 0, // BI_RGB
                ..Default::default()
            },
            ..Default::default()
        };

        let buf_len = (width as usize)
            .checked_mul(height as usize)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| "视频封面缓冲区溢出".to_string())?;
        let mut pixels = vec![0u8; buf_len];

        let scanlines = GetDIBits(
            hdc,
            hbitmap,
            0,
            height,
            Some(pixels.as_mut_ptr() as *mut c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        if scanlines == 0 {
            return Err("读取视频封面像素失败".to_string());
        }

        // Convert BGRA -> RGBA and force opaque alpha for JPEG thumbnail output
        for chunk in pixels.chunks_exact_mut(4) {
            chunk.swap(0, 2);
            chunk[3] = 255;
        }

        let img = RgbaImage::from_raw(width, height, pixels)
            .ok_or_else(|| "构建视频封面图像失败".to_string())?;
        Ok(DynamicImage::ImageRgba8(img))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn extract_video_thumbnail(_path: &Path, _max: u32) -> Result<DynamicImage, String> {
    Err("视频封面提取仅支持 Windows 原生 Shell".to_string())
}
