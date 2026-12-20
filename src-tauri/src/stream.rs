use crate::library;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use tauri::http::{header, Method, Request, Response, StatusCode};

/// Maximum bytes served in a single open-ended Range request (4 MiB) so large 4K videos
/// open instantaneously and scrub freely without buffering the entire file in memory.
const MAX_RANGE_CHUNK: u64 = 4 * 1024 * 1024;

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn resolve_request_path(raw_uri_path: &str) -> PathBuf {
    let decoded = percent_decode(raw_uri_path);
    #[cfg(target_os = "windows")]
    {
        // Preserve Windows UNC paths (//server/share -> \\server\share)
        if let Some(unc) = decoded.strip_prefix("//") {
            return PathBuf::from(format!(r"\\{}", unc.replace('/', "\\")));
        }
        if let Some(unc) = decoded.strip_prefix(r"/\\") {
            return PathBuf::from(format!(r"\\{}", unc));
        }
        // Tauri convertFileSrc("C:\\a\\b.mp4", "stream") -> http://stream.localhost/C%3A%5Ca%5Cb.mp4
        let trimmed = decoded.strip_prefix('/').unwrap_or(&decoded);
        PathBuf::from(trimmed)
    }
    #[cfg(not(target_os = "windows"))]
    {
        PathBuf::from(decoded)
    }
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" | "divx" => "video/x-msvideo",
        "flv" | "f4v" => "video/x-flv",
        "ts" | "m2ts" | "mts" | "trp" | "tp" => "video/mp2t",
        "wmv" | "asf" => "video/x-ms-wmv",
        "mpg" | "mpeg" | "vob" | "m2v" | "dat" => "video/mpeg",
        "3gp" => "video/3gpp",
        "3g2" => "video/3gpp2",
        "ogv" => "video/ogg",
        "mxf" => "application/mxf",
        "wtv" => "video/x-ms-wtv",
        "ivf" => "video/x-ivf",
        "rmvb" | "rm" => "application/vnd.rn-realmedia-vbr",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" | "apng" => "image/png",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "jxl" => "image/jxl",
        "heic" | "heif" | "hif" => "image/heic",
        "tif" | "tiff" => "image/tiff",
        "ico" => "image/x-icon",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn parse_byte_range(header_val: &str, file_len: u64) -> Option<(u64, u64)> {
    let spec = header_val.trim().strip_prefix("bytes=")?;
    // Use the first range when multiple ranges are specified
    let first = spec.split(',').next()?.trim();
    let (start_str, end_str) = first.split_once('-')?;

    if file_len == 0 {
        return None;
    }

    if start_str.is_empty() {
        // Suffix range: bytes=-500
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = file_len.saturating_sub(suffix);
        let end = file_len - 1;
        return Some((start, end));
    }

    let start: u64 = start_str.trim().parse().ok()?;
    if start >= file_len {
        return None;
    }

    let end = if end_str.trim().is_empty() {
        (start.saturating_add(MAX_RANGE_CHUNK - 1)).min(file_len - 1)
    } else {
        let parsed: u64 = end_str.trim().parse().ok()?;
        if parsed < start {
            return None;
        }
        parsed.min(file_len - 1).min(start.saturating_add(MAX_RANGE_CHUNK - 1))
    };

    Some((start, end))
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_request(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let method = request.method().clone();
    if method != Method::GET && method != Method::HEAD {
        return error_response(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed");
    }

    let path = resolve_request_path(request.uri().path());
    if !library::is_supported_media(&path) {
        return error_response(StatusCode::FORBIDDEN, "Unsupported media type");
    }

    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "File not found"),
    };
    let meta = match file.metadata() {
        Ok(m) if m.is_file() => m,
        _ => return error_response(StatusCode::NOT_FOUND, "Not a file"),
    };

    let file_len = meta.len();
    let ext = library::ext_of(&path);
    let mime = mime_for_ext(&ext);

    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if let Some(range_str) = range_header {
        let Some((start, end)) = parse_byte_range(&range_str, file_len) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{}", file_len))
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        };

        let chunk_len = end - start + 1;
        let body = if method == Method::HEAD {
            Vec::new()
        } else {
            if file.seek(SeekFrom::Start(start)).is_err() {
                crate::mpv_engine::runtime_log(&format!("stream WARN: seek failed for {}", path.display()));
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Seek failed");
            }
            let mut buf = vec![0u8; chunk_len as usize];
            if file.read_exact(&mut buf).is_err() {
                crate::mpv_engine::runtime_log(&format!("stream WARN: read_exact failed for {}", path.display()));
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed");
            }
            buf
        };

        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", start, end, file_len))
            .header(header::CONTENT_LENGTH, chunk_len.to_string())
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    // Never buffer entire multi-GB videos in memory on non-Range GET requests:
    // return a capped 206 Partial Content slice if the file exceeds MAX_RANGE_CHUNK.
    if file_len > MAX_RANGE_CHUNK {
        let end = MAX_RANGE_CHUNK - 1;
        let chunk_len = MAX_RANGE_CHUNK;
        let body = if method == Method::HEAD {
            Vec::new()
        } else {
            let mut buf = vec![0u8; chunk_len as usize];
            if file.read_exact(&mut buf).is_err() {
                crate::mpv_engine::runtime_log(&format!("stream WARN: capped read failed for {}", path.display()));
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed");
            }
            buf
        };
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes 0-{}/{}", end, file_len))
            .header(header::CONTENT_LENGTH, chunk_len.to_string())
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    // Full 200 OK for small files (<= MAX_RANGE_CHUNK)
    let body = if method == Method::HEAD {
        Vec::new()
    } else {
        let mut buf = Vec::with_capacity(file_len as usize);
        if file.read_to_end(&mut buf).is_err() {
            crate::mpv_engine::runtime_log(&format!("stream WARN: read_to_end failed for {}", path.display()));
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed");
        }
        buf
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, file_len.to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_byte_range_caps_open_ended_and_handles_suffix() {
        let len = 20 * 1024 * 1024;
        assert_eq!(parse_byte_range("bytes=0-", len), Some((0, MAX_RANGE_CHUNK - 1)));
        assert_eq!(parse_byte_range("bytes=100-199", len), Some((100, 199)));
        assert_eq!(parse_byte_range("bytes=-500", len), Some((len - 500, len - 1)));
        assert_eq!(parse_byte_range("bytes=999999999-", len), None);
        assert_eq!(parse_byte_range("bytes=200-100", len), None);
    }
}
