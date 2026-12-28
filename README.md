# FluentDesk · 灵境桌面

> 一款遵循 **Windows 11 Fluent Design 2** 美学语言的轻量级桌面图标整理与美化工具，基于 **Rust (`windows-rs` + `notify` + `sysinfo`) + Tauri v2 + React + TypeScript** 构建，单文件便携版仅约 **4.9 MB**，解压即用。

[![Platform](https://img.shields.io/badge/Platform-Windows%2011%20%2F%2010%20(x64)-0078D4?style=flat-square&logo=windows)](https://github.com/pidizai8-crypto/FluentDesk/releases/latest)
[![Rust](https://img.shields.io/badge/Backend-Rust%20%2B%20Tauri%20v2-orange?style=flat-square&logo=rust)](https://v2.tauri.app/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](./LICENSE)

---

## 快速下载（Windows 免安装便携版）

无需编译或安装，直接前往 Releases 下载压缩包，解压后双击 `FluentDesk.exe` 即可使用：

- **最新便携版下载**：[FluentDesk-v1.0.0-Windows-x64-Portable.zip](https://github.com/pidizai8-crypto/FluentDesk/releases/latest/download/FluentDesk-v1.0.0-Windows-x64-Portable.zip)
- **全部历史版本**：[GitHub Releases](https://github.com/pidizai8-crypto/FluentDesk/releases)

> 系统要求：Windows 11 / Windows 10 64 位（Windows 11 已自带 WebView2 运行时）。

---

## 核心特性

- **无损虚拟桌面分区（Desktop Fences）**
  - 自动扫描用户桌面与公共桌面真实文件/快捷方式并提取原生高清图标，智能归类为「常用软件」「办公文档」「文件夹与项目」「素材与压缩包」毛玻璃分区，支持自定义新建/重命名/折叠/锁定与网格/列表视图切换。
  - 默认隐藏 Windows 原生杂乱图标（Win11 25H2 `SysListView32` 精准隐藏，绝不黑屏或遮挡壁纸）；退出软件自动恢复原生图标，绝不移动或破坏你的真实桌面文件。
- **原生桌面体验与跨应用双向拖拽**
  - 严格锚定于桌面壁纸层之上、普通应用窗口之下，不遮挡正常办公软件；按 `Win + D` 显示桌面时界面保持常驻不被隐藏。
  - **支持原生 OLE 双向拖拽与 `Ctrl+C` 复制文件**：可直接把分区中的文件拖入 **微信、QQ、钉钉、飞书、浏览器、资源管理器、Office / WPS** 等任意 Windows 程序发送或打开；也支持把外部文件拖入桌面分区/文件夹，或在分区内直接把文件拖进目标文件夹。
  - 60Hz 智能空白区鼠标穿透：在空白壁纸处可 100% 正常使用 Windows 原生右键菜单（新建/刷新/显示设置等）。
- **磁铁互斥力（防重叠屏障）与全插件防失真缩放**
  - 拖动或缩放任意分区/插件靠近其他区域时，触发 12px 同极磁铁排斥边界：静止区域原地不动，移动中的面板自动沿边缘顺滑滑动、绝不覆盖遮挡。
  - 所有插件均支持拖动右下角自由调整大小，并针对天气微景观与小兔碎纸机做了等比锁定与最小/最大尺寸阈值，防止拉伸失真。
- **多皮肤 3D 桌面碎纸机（联动真实回收站）**
  - 内置 **4 套可切换皮肤**：**晴空小兔** / **樱花粉兔**（3D 扭转彩带物理 + 6 频段拟音音效）/ **Fluent 极简** / **赛博霓虹**，支持标题栏调色盘一键换肤。
  - 将桌面图标或任意外部文件拖入碎纸机即可触发粉碎动画并安全移入系统回收站；点击「清理碎纸屑」二次确认后一键清空 Windows 回收站。
- **治愈黏土天气微景观盒子**
  - 按电脑 IP 自动定位当前城市并拉取实时天气与未来预报，内置晴昼、星空夜、烟雨、雷暴、飘雪、大风/晨雾 6 套治愈黏土场景与 60fps 动态特效，支持内联快捷切换城市与场景预览。
- **自定义本地图片 & 动态视频壁纸**
  - 在控制中心「毛玻璃与主题外观」开启自定义壁纸后，默认展示内置水光治愈壁纸，并支持通过 Windows 原生文件选择框选用本地图片（`JPG / PNG / WebP / BMP / GIF`）或动态视频（`MP4 / WebM / MOV / M4V / MKV`）。
  - Rust 内置自定义流媒体协议完整支持 HTTP `206 Partial Content` 分段传输，高清视频秒开循环播放、极低内存占用，支持静音开关与一键恢复默认。
- **多分辨率自动记忆与自适应 & 开机自启动**
  - 切换外接显示器、调整 DPI 或分辨率时自动切换/等比适配对应布局，支持布局快照一键保存与恢复。
  - 控制中心支持一键开启/关闭 **开机自动启动**（默认关闭，免管理员权限写入当前用户启动项，关闭即彻底清除）。

---

## 本地开发与编译

### 环境要求

- [Node.js](https://nodejs.org/) >= 18 & [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) (Stable MSVC toolchain)
- Visual Studio 2022 C++ Build Tools (Windows 10/11 SDK)

### 安装依赖与启动

```powershell
# 安装前端依赖
pnpm install

# 启动开发模式
pnpm tauri dev

# 构建单文件 Release 可执行程序
pnpm tauri build --no-bundle
```

编译产物位于 `src-tauri/target/release/fluentdesk.exe`。

---

## 项目结构

```text
fluentdesk/
├── src/                        # React + TypeScript 前端界面与物理动效引擎
│   ├── assets/                 # 黏土天气贴图、3D 小兔碎纸机、默认壁纸资源
│   ├── components/             # 分区盒、碎纸机、天气微景观、系统便签、快捷胶囊、控制中心
│   ├── styles/fluent.css       # Windows 11 Fluent Design 2 毛玻璃样式系统
│   └── utils/                  # 磁铁互斥力求解器、多分辨率适配、3D 碎纸引擎、API 桥接
└── src-tauri/                  # Rust + Win32 原生后端
    └── src/
        ├── desktop.rs          # Win32 桌面扫描、图标提取、穿透控制、回收站与 Win+D 常驻
        ├── storage.rs          # 布局持久化、IFileOpenDialog 媒体选择与 HTTP 206 流式协议
        ├── weather.rs          # IP 自动定位与实时天气获取
        ├── watcher.rs          # 桌面文件系统实时监听
        ├── system_stats.rs     # CPU / 内存实时遥测
        └── tray.rs             # 系统托盘菜单
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
