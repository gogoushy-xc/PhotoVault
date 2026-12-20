use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

pub const RAW_IMAGE_EXTENSIONS: &[&str] = &[
    "dng", "cr2", "cr3", "nef", "nrw", "arw", "raf", "orf", "rw2", "pef", "rwl", "srw", "3fr",
];

pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "apng", "webp", "avif", "jxl", "gif", "bmp", "svg", "ico",
    "heic", "heif", "hif", "tif", "tiff",
    "dng", "cr2", "cr3", "nef", "nrw", "arw", "raf", "orf", "rw2", "pef", "rwl", "srw", "3fr",
];

pub const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "webm", "m4v", "mkv", "avi", "flv", "ts", "m2ts", "mts",
    "wmv", "rmvb", "rm", "mpg", "mpeg", "vob", "3gp", "3g2", "ogv", "f4v", "asf", "divx",
    "mxf", "m2v", "wtv", "dat", "trp", "tp", "ivf",
];

pub const LIVE_VIDEO_EXTENSIONS: &[&str] = &["mov", "mp4", "m4v"];

pub const ALL_MEDIA_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "apng", "webp", "avif", "jxl", "gif", "bmp", "svg", "ico",
    "heic", "heif", "hif", "tif", "tiff",
    "dng", "cr2", "cr3", "nef", "nrw", "arw", "raf", "orf", "rw2", "pef", "rwl", "srw", "3fr",
    "mp4", "mov", "webm", "m4v", "mkv", "avi", "flv", "ts", "m2ts", "mts",
    "wmv", "rmvb", "rm", "mpg", "mpeg", "vob", "3gp", "3g2", "ogv", "f4v", "asf", "divx",
    "mxf", "m2v", "wtv", "dat", "trp", "tp", "ivf",
];

pub const HEIC_EXTENSIONS: &[&str] = &["heic", "heif", "hif"];

