use serde::Serialize;
use sha1::{Digest, Sha1};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const THUMBS_MAX_BYTES: u64 = 128 * 1024 * 1024;
pub const THUMBS_MAX_FILES: u64 = 15_000;
pub const MEDIA_MAX_BYTES: u64 = 192 * 1024 * 1024;
pub const MEDIA_MAX_FILES: u64 = 2_000;
pub const VIDEOS_MAX_BYTES: u64 = 1024 * 1024 * 1024;
pub const VIDEOS_MAX_FILES: u64 = 64;
pub const CACHE_TRIM_RATIO: f64 = 0.85;
pub const CACHE_RECENT_GRACE_SECS: u64 = 60;
const ORPHAN_TEMP_MAX_AGE_SECS: u64 = 300;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketStats {
    pub bytes: u64,
    pub files: u64,
    pub limit_bytes: u64,
    pub limit_files: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheBuckets {
    pub thumbs: BucketStats,
    pub media: BucketStats,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub bytes: u64,
    pub files: u64,
    pub limit_bytes: u64,
    pub limit_files: u64,
    pub buckets: CacheBuckets,
}

pub fn cache_key_path(
    cache_root: &Path,
    file_path: &str,
    mtime_ms: f64,
    size: u64,
    variant: &str,
    max: u32,
    ext: &str,
) -> PathBuf {
    let mut hasher = Sha1::new();
    let input = format!("{}|{}|{}|{}|{}", file_path, mtime_ms as u64, size, variant, max);
    hasher.update(input.as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let short = &digest[..32.min(digest.len())];
    cache_root.join(variant).join(format!("{}.{}", short, ext))
}

pub fn file_usable(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(meta) => meta.is_file() && meta.len() > 0,
        Err(_) => false,
    }
}

pub fn atomic_write(target: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp = target.with_extension(format!("tmp.{}.{}", std::process::id(), seq));
    fs::write(&temp, data).map_err(|e| e.to_string())?;
    if let Err(e) = fs::rename(&temp, target) {
        // On Windows, concurrent readers (WebView2) may hold a share lock on an already-written target.
        // If the destination is already valid and non-empty, treat as cache-hit success.
        let _ = fs::remove_file(&temp);
        if file_usable(target) {
            return Ok(());
        }
        return Err(e.to_string());
    }
    Ok(())
}

struct CacheEntry {
    path: PathBuf,
    size: u64,
    mtime_secs: u64,
}

fn sweep_orphan_temps(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs();
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.contains(".tmp.") && !name.contains(".part.") {
            continue;
        }
        let p = entry.path();
        if let Ok(meta) = entry.metadata().or_else(|_| fs::metadata(&p)) {
            if meta.is_file() {
                let mtime_secs = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if now_secs.saturating_sub(mtime_secs) >= ORPHAN_TEMP_MAX_AGE_SECS {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }
}

fn scan_folder_entries(dir: &Path) -> Vec<CacheEntry> {
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(dir) else {
        return out;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.contains(".tmp.") || name.contains(".part.") {
            continue;
        }
        if let Ok(meta) = entry.metadata().or_else(|_| fs::metadata(&p)) {
            if meta.is_file() {
                let mtime_secs = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push(CacheEntry {
                    path: p,
                    size: meta.len(),
                    mtime_secs,
                });
            }
        }
    }
    out
}

fn trim_bucket(mut entries: Vec<CacheEntry>, max_bytes: u64, max_files: u64) -> (u64, u64) {
    let mut bytes: u64 = entries.iter().map(|e| e.size).sum();
    let mut files: u64 = entries.len() as u64;
    if bytes <= max_bytes && files <= max_files {
        return (bytes, files);
    }

    let target_bytes = (max_bytes as f64 * CACHE_TRIM_RATIO) as u64;
    let target_files = (max_files as f64 * CACHE_TRIM_RATIO) as u64;
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs();

    entries.sort_by_key(|e| e.mtime_secs);
    for entry in entries {
        if bytes <= target_bytes && files <= target_files {
            break;
        }
        if now_secs.saturating_sub(entry.mtime_secs) < CACHE_RECENT_GRACE_SECS {
            continue;
        }
        if fs::remove_file(&entry.path).is_ok() {
            bytes = bytes.saturating_sub(entry.size);
            files = files.saturating_sub(1);
        }
    }
    (bytes, files)
}

pub fn sweep_buckets(cache_root: &Path) {
    for sub in ["thumbs", "previews", "full", "videos"] {
        sweep_orphan_temps(&cache_root.join(sub));
    }
    let thumbs = scan_folder_entries(&cache_root.join("thumbs"));
    let _ = trim_bucket(thumbs, THUMBS_MAX_BYTES, THUMBS_MAX_FILES);

    let mut media = scan_folder_entries(&cache_root.join("previews"));
    media.extend(scan_folder_entries(&cache_root.join("full")));
    let _ = trim_bucket(media, MEDIA_MAX_BYTES, MEDIA_MAX_FILES);

    let videos = scan_folder_entries(&cache_root.join("videos"));
    let _ = trim_bucket(videos, VIDEOS_MAX_BYTES, VIDEOS_MAX_FILES);
}

pub fn get_cache_stats(cache_root: &Path) -> CacheStats {
    let thumbs = scan_folder_entries(&cache_root.join("thumbs"));
    let t_bytes: u64 = thumbs.iter().map(|e| e.size).sum();
    let t_files = thumbs.len() as u64;

    let mut media = scan_folder_entries(&cache_root.join("previews"));
    media.extend(scan_folder_entries(&cache_root.join("full")));
    media.extend(scan_folder_entries(&cache_root.join("videos")));
    let m_bytes: u64 = media.iter().map(|e| e.size).sum();
    let m_files = media.len() as u64;

    CacheStats {
        bytes: t_bytes + m_bytes,
        files: t_files + m_files,
        limit_bytes: THUMBS_MAX_BYTES + MEDIA_MAX_BYTES + VIDEOS_MAX_BYTES,
        limit_files: THUMBS_MAX_FILES + MEDIA_MAX_FILES + VIDEOS_MAX_FILES,
        buckets: CacheBuckets {
            thumbs: BucketStats {
                bytes: t_bytes,
                files: t_files,
                limit_bytes: THUMBS_MAX_BYTES,
                limit_files: THUMBS_MAX_FILES,
            },
            media: BucketStats {
                bytes: m_bytes,
                files: m_files,
                limit_bytes: MEDIA_MAX_BYTES + VIDEOS_MAX_BYTES,
                limit_files: MEDIA_MAX_FILES + VIDEOS_MAX_FILES,
            },
        },
    }
}

pub fn clear_cache(cache_root: &Path) -> bool {
    let ok = fs::remove_dir_all(cache_root).is_ok();
    let _ = fs::create_dir_all(cache_root.join("thumbs"));
    let _ = fs::create_dir_all(cache_root.join("previews"));
    let _ = fs::create_dir_all(cache_root.join("full"));
    let _ = fs::create_dir_all(cache_root.join("videos"));
    ok
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_include_videos_bucket_and_ignore_temp_files() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("liubai_cache_test_{stamp}"));
        fs::create_dir_all(root.join("videos")).unwrap();
        fs::create_dir_all(root.join("thumbs")).unwrap();
        fs::write(root.join("videos").join("clip.mp4"), vec![1u8; 1024]).unwrap();
        fs::write(root.join("videos").join("clip.part.123.mp4"), vec![2u8; 512]).unwrap();
        fs::write(root.join("thumbs").join("a.tmp.1.1"), vec![3u8; 256]).unwrap();

        let stats = get_cache_stats(&root);
        assert_eq!(stats.files, 1);
        assert_eq!(stats.bytes, 1024);

        let _ = fs::remove_dir_all(&root);
    }
}
