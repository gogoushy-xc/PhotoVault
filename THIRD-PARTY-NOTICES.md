# 第三方组件与许可提示

留白 / Liubai 使用以下第三方组件。发布二进制时必须同时保留相应许可文本；绿色版目录中的依赖包已带有各自的 LICENSE 文件。

| 组件 | 版本 | 许可 |
| --- | --- | --- |
| Electron | 38.8.6 | MIT |
| Chromium（Electron 内置） | — | BSD 及第三方许可，见 `LICENSE.electron.txt`、`LICENSES.chromium.html` |
| libheif-js | 1.23.5 | LGPL-3.0 |
| heic-convert | 2.1.0 | ISC |
| heic-decode | 2.1.0 | ISC |
| jpeg-js | 0.4.4 | BSD-3-Clause |
| pngjs | 6.0.0 | MIT |
| queue | 6.0.2 | MIT |
| inherits | 2.0.4 | ISC |
| exifr | 7.1.3 | MIT |
| image-size | 1.1.1 | MIT |
| Noto Sans SC（界面字体子集） | Google Fonts | SIL OFL 1.1 |
| Noto Serif SC（字标字体子集） | Google Fonts | SIL OFL 1.1 |

Noto 字体的 OFL 文本位于 `assets/fonts/OFL-Noto.txt`。界面字体是按本项目 UI 字符集生成的子集，字标字体只包含“留白”两个字。

## 商用前必须单独确认的事项

以下是工程交付说明，不构成法律意见：

1. **HEVC / H.265 专利许可**：HEIC 使用 HEVC 编码。libheif-js 的 LGPL-3.0 只是版权许可，不授予 HEVC 专利许可。面向公众商业分发前，应评估 Access Advance、Via LA 等 HEVC 专利池授权，或改用已取得许可的原生 HEIF/HEVC SDK。
2. **LGPL 合规**：绿色版没有使用 asar，libheif-js 及其 LICENSE 可直接查看和替换；如果修改 libheif/libde265，需要按 LGPL-3.0 提供对应源码与修改说明。
3. **HDR**：当前 HEIC/HEIF 的 HDR 增益图按 SDR 基准层显示，不输出 HDR 高光。AVIF / Ultra HDR 图片交给 Chromium 处理，最终是否 HDR 取决于显示器、Windows HDR 设置和 Chromium 版本。若要在宣传中写“HDR 支持”，需要补充原生 10-bit/gain map 渲染管线并做真实 HDR 显示器验收。
4. **代码签名**：当前 exe 未签名。对外商业分发建议使用可信代码签名证书，否则 Windows SmartScreen / 企业应用控制策略可能拦截。
5. **自动更新与崩溃上报**：当前为绿色目录版，没有自动更新、遥测或崩溃上报服务。商业发布前需补齐更新签名链路、隐私政策和故障诊断方案。

## 字体来源

- Noto Sans SC: https://fonts.google.com/noto/specimen/Noto+Sans+SC
- Noto Serif SC: https://fonts.google.com/noto/specimen/Noto+Serif+SC
- SIL Open Font License 1.1: https://openfontlicense.org/