const SKIP_SYSTEM_DIRS: &[&str] = &[
    "$recycle.bin",
    "system volume information",
    "config.msi",
    "recovery",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub url: String,
    pub name: String,
    pub ext: String,
    pub kind: String,
    pub size: u64,
    pub mtime_ms: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderNode {
    pub path: String,
    pub name: String,
    pub rel_path: String,
    pub parent_path: Option<String>,
    pub direct_count: usize,
    pub total_count: usize,
    pub children: Vec<FolderNode>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanError {
    pub path: String,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub files: Vec<FileInfo>,
    pub errors: Vec<ScanError>,
    pub dirs_scanned: usize,
    pub truncated: bool,
    pub canceled: bool,
    pub folder: String,
    pub tree: FolderNode,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadPathsResult {
    pub files: Vec<FileInfo>,
    pub errors: Vec<ScanError>,
    pub folder: Option<String>,
    pub folders: Vec<String>,
    pub trees: Vec<FolderNode>,
    pub tree: Option<FolderNode>,
    pub truncated: bool,
    pub canceled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemRoots {
    pub quick: Vec<RootEntry>,
    pub drives: Vec<RootEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
    pub mtime_ms: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Breadcrumb {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseResult {
    pub folder: String,
    pub parent: Option<String>,
    pub breadcrumbs: Vec<Breadcrumb>,
    pub dirs: Vec<DirEntryInfo>,
    pub images: Vec<FileInfo>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderCoverInfo {
    pub image_path: String,
    pub direct_count: usize,
    pub dir_mtime_ms: f64,
}

#[inline]
fn ext_eq_list(path: &Path, list: &[&str]) -> bool {
    let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
        return false;
    };
    list.iter().any(|&e| ext.eq_ignore_ascii_case(e))
}

pub fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default()
}

pub fn is_supported_image(path: &Path) -> bool {
    ext_eq_list(path, SUPPORTED_EXTENSIONS)
}

pub fn is_supported_video(path: &Path) -> bool {
    ext_eq_list(path, VIDEO_EXTENSIONS)
}

pub fn is_supported_media(path: &Path) -> bool {
    is_supported_image(path) || is_supported_video(path)
}

pub fn is_heic(path: &Path) -> bool {
    ext_eq_list(path, HEIC_EXTENSIONS)
}

pub fn is_raw_image(path: &Path) -> bool {
    ext_eq_list(path, RAW_IMAGE_EXTENSIONS)
}

/// Formats that WebView2 / Chromium cannot render natively in `<img>` and must be decoded to cached JPEG.
pub fn needs_webview_transcode(path: &Path) -> bool {
    is_heic(path)
        || is_raw_image(path)
        || ext_eq_list(path, &["tif", "tiff", "jxl"])
}

fn stem_lower(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

/// Returns true if `video_path` is a Live Photo paired video matching an image stem in the same directory.
fn is_live_photo_video(video_path: &Path, image_stems: &HashSet<String>) -> bool {
    let ext = ext_of(video_path);
    if !LIVE_VIDEO_EXTENSIONS.iter().any(|&e| e == ext) {
        return false;
    }
    let stem = stem_lower(video_path);
    !stem.is_empty() && image_stems.contains(&stem)
}

pub fn is_visible_subdir(name: &str) -> bool {
    if name.is_empty() || name.starts_with('.') {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    !SKIP_SYSTEM_DIRS.iter().any(|&s| s == lower)
}

pub fn mtime_ms_from_meta(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Zero-allocation natural case-insensitive comparison (`img2.jpg` < `img10.jpg`).
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let mut i = 0usize;
    let mut j = 0usize;

    while i < ab.len() && j < bb.len() {
        let ca = ab[i];
        let cb = bb[j];

        if ca.is_ascii_digit() && cb.is_ascii_digit() {
            let a_start = i;
            while i < ab.len() && ab[i].is_ascii_digit() {
                i += 1;
            }
            let b_start = j;
            while j < bb.len() && bb[j].is_ascii_digit() {
                j += 1;
            }
            let a_num = &ab[a_start..i];
            let b_num = &bb[b_start..j];

            let mut a_nz = 0;
            while a_nz < a_num.len() && a_num[a_nz] == b'0' {
                a_nz += 1;
            }
            let mut b_nz = 0;
            while b_nz < b_num.len() && b_num[b_nz] == b'0' {
                b_nz += 1;
            }
            let a_trim = &a_num[a_nz..];
            let b_trim = &b_num[b_nz..];

            let ord = a_trim
                .len()
                .cmp(&b_trim.len())
                .then_with(|| a_trim.cmp(b_trim))
                .then_with(|| a_num.len().cmp(&b_num.len()));
            if ord != Ordering::Equal {
                return ord;
            }
            continue;
        }

        if ca < 0x80 && cb < 0x80 {
            let ord = ca.to_ascii_lowercase().cmp(&cb.to_ascii_lowercase());
            if ord != Ordering::Equal {
                return ord;
            }
            i += 1;
            j += 1;
        } else {
            let Some(ac) = a[i..].chars().next() else {
                break;
            };
            let Some(bc) = b[j..].chars().next() else {
                break;
            };
            let ord = ac.to_lowercase().cmp(bc.to_lowercase());
            if ord != Ordering::Equal {
                return ord;
            }
            i += ac.len_utf8();
            j += bc.len_utf8();
        }
    }

    (ab.len() - i).cmp(&(bb.len() - j))
}

pub fn to_file_info(full_path: &Path, meta: &fs::Metadata) -> FileInfo {
    let ext = ext_of(full_path);
    let name = full_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_string();
    let path_str = full_path.to_string_lossy().to_string();
    FileInfo {
        path: path_str.clone(),
        url: path_str, // Frontend platform-bridge converts via Tauri convertFileSrc
        name,
        ext: ext.clone(),
        kind: if VIDEO_EXTENSIONS.iter().any(|&e| e == ext) {
            "video".to_string()
        } else if HEIC_EXTENSIONS.iter().any(|&e| e == ext) {
            "heic".to_string()
        } else {
            "image".to_string()
        },
        size: meta.len(),
        mtime_ms: mtime_ms_from_meta(meta),
    }
}

pub fn build_folder_tree(root: &Path, files: &[FileInfo]) -> FolderNode {
    let root_str = root.to_string_lossy().to_string();
    let root_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&root_str)
        .to_string();

    struct TempNode {
        path: String,
        name: String,
        rel_path: String,
        parent_path: Option<String>,
        direct_count: usize,
        children: HashMap<String, TempNode>,
    }

    let mut root_node = TempNode {
        path: root_str.clone(),
        name: root_name,
        rel_path: String::new(),
        parent_path: None,
        direct_count: 0,
        children: HashMap::new(),
    };

    for file in files {
        let p = Path::new(&file.path);
        let rel = match p.strip_prefix(root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let parent_rel = rel.parent().unwrap_or_else(|| Path::new(""));
        let mut node = &mut root_node;
        let mut cur_path = root.to_path_buf();
        let mut rel_acc = String::new();

        for comp in parent_rel.components() {
            let seg = comp.as_os_str().to_string_lossy().to_string();
            if seg.is_empty() {
                continue;
            }
            cur_path.push(&seg);
            if !rel_acc.is_empty() {
                rel_acc.push('/');
            }
            rel_acc.push_str(&seg);
            let parent_p = node.path.clone();
            let cur_str = cur_path.to_string_lossy().to_string();
            let rel_clone = rel_acc.clone();
            node = node.children.entry(seg.clone()).or_insert_with(|| TempNode {
                path: cur_str,
                name: seg,
                rel_path: rel_clone,
                parent_path: Some(parent_p),
                direct_count: 0,
                children: HashMap::new(),
            });
        }
        node.direct_count += 1;
    }

    fn finalize(t: TempNode) -> FolderNode {
        let mut kids: Vec<FolderNode> = t.children.into_values().map(finalize).collect();
        kids.sort_by(|a, b| natural_cmp(&a.name, &b.name));
        let sub_total: usize = kids.iter().map(|c| c.total_count).sum();
        FolderNode {
            path: t.path,
            name: t.name,
            rel_path: t.rel_path,
            parent_path: t.parent_path,
            direct_count: t.direct_count,
            total_count: t.direct_count + sub_total,
            children: kids,
        }
    }

    finalize(root_node)
}

pub fn scan_folder<F>(
    dir: &Path,
    recursive: bool,
    max_files: usize,
    cancel: &Arc<AtomicBool>,
    mut on_progress: F,
) -> ScanResult
where
    F: FnMut(usize, usize, &str),
{
    let resolved = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    // Strip Windows verbatim prefix \\?\ so paths stay clean & consistent
    let clean_root = strip_verbatim(&resolved);
    let mut errors = Vec::new();
    let mut files = Vec::new();
    let mut queue = VecDeque::new();
    queue.push_back(clean_root.clone());

    let mut dirs_scanned = 0usize;
    let mut truncated = false;
    let mut canceled = false;

    on_progress(0, 0, &clean_root.to_string_lossy());

    while let Some(current) = queue.pop_front() {
        if files.len() >= max_files {
            truncated = true;
            break;
        }
        if cancel.load(AtomicOrdering::Relaxed) {
            canceled = true;
            break;
        }

        let read = match fs::read_dir(&current) {
            Ok(rd) => rd,
            Err(e) => {
                errors.push(ScanError {
                    path: current.to_string_lossy().to_string(),
                    message: e.to_string(),
                });
                continue;
            }
        };

        dirs_scanned += 1;
        let mut dir_entries: Vec<(fs::DirEntry, String, fs::FileType)> = Vec::new();
        let mut image_stems = HashSet::new();
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let Ok(ftype) = entry.file_type() else {
                continue;
            };
            if ftype.is_file() {
                let name_path = Path::new(&name);
                if is_supported_image(name_path) {
                    let stem = stem_lower(name_path);
                    if !stem.is_empty() {
                        image_stems.insert(stem);
                    }
                }
                if !is_supported_media(name_path) {
                    continue;
                }
            } else if ftype.is_dir() {
                if !recursive || !is_visible_subdir(&name) {
                    continue;
                }
            } else {
                continue;
            }
            dir_entries.push((entry, name, ftype));
        }

        // Only sort subdirectories for deterministic BFS order; files are sorted once at the end.
        let mut subdirs: Vec<(String, PathBuf)> = Vec::new();
        for (entry, name, ftype) in dir_entries {
            let full = entry.path();
            if ftype.is_dir() {
                subdirs.push((name, full));
            } else if ftype.is_file() {
                if is_supported_video(&full) && is_live_photo_video(&full, &image_stems) {
                    continue;
                }
                // On Windows, DirEntry::metadata reuses FindNextFileW data (0 extra syscall/SMB RTT)
                match entry.metadata().or_else(|_| fs::metadata(&full)) {
                    Ok(meta) if meta.is_file() => {
                        files.push(to_file_info(&full, &meta));
                        if files.len() >= max_files {
                            truncated = true;
                            break;
                        }
                    }
                    Err(e) => errors.push(ScanError {
                        path: full.to_string_lossy().to_string(),
                        message: e.to_string(),
                    }),
                    _ => {}
                }
            }
        }
        if !subdirs.is_empty() && !truncated {
            subdirs.sort_by(|a, b| natural_cmp(&a.0, &b.0));
            for (_, sub) in subdirs {
                queue.push_back(sub);
            }
        }

        if dirs_scanned % 6 == 0 {
            on_progress(dirs_scanned, files.len(), &current.to_string_lossy());
        }
    }

    on_progress(dirs_scanned, files.len(), "");
    files.sort_by(|a, b| natural_cmp(&a.name, &b.name).then_with(|| a.path.cmp(&b.path)));
    let tree = build_folder_tree(&clean_root, &files);

    ScanResult {
        files,
        errors,
        dirs_scanned,
        truncated,
        canceled,
        folder: clean_root.to_string_lossy().to_string(),
        tree,
    }
}

pub fn load_paths<F>(
    input_paths: &[String],
    recursive: bool,
    max_files: usize,
    cancel: &Arc<AtomicBool>,
    mut on_progress: F,
) -> LoadPathsResult
where
    F: FnMut(usize, usize, &str),
{
    let mut errors = Vec::new();
    let mut files = Vec::new();
    let mut folders = Vec::new();
    let mut seen = HashSet::new();
    let mut truncated = false;
    let mut canceled = false;
    let mut total_dirs = 0usize;

    for raw in input_paths {
        if raw.trim().is_empty() {
            continue;
        }
        if cancel.load(AtomicOrdering::Relaxed) {
            canceled = true;
            break;
        }
        let path = PathBuf::from(raw);
        let meta = match fs::metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                errors.push(ScanError {
                    path: raw.clone(),
                    message: e.to_string(),
                });
                continue;
            }
        };

        if meta.is_dir() {
            let remaining = max_files.saturating_sub(files.len());
            if remaining == 0 {
                truncated = true;
                break;
            }
            let res = scan_folder(&path, recursive, remaining, cancel, |d, i, cur| {
                on_progress(total_dirs + d, files.len() + i, cur);
            });
            total_dirs += res.dirs_scanned;
            folders.push(res.folder);
            errors.extend(res.errors);
            truncated = truncated || res.truncated;
            for f in res.files {
                if seen.insert(f.path.clone()) {
                    files.push(f);
                }
            }
            if res.canceled {
                canceled = true;
                break;
            }
        } else if meta.is_file() && is_supported_media(&path) {
            let clean = strip_verbatim(&fs::canonicalize(&path).unwrap_or(path));
            let info = to_file_info(&clean, &meta);
            if seen.insert(info.path.clone()) {
                files.push(info);
            }
        } else {
            errors.push(ScanError {
                path: raw.clone(),
                message: "不是支持的图片格式".to_string(),
            });
        }

        if files.len() >= max_files {
            truncated = true;
            break;
        }
    }

    files.sort_by(|a, b| natural_cmp(&a.name, &b.name).then_with(|| a.path.cmp(&b.path)));
    let folder = if folders.len() == 1 {
        Some(folders[0].clone())
    } else {
        None
    };
    let trees: Vec<FolderNode> = folders
        .iter()
        .map(|f| build_folder_tree(Path::new(f), &files))
        .filter(|t| t.total_count > 0)
        .collect();
    let tree = if trees.len() == 1 {
        Some(trees[0].clone())
    } else {
        None
    };

    LoadPathsResult {
        files,
        errors,
        folder,
        folders,
        trees,
        tree,
        truncated,
        canceled,
    }
}

/// Timeout-protected drive availability check (400ms max so offline NAS never blocks UI)
pub fn access_with_timeout(target: PathBuf, timeout_ms: u64) -> bool {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let ok = fs::metadata(&target).map(|m| m.is_dir()).unwrap_or(false);
        let _ = tx.send(ok);
    });
    rx.recv_timeout(Duration::from_millis(timeout_ms.max(50)))
        .unwrap_or(false)
}

pub fn list_system_roots() -> SystemRoots {
    let mut quick = Vec::new();
    let candidates: [(&str, &str, Option<PathBuf>); 3] = [
        ("pictures", "图片", dirs::picture_dir()),
        ("desktop", "桌面", dirs::desktop_dir()),
        ("downloads", "下载", dirs::download_dir()),
    ];
    for (kind, label, opt) in candidates {
        if let Some(p) = opt {
            if p.is_dir() {
                quick.push(RootEntry {
                    name: label.to_string(),
                    path: p.to_string_lossy().to_string(),
                    kind: kind.to_string(),
                });
            }
        }
    }

    let mut drives = Vec::new();
    #[cfg(target_os = "windows")]
    {
        // Query active logical drive bitmask via Win32 API (0 threads spawned for absent letters)
        let mask = unsafe { windows::Win32::Storage::FileSystem::GetLogicalDrives() };
        let mut handles = Vec::new();
        for bit in 0..26u32 {
            if mask != 0 && (mask & (1 << bit)) == 0 {
                continue;
            }
            let letter = (b'A' + bit as u8) as char;
            let root = format!("{}:\\", letter);
            handles.push((
                letter,
                root.clone(),
                thread::spawn(move || access_with_timeout(PathBuf::from(root), 400)),
            ));
        }
        for (letter, root, h) in handles {
            if h.join().unwrap_or(false) {
                drives.push(RootEntry {
                    name: format!("本地磁盘 ({}:)", letter),
                    path: root,
                    kind: "drive".to_string(),
                });
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = dirs::home_dir() {
            let name = home
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("主目录")
                .to_string();
            drives.push(RootEntry {
                name,
                path: home.to_string_lossy().to_string(),
                kind: "drive".to_string(),
            });
        }
        drives.push(RootEntry {
            name: "根目录 (/)".to_string(),
            path: "/".to_string(),
            kind: "drive".to_string(),
        });
    }

    SystemRoots { quick, drives }
}

pub fn list_subdirectories(dir_path: &Path) -> Result<Vec<DirEntryInfo>, String> {
    let read = fs::read_dir(dir_path).map_err(|e| e.to_string())?;
    let mut dirs = Vec::new();
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_visible_subdir(&name) {
            continue;
        }
        if entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
            let p = entry.path();
            let mtime_ms = entry
                .metadata()
                .or_else(|_| fs::metadata(&p))
                .map(|m| mtime_ms_from_meta(&m))
                .unwrap_or(0.0);
            dirs.push(DirEntryInfo {
                name,
                path: p.to_string_lossy().to_string(),
                mtime_ms,
            });
        }
    }
    dirs.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    Ok(dirs)
}

pub fn build_breadcrumbs(dir: &Path) -> Vec<Breadcrumb> {
    let mut crumbs = Vec::new();
    let mut acc = PathBuf::new();
    for comp in dir.components() {
        acc.push(comp);
        let label = match comp {
            std::path::Component::Prefix(p) => p.as_os_str().to_string_lossy().to_string(),
            std::path::Component::RootDir => {
                if !crumbs.is_empty() {
                    // Merge Windows drive prefix ("C:") and root ("\") into a single root crumb
                    if let Some(last) = crumbs.last_mut() {
                        let last: &mut Breadcrumb = last;
                        last.path = acc.to_string_lossy().to_string();
                    }
                    continue;
                }
                "/".to_string()
            }
            std::path::Component::Normal(n) => n.to_string_lossy().to_string(),
            _ => continue,
        };
        crumbs.push(Breadcrumb {
            name: label,
            path: acc.to_string_lossy().to_string(),
        });
    }
    crumbs
}

pub fn browse_directory(dir_path: &Path) -> Result<BrowseResult, String> {
    let resolved = strip_verbatim(&fs::canonicalize(dir_path).map_err(|e| e.to_string())?);
    let read = fs::read_dir(&resolved).map_err(|e| e.to_string())?;
    let mut dirs = Vec::new();
    let mut images = Vec::new();

    let entries: Vec<_> = read.flatten().collect();
    let mut image_stems = HashSet::new();
    for entry in &entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            let p = entry.path();
            if is_supported_image(&p) {
                let stem = stem_lower(&p);
                if !stem.is_empty() {
                    image_stems.insert(stem);
                }
            }
        }
    }

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        let ftype = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        let full = entry.path();
        if ftype.is_dir() {
            if !is_visible_subdir(&name) {
                continue;
            }
            let mtime_ms = entry
                .metadata()
                .or_else(|_| fs::metadata(&full))
                .map(|m| mtime_ms_from_meta(&m))
                .unwrap_or(0.0);
            dirs.push(DirEntryInfo {
                name,
                path: full.to_string_lossy().to_string(),
                mtime_ms,
            });
        } else if ftype.is_file() && !name.starts_with('.') && is_supported_media(&full) {
            if is_supported_video(&full) && is_live_photo_video(&full, &image_stems) {
                continue;
            }
            if let Ok(meta) = entry.metadata().or_else(|_| fs::metadata(&full)) {
                if meta.is_file() {
                    images.push(to_file_info(&full, &meta));
                }
            }
        }
    }

    dirs.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    images.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    let parent = resolved
        .parent()
        .filter(|p| *p != resolved.as_path())
        .map(|p| p.to_string_lossy().to_string());

    Ok(BrowseResult {
        folder: resolved.to_string_lossy().to_string(),
        parent,
        breadcrumbs: build_breadcrumbs(&resolved),
        dirs,
        images,
    })
}

