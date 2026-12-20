# 留白 · PhotoVault

一个纯离线的 Windows 本地看图与视频播放器（Tauri 2 + Rust + libmpv）。

平时在 Windows 上看图总要来回切软件：系统自带「照片」打开 iPhone HEIC、实况照片和相机 RAW 偏慢；专业图库工具动不动就要先导入建库，只想双击看一眼成本太高；看长图漫画和播高清视频又得换别的播放器。留白只做一件事：不建库、不上传云端、不做修图，把日常看图、看漫画和看本地视频收进同一个窗口。

<p align="center">
  <img src="docs/screenshots/darkroom-view.png" alt="留白暗橄榄光学画廊主界面" width="100%" />
</p>
<p align="center">
  <sub>暗橄榄光学画廊（默认）：深黑曜石暗房底色配高对比荧光激活胶囊，内置 6 套配色与深空暗房 / 暖雾浅色切换</sub>
</p>

<p align="center">
  <img src="docs/screenshots/gallery-light.png" alt="留白浅色画廊单图浏览" width="100%" />
</p>
<p align="center">
  <sub>浅色画廊模式：支持单图、Feed 流、漫画翻页三模式切换与本地 HEIC / RAW / 视频预览</sub>
</p>

---

## 几个具体的产品与实现取舍

- **大目录渐进加载**：双击目录里的单张图时，先只扫描当前文件夹让画面立刻出来，子目录递归索引放到后台线程补齐，补齐后保持当前位置不跳动。
- **相机 RAW 走内嵌预览**：为了追求浏览速度，不对 RAW 做慢速完整解拜耳，而是直接提取文件前部内嵌的相机 JPEG 预览图（适合快速筛片；如 RAW 本身无内嵌大预览图则会回退）。
- **iPhone 素材兼容**：支持 HEIC / HEIF 本地解码（Windows WIC），自动识别同目录下的同名实况视频（`.MOV / .MP4 / .M4V`），按 `L` 直接原位播放。
- **把视频交给原生 `libmpv`**：早期用 Electron 搭过一版，后来为了解决大目录响应和高清视频播放问题，升级到 `Tauri 2 + Rust`，视频层通过 Win32 Owned 原生窗口直连 `libmpv`。支持原生 HDR 直通、NVIDIA RTX 超分（按分辨率阈值触发）与 RTX Video HDR，并在源码里加了 `is_confirmed_8bit_sdr` 门控——只有确认是 8-bit SDR 片源才启用 `d3d11vpp` 滤镜，避免 10-bit / HDR 片源误进滤镜发蓝偏色。
- **看图、看漫、看片共用一个窗口**：支持单图、连续长卷、单/双页翻页（记阅读方向）、目录末尾自动接力下一目录、视频 Feed 流以及按真实比例贴合的独立悬浮小窗；默认暗橄榄深空暗房（支持暖雾浅色与跟随系统）配 6 种内置配色。

---

## 本地构建与测试

### 环境要求
- Windows 10 / 11 x64（自带 WebView2）
- Node.js 18+、Rust 工具链（`cargo`）
- 可选视频依赖：将 `libmpv-2.dll` 和 `ffmpeg.exe` 放到 `src-tauri/resources/`（仓库不随 Git 分发大型二进制；缺这两个文件时图片功能可正常编译运行，但完整视频冒烟测试会因缺 DLL 报错）

### 常用命令

```powershell
# 安装前端与测试依赖
npm install

# 运行 Rust 单元测试（20 项，无需外部 DLL）
cargo test --manifest-path src-tauri/Cargo.toml

# 编译 Release 桌面端并使用内置公开演示图库启动
npm run build:tauri
.\src-tauri\target\release\Liubai.exe --demo
```

如果本地已放入 `libmpv-2.dll` 与 `ffmpeg.exe`，可以运行根目录的 [verify.ps1](verify.ps1) 执行编译、单测、Playwright UI 门禁、真实窗口启动及视频播放日志校验：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1
```

---

## 目录说明

```text
src-tauri/          Rust + Tauri 2 后端（扫描、WIC/RAW 预览提取、libmpv 原生宿主、缓存）
src/renderer/       前端界面（单图、长卷、翻页、视频流、悬浮小窗、明暗主题）
scripts/            UI 门禁与构建脚本
demo/               内置公开演示图库（HEIC + JPEG，无个人隐私图片）
docs/screenshots/   界面展示截图
installer/          Inno Setup 安装包配置
DESIGN.md           界面视觉规范
verify.ps1          自动化验收脚本
```

采用 [MIT License](LICENSE)；内置界面字体子集遵循 SIL OFL 1.1，第三方声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
