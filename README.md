# FluentDesk · 灵境桌面

> FluentDesk 是一款 Windows 桌面整理工具。你可以把文件归入分区，在多块屏幕之间移动分区和小组件，也可以按需清理后台应用的内存。基于 Rust、Tauri v2、React 和 TypeScript 构建。

[![Platform](https://img.shields.io/badge/Platform-Windows%2011%20%2F%2010%20(x64)-0078D4?style=flat-square&logo=windows)](https://github.com/pidizai8-crypto/FluentDesk/releases/latest)
[![Rust](https://img.shields.io/badge/Backend-Rust%20%2B%20Tauri%20v2-orange?style=flat-square&logo=rust)](https://v2.tauri.app/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](./LICENSE)

---

## 快速下载（Windows 免安装便携版）

下载压缩包并解压到常用目录，双击 `FluentDesk.exe` 即可运行。升级时请先通过系统托盘退出旧版，再替换程序。若已开启开机自启，建议沿用原来的程序路径。

- [下载 FluentDesk v1.1.0 Windows x64 便携版](https://github.com/pidizai8-crypto/FluentDesk/releases/download/v1.1.0/FluentDesk-v1.1.0-Windows-x64-Portable.zip)
- [查看 v1.1.0 更新说明](https://github.com/pidizai8-crypto/FluentDesk/releases/tag/v1.1.0)
- **全部历史版本**：[GitHub Releases](https://github.com/pidizai8-crypto/FluentDesk/releases)

> 系统要求：Windows 11 / Windows 10 64 位（Windows 11 已自带 WebView2 运行时）。

---

## 核心特性

- **智能内存清理**
  - 点击「系统概览与便签」中的内存卡片，或从控制中心、系统托盘打开「内存清理」。检测按需运行，勾选应用后点击「清理所选」。
  - 仅考虑当前登录会话中启动满 1 分钟、工作集至少 48 MB 的后台进程。连续两次采样排除 CPU 或读写活跃的程序，并跳过系统关键进程、可见的非最小化窗口及检测到的活跃音频应用。
  - 系统可用内存降至 25% 及以下时，优先勾选已最小化或合计占用至少 128 MB 的候选应用。打开页面不会自动清理。检测结果保留 90 秒，清理前重新核对活动状态，同一进程清理后 5 分钟内不再列出。
  - 通过 Windows 工作集接口回收驻留页，应用继续运行。系统可用内存与工作集变化分别显示。程序再次访问数据时可能短暂变慢。
- **多屏显示**
  - 打开控制中心的「桌面接管与整理」，在「显示屏」中勾选一块或多块屏幕，点击「应用到所选屏幕」。首次启动默认只显示在主屏。屏幕按桌面位置从左到右编号，编号可能与 Windows 设置不同。
  - 列表只显示 Windows 当前启用的独立桌面区域。若要分别选择两块正在复制画面的屏幕，请先在 Windows 中切换到「扩展」模式。
  - 所选屏幕共用一套桌面布局，顶部工具栏在每块屏幕显示。分区和组件默认在主屏，按住标题栏拖到其他已选屏幕即可移动，松手后记住位置。副屏断开时，面板暂时回到主屏。隐藏 Windows 原生图标的开关仍作用于所有屏幕。
  - 重启后沿用上次选择。若所选屏幕全部断开，暂时使用主屏，原屏幕重新连接后自动恢复。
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
  - 按电脑 IP 自动定位当前城市并拉取实时天气与未来预报，内置晴昼、星空夜、烟雨、雷暴、飘雪、大风/晨雾 6 套治愈黏土场景，环境动效限制在每秒 20 帧以内，支持快捷切换城市与场景预览。
- **自定义本地图片 & 动态视频壁纸**
  - 工具栏和分区共用当前屏幕的毛玻璃缓存。静态壁纸只在图片、工作区或模糊半径变化时重新计算。视频壁纸的毛玻璃背景每秒最多采样 10 次，视频本身保持原有播放速度。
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
        ├── displays.rs         # 显示屏识别、选择、热插拔与各屏幕窗口管理
        ├── memory.rs           # 后台应用筛选结果、清理请求与重复清理保护
        ├── memory/windows.rs   # 窗口与音频状态、资源活动采样和工作集回收
        ├── storage.rs          # 布局持久化、IFileOpenDialog 媒体选择与 HTTP 206 流式协议
        ├── weather.rs          # IP 自动定位与实时天气获取
        ├── watcher.rs          # 桌面文件系统实时监听
        ├── system_stats.rs     # CPU / 内存实时遥测
        └── tray.rs             # 系统托盘菜单
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