pub fn find_folder_cover(dir_path: &Path) -> Option<FolderCoverInfo> {
    let meta = fs::metadata(dir_path).ok()?;
    let dir_mtime_ms = mtime_ms_from_meta(&meta);
    let read = fs::read_dir(dir_path).ok()?;

    let mut image_stems = HashSet::new();
    let mut media_candidates: Vec<(String, PathBuf, bool)> = Vec::new();
    let mut subdirs: Vec<(String, PathBuf)> = Vec::new();

    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let Ok(ftype) = entry.file_type() else {
            continue;
        };
        let full = entry.path();
        if ftype.is_file() {
            let name_path = Path::new(&name);
            if is_supported_image(name_path) {
                let stem = stem_lower(name_path);
                if !stem.is_empty() {
                    image_stems.insert(stem);
                }
                media_candidates.push((name, full, false));
            } else if is_supported_video(name_path) {
                media_candidates.push((name, full, true));
            }
        } else if ftype.is_dir() && is_visible_subdir(&name) {
            subdirs.push((name, full));
        }
    }

    // Single O(N) pass to find the natural-order minimum cover without full sorting
    let mut direct_count = 0usize;
    let mut best_cover: Option<(String, PathBuf)> = None;
    for (name, full, is_vid) in media_candidates {
        if is_vid && is_live_photo_video(&full, &image_stems) {
            continue;
        }
        direct_count += 1;
        let replace = match &best_cover {
            None => true,
            Some((best_name, _)) => natural_cmp(&name, best_name) == Ordering::Less,
        };
        if replace {
            best_cover = Some((name, full));
        }
    }

    if let Some((_, cover_path)) = best_cover {
        return Some(FolderCoverInfo {
            image_path: cover_path.to_string_lossy().to_string(),
            direct_count,
            dir_mtime_ms,
        });
    }

    subdirs.sort_by(|a, b| natural_cmp(&a.0, &b.0));
    for (_, sub) in subdirs.into_iter().take(4) {
        if let Ok(sub_read) = fs::read_dir(&sub) {
            let mut best_sub: Option<(String, PathBuf)> = None;
            for entry in sub_read.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    continue;
                }
                if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
                    continue;
                }
                let full = entry.path();
                if is_supported_media(&full) {
                    let replace = match &best_sub {
                        None => true,
                        Some((best_name, _)) => natural_cmp(&name, best_name) == Ordering::Less,
                    };
                    if replace {
                        best_sub = Some((name, full));
                    }
                }
            }
            if let Some((_, cover_path)) = best_sub {
                return Some(FolderCoverInfo {
                    image_path: cover_path.to_string_lossy().to_string(),
                    direct_count: 0,
                    dir_mtime_ms,
                });
            }
        }
    }

    None
}

