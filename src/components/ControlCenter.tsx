import React, { useState } from "react";
import {
  Camera,
  Film,
  ImagePlus,
  Layers,
  LayoutGrid,
  MemoryStick,
  Palette,
  Power,
  RotateCcw,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { AppSettings, DisplayStatus, LayoutSnapshot, ShredderSkin, WallpaperMediaInfo } from "../types";
import { isMac, platformText } from "../utils/platform";
import { DisplayPicker } from "./DisplayPicker";

const MemoryCleanup = React.lazy(() => import("./MemoryCleanup"));
export type ControlTab = "general" | "memory" | "appearance" | "snapshots";

interface ControlCenterProps {
  tab: ControlTab | null;
  setTab: (tab: ControlTab) => void;
  displays: DisplayStatus;
  onApplyDisplays: (ids: string[]) => Promise<void>;
  settings: AppSettings;
  snapshots: LayoutSnapshot[];
  nativeIconsVisible: boolean;
  autoStartEnabled: boolean;
  viewportLabel: string;
  savedResolutionCount: number;
  defaultWallpaperUrl: string;
  wallpaperMedia: WallpaperMediaInfo | null;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPickWallpaperMedia: () => void;
  onResetWallpaper: () => void;
  onToggleNativeIcons: (hideNative: boolean) => void;
  onToggleAutoStart: (enable: boolean) => void;
  onAutoOrganize: () => void;
  onAdaptToScreen: () => void;
  onResetLayout: () => void;
  onSaveSnapshot: (name: string) => void;
  onRestoreSnapshot: (id: string) => void;
  onDeleteSnapshot: (id: string) => void;
  onQuitAndRestore: () => void;
}

const ACCENTS = ["#60cdff", "#a78bfa", "#34d399", "#fbbf24", "#fb7185", "#38bdf8"];

const SHREDDER_SKINS: Array<{ id: ShredderSkin; label: string; dot: string }> = [
  { id: "bunny_blue", label: "晴空小兔", dot: "#42a7ea" },
  { id: "bunny_sakura", label: "樱花粉兔", dot: "#f472b6" },
  { id: "fluent_dark", label: "Fluent 极简", dot: "#60cdff" },
  { id: "cyber_neon", label: "赛博霓虹", dot: "#e879f9" },
];

export const ControlCenter: React.FC<ControlCenterProps> = ({
  tab,
  setTab,
  displays,
  onApplyDisplays,
  settings,
  snapshots,
  nativeIconsVisible,
  autoStartEnabled,
  viewportLabel,
  savedResolutionCount,
  defaultWallpaperUrl,
  wallpaperMedia,
  onClose,
  onUpdateSettings,
  onPickWallpaperMedia,
  onResetWallpaper,
  onToggleNativeIcons,
  onToggleAutoStart,
  onAutoOrganize,
  onAdaptToScreen,
  onResetLayout,
  onSaveSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onQuitAndRestore,
}) => {
  const [snapName, setSnapName] = useState("");
  const [confirmHideNative, setConfirmHideNative] = useState(false);

  if (!tab) return null;

  const handleNativeSwitchClick = () => {
    if (isMac && nativeIconsVisible && !confirmHideNative) {
      setConfirmHideNative(true);
      return;
    }
    setConfirmHideNative(false);
    onToggleNativeIcons(nativeIconsVisible);
  };

  const handleSaveSnap = () => {
    const label = snapName.trim() || `桌面快照 ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`;
    onSaveSnapshot(label);
    setSnapName("");
  };

  return (
    <div className="cc-backdrop" onClick={onClose} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="cc-window" onClick={(e) => e.stopPropagation()}>
        <aside className="cc-sidebar">
          <div className="cc-brand">
            <div className="cc-logo">
              <LayoutGrid size={16} />
            </div>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>FluentDesk</div>
              <div style={{ fontSize: 10.5, color: "var(--text-tertiary)" }}>{platformText.brandSubTitle}</div>
            </div>
          </div>

          <button className={`cc-nav-btn ${tab === "general" ? "active" : ""}`} onClick={() => setTab("general")}>
            <Sliders size={15} />
            桌面接管与整理
          </button>
          <button className={`cc-nav-btn ${tab === "memory" ? "active" : ""}`} onClick={() => setTab("memory")}>
            <MemoryStick size={16} />
            内存清理
          </button>
          <button className={`cc-nav-btn ${tab === "appearance" ? "active" : ""}`} onClick={() => setTab("appearance")}>
            <Palette size={15} />
            毛玻璃与主题外观
          </button>
          <button className={`cc-nav-btn ${tab === "snapshots" ? "active" : ""}`} onClick={() => setTab("snapshots")}>
            <Layers size={15} />
            布局快照与还原
          </button>

          <div style={{ marginTop: "auto", paddingTop: 12, borderTop: "1px solid var(--stroke)" }}>
            <button className="fluent-btn danger" style={{ width: "100%", justifyContent: "center" }} onClick={onQuitAndRestore}>
              <Power size={13} />
              退出并恢复原生图标
            </button>
          </div>
        </aside>

        <div className="cc-main">
          <div className="cc-topbar">
            <strong style={{ fontSize: 14 }}>
              {tab === "general" && "桌面接管与智能整理"}
              {tab === "memory" && "内存清理"}
              {tab === "appearance" && "Acrylic 毛玻璃与主题外观"}
              {tab === "snapshots" && "桌面布局快照管理"}
            </strong>
            <button className="mini-btn" onClick={onClose} title="关闭控制中心">
              <X size={16} />
            </button>
          </div>

          <div className={tab === "memory" ? "cc-content memory-content" : "cc-content"} key={tab}>
            {tab === "memory" && (
              <React.Suspense fallback={<div role="status">正在读取内存状态…</div>}>
                <MemoryCleanup />
              </React.Suspense>
            )}
            {tab === "general" && (
              <>
                <DisplayPicker
                  key={JSON.stringify(displays)}
                  status={displays}
                  onApply={onApplyDisplays}
                />
                <div className="setting-row">
                  <div>
                    <div className="setting-title">{platformText.nativeIconsTitle}</div>
                    <div className="setting-desc">
                      {confirmHideNative
                        ? "确认开启？即将重启访达以隐藏原生桌面图标（退出本软件时自动恢复）。"
                        : platformText.nativeIconsDesc}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {confirmHideNative && (
                      <>
                        <button
                          className="fluent-btn primary"
                          onClick={() => {
                            setConfirmHideNative(false);
                            onToggleNativeIcons(true);
                          }}
                        >
                          确认重启访达
                        </button>
                        <button
                          className="fluent-btn"
                          onClick={() => setConfirmHideNative(false)}
                        >
                          取消
                        </button>
                      </>
                    )}
                    {!confirmHideNative && (
                      <button
                        className={`fluent-switch ${!nativeIconsVisible ? "on" : ""}`}
                        onClick={handleNativeSwitchClick}
                      />
                    )}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">开机自动启动</div>
                    <div className="setting-desc">
                      {platformText.autoStartDesc}
                    </div>
                  </div>
                  <button
                    className={`fluent-switch ${autoStartEnabled ? "on" : ""}`}
                    onClick={() => onToggleAutoStart(!autoStartEnabled)}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">显示顶部快捷搜索与整理胶囊</div>
                    <div className="setting-desc">提供 {platformText.searchShortcut} 模糊搜索、一键整理与纯净壁纸切换入口</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.showQuickPill ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ showQuickPill: !settings.showQuickPill })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">显示系统概览与便签小组件</div>
                    <div className="setting-desc">由 Rust 原生实时采集 CPU / 内存占用，附带轻量待办清单</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.showSystemWidget ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ showSystemWidget: !settings.showSystemWidget })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">显示桌面碎纸机插件</div>
                    <div className="setting-desc">拖入桌面图标或外部文件触发粉碎特效并移入{platformText.trash}，一键清理碎纸屑即清空{platformText.trash}</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.showShredder ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ showShredder: !settings.showShredder })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">显示天气盒子微景观组件</div>
                    <div className="setting-desc">按电脑所在 IP 自动获取当地实时天气，以动态微缩山丘小屋与湖面呈现晴/雨/雪/雷暴/星空微景观</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.showWeatherWidget ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ showWeatherWidget: !settings.showWeatherWidget })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">碎纸机机械与清仓音效</div>
                    <div className="setting-desc">拖入粉碎与涡流清仓时播放轻柔机械纸张音效</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.shredderSound ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ shredderSound: !settings.shredderSound })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">16px 磁吸网格对齐</div>
                    <div className="setting-desc">拖拽或缩放分区盒时自动贴齐 16px 网格，保持整齐秩序</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.snapToGrid ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ snapToGrid: !settings.snapToGrid })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">磁铁互斥力（防重叠屏障）</div>
                    <div className="setting-desc">拖动或缩放任意面板靠近其他区域时，产生同极磁铁般的排斥力：其他区域原地不动，当前面板无法覆盖过去并沿边缘顺滑滑动</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.preventOverlap ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ preventOverlap: !settings.preventOverlap })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">双击桌面空白处隐藏/恢复分区</div>
                    <div className="setting-desc">快速进入无干扰纯净壁纸模式</div>
                  </div>
                  <button
                    className={`fluent-switch ${settings.doubleClickHide ? "on" : ""}`}
                    onClick={() => onUpdateSettings({ doubleClickHide: !settings.doubleClickHide })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">快速整理操作</div>
                    <div className="setting-desc">清除手动拖拽偏移，重新按文件类型归类所有桌面项目</div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="fluent-btn primary" onClick={onAutoOrganize}>
                      立即一键整理
                    </button>
                    <button className="fluent-btn" onClick={onResetLayout}>
                      <RotateCcw size={13} />
                      重置默认分区
                    </button>
                  </div>
                </div>
              </>
            )}

            {tab === "appearance" && (
              <>
                <div className="setting-row">
                  <div>
                    <div className="setting-title">界面明暗主题</div>
                    <div className="setting-desc">{platformText.themeDesc}</div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className={`fluent-btn ${settings.theme === "dark" ? "primary" : ""}`}
                      onClick={() => onUpdateSettings({ theme: "dark" })}
                    >
                      深色 Dark
                    </button>
                    <button
                      className={`fluent-btn ${settings.theme === "light" ? "primary" : ""}`}
                      onClick={() => onUpdateSettings({ theme: "light" })}
                    >
                      浅色 Light
                    </button>
                  </div>
                </div>

                <div className="setting-row col">
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                    <span>毛玻璃不透明度</span>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent)" }}>{settings.opacity}%</span>
                  </div>
                  <input
                    type="range"
                    className="fluent-slider"
                    min={35}
                    max={92}
                    value={settings.opacity}
                    onChange={(e) => onUpdateSettings({ opacity: Number(e.target.value) })}
                  />

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginTop: 4 }}>
                    <span>模糊半径 (Acrylic Blur)</span>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent)" }}>{settings.blur}px</span>
                  </div>
                  <input
                    type="range"
                    className="fluent-slider"
                    min={8}
                    max={40}
                    value={settings.blur}
                    onChange={(e) => onUpdateSettings({ blur: Number(e.target.value) })}
                  />

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginTop: 4 }}>
                    <span>容器圆角半径</span>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent)" }}>{settings.radius}px</span>
                  </div>
                  <input
                    type="range"
                    className="fluent-slider"
                    min={6}
                    max={20}
                    value={settings.radius}
                    onChange={(e) => onUpdateSettings({ radius: Number(e.target.value) })}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">桌面图标尺寸</div>
                    <div className="setting-desc">调节分区内网格图标的紧凑度</div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(["sm", "md", "lg"] as const).map((sz) => (
                      <button
                        key={sz}
                        className={`fluent-btn ${settings.iconSize === sz ? "primary" : ""}`}
                        onClick={() => onUpdateSettings({ iconSize: sz })}
                      >
                        {sz === "sm" ? "小" : sz === "md" ? "中" : "大"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">强调色 (Fluent Accent)</div>
                    <div className="setting-desc">用于选中态、滑块、开关与拖拽吸附高亮</div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {ACCENTS.map((c) => (
                      <button
                        key={c}
                        className={`swatch-dot ${settings.accent === c ? "active" : ""}`}
                        style={{ background: c }}
                        onClick={() => onUpdateSettings({ accent: c })}
                      />
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">碎纸机主题皮肤</div>
                    <div className="setting-desc">
                      支持小兔 3D 立体丝带物理与 Fluent / 赛博光学玻璃双引擎，也可直接点击碎纸机标题栏调色盘一键换肤
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {SHREDDER_SKINS.map((sk) => (
                      <button
                        key={sk.id}
                        className={`fluent-btn ${settings.shredderSkin === sk.id ? "primary" : ""}`}
                        onClick={() => onUpdateSettings({ shredderSkin: sk.id })}
                        style={{ padding: "0 10px" }}
                      >
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            background: sk.dot,
                            display: "inline-block",
                          }}
                        />
                        {sk.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row col">
                  <div className="wallpaper-row-head">
                    <div>
                      <div className="setting-title">自定义桌面壁纸（支持图片 / 动态视频）</div>
                      <div className="setting-desc">
                        关闭时完全透明显示你的系统真实壁纸；开启后默认展示内置治愈壁纸，可自由选择电脑本地图片或动态视频循环播放
                      </div>
                    </div>
                    <button
                      className={`fluent-switch ${settings.previewWallpaper ? "on" : ""}`}
                      onClick={() => onUpdateSettings({ previewWallpaper: !settings.previewWallpaper })}
                    />
                  </div>

                  {settings.previewWallpaper && (
                    <div className="wallpaper-picker-bar">
                      <div className="wallpaper-thumb-wrap">
                        {wallpaperMedia?.kind === "video" ? (
                          <video
                            key={wallpaperMedia.url}
                            src={wallpaperMedia.url}
                            className="wallpaper-thumb"
                            autoPlay
                            loop
                            muted
                            playsInline
                          />
                        ) : (
                          <img
                            src={wallpaperMedia?.url || defaultWallpaperUrl}
                            alt="当前壁纸预览"
                            className="wallpaper-thumb"
                            draggable={false}
                          />
                        )}
                        {wallpaperMedia?.kind === "video" && (
                          <span className="wallpaper-kind-badge">
                            <Film size={10} />
                            视频
                          </span>
                        )}
                      </div>

                      <div className="wallpaper-meta">
                        <div className="wallpaper-name">
                          {wallpaperMedia
                            ? wallpaperMedia.name || settings.customWallpaperName || "本地壁纸"
                            : "默认壁纸（水光治愈）"}
                        </div>
                        <div className="wallpaper-sub">
                          支持 JPG / PNG / WebP / GIF 与 MP4 / WebM / MOV 动态视频，流式零卡顿播放
                        </div>
                      </div>

                      <div className="wallpaper-actions">
                        <button className="fluent-btn primary" onClick={onPickWallpaperMedia}>
                          <ImagePlus size={13} />
                          选择图片/视频
                        </button>
                        {wallpaperMedia?.kind === "video" && (
                          <button
                            className="fluent-btn"
                            onClick={() =>
                              onUpdateSettings({ wallpaperMuted: !(settings.wallpaperMuted ?? true) })
                            }
                            title={settings.wallpaperMuted ?? true ? "开启视频壁纸声音" : "静音视频壁纸"}
                            style={{ padding: "0 9px" }}
                          >
                            {settings.wallpaperMuted ?? true ? (
                              <VolumeX size={13} />
                            ) : (
                              <Volume2 size={13} color="var(--accent)" />
                            )}
                          </button>
                        )}
                        {wallpaperMedia && (
                          <button
                            className="fluent-btn"
                            onClick={onResetWallpaper}
                            title="恢复为软件自带的默认壁纸"
                          >
                            <RotateCcw size={13} />
                            恢复默认
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "snapshots" && (
              <>
                <div className="setting-row">
                  <div>
                    <div className="setting-title">多分辨率自动独立记忆（已开启）</div>
                    <div className="setting-desc">
                      当前屏幕：{viewportLabel} · 已记住 {savedResolutionCount} 套分辨率独立布局，切屏/换外接显示器自动还原与等比适配。
                    </div>
                  </div>
                  <button className="fluent-btn" onClick={onAdaptToScreen}>
                    一键适配当前屏幕
                  </button>
                </div>

                <div className="setting-row">
                  <input
                    className="fluent-input"
                    value={snapName}
                    onChange={(e) => setSnapName(e.target.value)}
                    placeholder="输入快照名称，例如：双屏工作布局 / 会议演示..."
                  />
                  <button className="fluent-btn primary" onClick={handleSaveSnap}>
                    <Camera size={14} />
                    保存当前快照
                  </button>
                </div>

                {snapshots.length === 0 ? (
                  <div className="empty-fence-hint" style={{ minHeight: 140 }}>
                    暂无保存的布局快照，点击上方按钮记录当前分区坐标
                  </div>
                ) : (
                  snapshots.map((snap) => (
                    <div key={snap.id} className="setting-row">
                      <div>
                        <div className="setting-title">{snap.name}</div>
                        <div className="setting-desc">
                          {snap.fences.length} 个分区 · 保存于 {new Date(snap.createdAt).toLocaleString("zh-CN")}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button className="fluent-btn" onClick={() => onRestoreSnapshot(snap.id)}>
                          恢复此布局
                        </button>
                        <button className="fluent-btn danger" onClick={() => onDeleteSnapshot(snap.id)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
