//! Fast zero-dependency embedded JPEG preview extractor for camera RAW files
//! (DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2, PEF, SRW, NRW, RWL, 3FR).
//!
//! Modern cameras embed a full-resolution or large JPEG preview inside RAW containers.
//! Extracting the largest valid embedded JPEG takes 2-8ms instead of 500ms+ demosaicing.

use image::DynamicImage;
use std::fs::File;
use std::io::Read;
use std::path::Path;

const MAX_SCAN_BYTES: usize = 32 * 1024 * 1024;
const MIN_PREVIEW_BYTES: usize = 16 * 1024;

/// Locate the largest valid embedded JPEG slice (`FF D8 FF` ... `FF D9`) within a RAW buffer.
pub fn find_largest_embedded_jpeg(data: &[u8]) -> Option<&[u8]> {
    let len = data.len();
    if len < MIN_PREVIEW_BYTES {
        return None;
    }

    let mut best: Option<&[u8]> = None;
    let mut best_len = 0usize;
    let mut i = 0usize;

    while i + 4 < len {
        // JPEG SOI marker followed by a valid marker prefix 0xFF (typically E0/E1/DB/C0/C4)
        if data[i] == 0xFF && data[i + 1] == 0xD8 && data[i + 2] == 0xFF {
            let next = data[i + 3];
            let valid_after_soi = matches!(
                next,
                0xC0 | 0xC2 | 0xC4 | 0xDB | 0xDD | 0xE0..=0xEF | 0xFE
            );
            if valid_after_soi {
                if let Some(end) = scan_jpeg_end(data, i) {
                    let slice_len = end - i;
                    if slice_len >= MIN_PREVIEW_BYTES && slice_len > best_len {
                        best_len = slice_len;
                        best = Some(&data[i..end]);
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }

    best
}

/// Walk JPEG segments from SOI to EOI without decoding entropy data.
fn scan_jpeg_end(data: &[u8], start: usize) -> Option<usize> {
    let len = data.len();
    let mut pos = start + 2;

    while pos + 2 <= len {
        if data[pos] != 0xFF {
            return None;
        }
        while pos < len && data[pos] == 0xFF {
            pos += 1;
        }
        if pos >= len {
            return None;
        }
        let marker = data[pos];
        pos += 1;

        match marker {
            // Standalone markers
            0x01 | 0xD0..=0xD7 => continue,
            // EOI
            0xD9 => return Some(pos),
            // SOS: skip header, then scan entropy-coded data until non-stuffed marker
            0xDA => {
                if pos + 2 > len {
                    return None;
                }
                let seg_len = u16::from_be_bytes([data[pos], data[pos + 1]]) as usize;
                if seg_len < 2 || pos + seg_len > len {
                    return None;
                }
                pos += seg_len;
                while pos + 1 < len {
                    if data[pos] == 0xFF {
                        let m = data[pos + 1];
                        if m == 0x00 || (0xD0..=0xD7).contains(&m) || m == 0xFF {
                            pos += if m == 0xFF { 1 } else { 2 };
                            continue;
                        }
                        if m == 0xD9 {
                            return Some(pos + 2);
                        }
                        // Another marker reached; let outer loop handle it
                        break;
                    }
                    pos += 1;
                }
            }
            // Variable-length segment
            _ => {
                if pos + 2 > len {
                    return None;
                }
                let seg_len = u16::from_be_bytes([data[pos], data[pos + 1]]) as usize;
                if seg_len < 2 || pos + seg_len > len {
                    return None;
                }
                pos += seg_len;
            }
        }
    }

    None
}

/// Extract raw bytes of the largest embedded JPEG preview from a RAW file.
pub fn extract_embedded_jpeg_bytes(path: &Path) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| format!("无法打开 RAW 文件: {e}"))?;
    let meta_len = file.metadata().map(|m| m.len() as usize).unwrap_or(0);
    let read_cap = meta_len.min(MAX_SCAN_BYTES);
    let mut buf = Vec::with_capacity(read_cap);
    file.take(MAX_SCAN_BYTES as u64)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取 RAW 文件失败: {e}"))?;

    let jpeg = find_largest_embedded_jpeg(&buf)
        .ok_or_else(|| "RAW 文件内未找到有效内嵌预览图".to_string())?;
    Ok(jpeg.to_vec())
}

/// Decode the embedded JPEG preview from a RAW file into a `DynamicImage`.
pub fn decode_raw_preview(path: &Path) -> Result<DynamicImage, String> {
    let bytes = extract_embedded_jpeg_bytes(path)?;
    image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg)
        .map_err(|e| format!("解码 RAW 内嵌预览失败: {e}"))
}

/// Fast header-only dimensions from the embedded JPEG preview.
pub fn raw_preview_dimensions(path: &Path) -> Option<(u32, u32)> {
    let bytes = extract_embedded_jpeg_bytes(path).ok()?;
    let cursor = std::io::Cursor::new(&bytes);
    image::ImageReader::with_format(cursor, image::ImageFormat::Jpeg)
        .into_dimensions()
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_largest_valid_embedded_jpeg_segment() {
        let mut fake_raw = vec![0u8; 64];
        // Small thumbnail JPEG (< MIN_PREVIEW_BYTES, ignored)
        fake_raw.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xD9]);
        fake_raw.extend_from_slice(&[0u8; 128]);

        // Valid larger preview JPEG (> MIN_PREVIEW_BYTES)
        let start = fake_raw.len();
        fake_raw.extend_from_slice(&[0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x06, 1, 2, 3, 4]);
        fake_raw.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x04, 0x00, 0x00]);
        fake_raw.extend(std::iter::repeat(0x42u8).take(MIN_PREVIEW_BYTES + 256));
        // Escaped 0xFF 0x00 inside entropy stream must not terminate early
        fake_raw.extend_from_slice(&[0xFF, 0x00, 0x55, 0xFF, 0xD9]);
        let end = fake_raw.len();
        fake_raw.extend_from_slice(&[0u8; 64]);

        let found = find_largest_embedded_jpeg(&fake_raw).expect("should find embedded jpeg");
        assert_eq!(found.len(), end - start);
        assert_eq!(&found[..2], &[0xFF, 0xD8]);
        assert_eq!(&found[found.len() - 2..], &[0xFF, 0xD9]);
    }
}