pub fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
        let candidate = format!(r"\\{}", stripped);
        if candidate.len() < 248 {
            return PathBuf::from(candidate);
        }
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        if stripped.len() < 248 {
            return PathBuf::from(stripped);
        }
    }
    p.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    #[test]
    fn natural_cmp_orders_numbers_human_style() {
        let mut items = vec!["img10.jpg", "img2.jpg", "IMG1.jpg", "img02.jpg", "照片12.cr3", "照片2.cr3"];
        items.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(items, vec!["IMG1.jpg", "img2.jpg", "img02.jpg", "img10.jpg", "照片2.cr3", "照片12.cr3"]);
    }

    #[test]
    fn raw_and_extended_media_formats_are_recognized() {
        assert!(is_supported_image(Path::new("DSC0001.ARW")));
        assert!(is_raw_image(Path::new("IMG_001.cr3")));
        assert!(needs_webview_transcode(Path::new("photo.tiff")));
        assert!(needs_webview_transcode(Path::new("photo.dng")));
        assert!(needs_webview_transcode(Path::new("photo.jxl")));
        assert!(!needs_webview_transcode(Path::new("photo.jpg")));
        assert!(is_supported_video(Path::new("cinema.mxf")));
        assert!(is_supported_video(Path::new("clip.ivf")));
    }

    #[test]
    fn scan_folder_pairs_live_photo_video_and_keeps_standalone_video() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("liubai_lib_test_{stamp}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("IMG_1000.jpg"), b"jpg").unwrap();
        fs::write(dir.join("IMG_1000.mp4"), b"live").unwrap();
        fs::write(dir.join("clip_only.mp4"), b"vid").unwrap();

        let cancel = Arc::new(AtomicBool::new(false));
        let res = scan_folder(&dir, false, 100, &cancel, |_, _, _| {});
        let names: Vec<&str> = res.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["clip_only.mp4", "IMG_1000.jpg"]);

        let _ = fs::remove_dir_all(&dir);
    }
}
