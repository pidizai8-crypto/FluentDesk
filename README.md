# FluentDesk · 灵境桌面

FluentDesk 是一款 Windows 和 macOS 桌面整理工具。把文件按类型放进分区，按住标题栏在多块屏幕之间移动分区和组件。每块已选屏幕都能使用顶部搜索栏。

## 下载

| 系统 | 版本 | 适用设备 | 下载 |
| --- | --- | --- | --- |
| Windows 10 / 11 | v1.1.1 | x64 | [Windows 便携版 ZIP](https://github.com/pidizai8-crypto/FluentDesk/releases/download/v1.1.1/FluentDesk-v1.1.1-Windows-x64-Portable.zip) |
| macOS | v1.1.1 | Apple 芯片（M 系列，arm64） | [Apple 芯片版 ZIP](https://github.com/pidizai8-crypto/FluentDesk/releases/download/macos-v1.1.1/FluentDesk-v1.1.1-macOS-Apple-Silicon-arm64.zip) |
| macOS | v1.1.1 | Intel 处理器（x86_64） | [Intel 版 ZIP](https://github.com/pidizai8-crypto/FluentDesk/releases/download/macos-v1.1.1/FluentDesk-v1.1.1-macOS-Intel-x86_64.zip) |

**Windows**　解压后双击 `FluentDesk.exe`，需要 WebView2 运行时。升级前请通过系统托盘退出旧版。已开启开机自启时，建议沿用原程序路径。[Windows 使用说明](docs/Windows.md)

**macOS**　从苹果菜单打开「关于本机」查看芯片类型。解压后将 `FluentDesk.app` 拖入「应用程序」，启动后从菜单栏打开控制中心。下载包未经 Apple Developer ID 签名或公证，macOS 可能拦截首次打开。[macOS 使用说明](docs/macOS.md)

[Windows 更新说明](https://github.com/pidizai8-crypto/FluentDesk/releases/tag/v1.1.1) · [macOS 更新说明](https://github.com/pidizai8-crypto/FluentDesk/releases/tag/macos-v1.1.1) · [全部版本](https://github.com/pidizai8-crypto/FluentDesk/releases)

## v1.1.1 更新

拖动时面板跟随指针，松手后才对齐网格。碰边有缓冲，松手后短暂回弹。开启防重叠时，停稳后保留 12 像素间距。按 Esc 可取消拖动。

多屏共用文件和图标缓存。Windows 空闲窗口会请求 WebView2 降低内存占用，macOS 减少静止时的窗口检查并及时释放图标处理产生的临时对象。

## 功能与平台差异

两端共用桌面分区、跨屏拖动、布局快照、系统概览、便签、天气和自定义壁纸。首次运行默认只在主屏显示，可在「控制中心 → 桌面接管与整理 → 显示屏」选择其他扩展屏。屏幕断开时，分区会暂时回到可用屏幕。

| 操作 | Windows | macOS |
| --- | --- | --- |
| 打开控制中心 | 顶部工具栏或系统托盘 | 顶部工具栏或菜单栏 |
| 搜索、复制、粘贴 | Ctrl+K、Ctrl+C、Ctrl+V | ⌘K、⌘C、⌘V |
| 原生桌面图标 | 默认隐藏，退出时恢复 | 默认保留，切换显隐会重启访达 |
| 碎纸机 | 移到回收站 | 移到废纸篓 |
| 内存清理 | 回收所选进程工作集，应用继续运行 | 请求所选应用正常退出，相当于 ⌘Q，请先保存工作 |
| 登录启动 | 当前用户的 Windows 启动项 | 当前用户的 LaunchAgent |

清空碎纸屑会清空系统回收站或废纸篓。内存检测按需运行，执行前会重新检查应用活动。天气组件可按 IP 定位或手动指定城市。

## 代码如何区分

主分支 `main` 维护一份跨平台源码。Rust 通过 `#[cfg(windows)]` 和 `#[cfg(target_os = "macos")]` 选择原生实现，Tauri 按构建目标合并相应的配置文件。前端共用 React 组件，快捷键和系统用语集中在 [platform.ts](src/utils/platform.ts)。

| 模块 | Windows | macOS |
| --- | --- | --- |
| 桌面窗口、图标和文件操作 | [desktop.rs 中的 Win32 实现](src-tauri/src/desktop.rs) | [desktop_macos.rs](src-tauri/src/desktop_macos.rs) |
| 后台应用筛选和内存操作 | [memory/windows.rs](src-tauri/src/memory/windows.rs) | [memory/macos.rs](src-tauri/src/memory/macos.rs) |
| 应用标识与打包 | [tauri.windows.conf.json](src-tauri/tauri.windows.conf.json) | [tauri.macos.conf.json](src-tauri/tauri.macos.conf.json) |

共用入口包括 [应用命令](src-tauri/src/lib.rs)、[屏幕管理](src-tauri/src/displays.rs)、[布局存储](src-tauri/src/storage.rs) 和 [跨屏拖动](src/utils/panelDrag.ts)。Windows v1.1.1 对应标签 `v1.1.1`，macOS v1.1.1 对应 `macos-v1.1.1`。同一 macOS 版本的两个芯片包使用同一份源码。

## 本地构建

安装 Node.js、pnpm 和 Rust stable。Windows 需要 Visual Studio C++ Build Tools 与 Windows SDK。macOS 需要 Xcode Command Line Tools。

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

在 Windows 上运行 `pnpm tauri build --no-bundle`，输出为 `src-tauri/target/release/fluentdesk.exe`。

在 Mac 上运行 `pnpm tauri build --bundles app --no-sign --no-binary-patching`，输出为 `src-tauri/target/release/bundle/macos/FluentDesk.app`。两种芯片的构建目标、打包及检查步骤见 [macOS 构建工作流](.github/workflows/macos.yml)。

## 许可证

[MIT License](LICENSE)
