<div align="center">

# 留白 · PhotoVault

**纯离线的 Windows 本地看图、漫画阅读与原生视频播放器**

[![Release](https://img.shields.io/github/v/release/gogoushy-xc/PhotoVault?style=flat-square&color=111827)](https://github.com/gogoushy-xc/PhotoVault/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D4?style=flat-square)](#下载与安装)
[![Stack](https://img.shields.io/badge/Built%20with-Tauri%202%20%C2%B7%20Rust%20%C2%B7%20libmpv-24292F?style=flat-square)](#从源码构建)
[![License](https://img.shields.io/badge/License-MIT-16A34A?style=flat-square)](LICENSE)

[下载最新便携版](https://github.com/gogoushy-xc/PhotoVault/releases/latest) · [功能特性](#功能特性) · [界面预览](#界面预览) · [从源码构建](#从源码构建)

</div>

---

**留白（PhotoVault）** 是一款面向 Windows 的纯离线本地媒体浏览器，基于 **Tauri 2 + Rust** 构建并集成原生 **libmpv** 播放引擎。无需导入建库、无需联网登录，直接按文件夹浏览本地照片、实况影像、相机 RAW、连载漫画与高清视频。

## 界面预览

<p align="center">
  <img src="docs/screenshots/darkroom-view.png" alt="留白暗房画廊主界面" width="100%" />
</p>
<p align="center">
  <sub>暗房画廊模式（默认）：支持单图、长卷、漫画翻页、视频流与独立悬浮小窗，内置 6 套配色与明暗主题切换</sub>
</p>

<p align="center">
  <img src="docs/screenshots/gallery-light.png" alt="留白浅色画廊单图浏览" width="100%" />
</p>
<p align="center">
  <sub>浅色画廊模式：快速浏览本地照片、HEIC 实况与相机 RAW 预览</sub>
</p>

## 功能特性

### 图像与格式支持
- **免建库直开，大目录渐进加载**：打开目录内单张图片时优先加载当前文件夹，子目录索引在后台异步补齐，加载过程中保持当前浏览位置稳定。
- **主流与移动端格式**：支持 JPEG、PNG、WebP、GIF、AVIF、TIFF 以及 iPhone HEIC / HEIF（Windows WIC 本地解码），自动关联同目录同名实况视频（`.MOV / .MP4 / .M4V`），按 `L` 键原位播放。
- **相机 RAW 快速预览**：直接提取 RAW 文件内嵌 JPEG 预览图用于高速筛片，兼顾打开速度与画质确认。

### 多模式阅读与浏览
- **统一阅读体验**：内置单图浏览、连续长卷、单/双页漫画翻页（支持按目录记忆阅读方向）以及目录末尾自动衔接下一目录。
- **视觉与主题**：提供深色暗房与暖雾浅色双模式，内置 6 套配色方案并支持跟随系统主题。

### 原生视频播放
- **libmpv 原生渲染**：通过 Win32 原生子窗口直连 `libmpv`，支持硬件解码、HDR 视频直通以及按真实比例贴合的独立悬浮小窗。
- **NVIDIA RTX 增强**：支持按分辨率阈值自动触发 NVIDIA RTX Video Super Resolution 与 RTX Video HDR，并对 SDR/HDR 色彩空间进行区分控制，避免 10-bit / HDR 片源误进滤镜偏色。

## 下载与安装

1. 前往 [Releases 页面](https://github.com/gogoushy-xc/PhotoVault/releases/latest) 下载最新的 `PhotoVault-v*-win64-portable.zip`。
2. 解压至任意目录，双击 `Liubai.exe` 即可运行（便携包已内置 `libmpv` 与 `ffmpeg` 运行依赖及公开演示图库）。
3. 可使用同页面提供的 `PhotoVault-SHA256SUMS.txt` 校验压缩包完整性。

> 系统要求：Windows 10 / 11 x64（需已安装系统内置 WebView2 运行时）。

## 从源码构建

### 环境依赖
- Windows 10 / 11 x64
- Node.js 18+、Rust 工具链（`cargo`）
- 视频播放依赖：将 `libmpv-2.dll` 与 `ffmpeg.exe` 放入 `src-tauri/resources/`（仓库不随 Git 分发大型二进制文件；缺失时图片浏览功能仍可正常编译与运行）

### 编译与运行

```powershell
# 安装前端依赖
npm install

# 运行 Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 构建 Release 桌面端并使用内置演示图库启动
npm run build:tauri
.\src-tauri\target\release\Liubai.exe --demo
```

## 项目结构

```text
src-tauri/              Rust + Tauri 2 后端（目录扫描、RAW/HEIC 预览、libmpv 原生宿主、缓存）
src/renderer/           前端视图（单图、长卷、漫画翻页、视频流、悬浮小窗、明暗主题）
demo/                   内置公开演示图库
docs/screenshots/       界面预览截图
installer/              Inno Setup 安装包配置
THIRD-PARTY-NOTICES.md  第三方组件与字体许可说明
```

## 开源协议

本项目基于 [MIT License](LICENSE) 开源；内置字体子集及第三方组件声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
