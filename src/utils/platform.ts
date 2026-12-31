const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const plat = typeof navigator !== "undefined" ? navigator.platform : "";

export const isMac: boolean = /mac/i.test(plat) || /macintosh|mac os x/i.test(ua);

export const platformText = {
  osName: isMac ? "macOS" : "Windows",
  brandSubTitle: isMac ? "Rust · macOS" : "Rust · Win11 Fluent 2",
  searchShortcut: isMac ? "⌘K" : "Ctrl+K",
  copyShortcut: isMac ? "⌘C" : "Ctrl+C",
  pasteShortcut: isMac ? "⌘V" : "Ctrl+V",
  fileManager: isMac ? "访达" : "资源管理器",
  trash: isMac ? "废纸篓" : "回收站",
  systemTrash: isMac ? "系统废纸篓" : "系统回收站",
  osTrash: isMac ? "macOS 废纸篓" : "Windows 回收站",
  nativeIconsTitle: isMac
    ? "隐藏 macOS 原生桌面图标（按需开启）"
    : "隐藏 Windows 原生桌面图标（推荐开启）",
  nativeIconsDesc: isMac
    ? "默认关闭；切换时会重启访达（已打开的访达窗口会关闭，桌面空白处暂不显示系统右键）。退出 FluentDesk 时自动恢复。"
    : "此开关影响所有屏幕，包括未选中的屏幕。退出 FluentDesk 后会恢复系统图标。",
  autoStartDesc: isMac
    ? "默认关闭；开启后写入当前用户 LaunchAgents 登录项，登录桌面时自动运行，关闭即彻底移除配置。"
    : "默认关闭；开启后自动写入当前用户 Windows 启动项，开机进入桌面时随系统自动运行，关闭即彻底清除启动项。",
  themeDesc: isMac
    ? "提供深浅双套毛玻璃视觉色板，保留 FluentDesk 通透质感与 macOS 字体细节"
    : "遵循 Windows 11 Fluent Design 2 深浅双套视觉色板",
} as const;
