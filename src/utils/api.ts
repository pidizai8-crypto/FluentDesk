import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { isMac } from "./platform";
import type {
  DesktopItem,
  DisplayStatus,
  HitRect,
  OsFileDragPayload,
  PersistedState,
  RecycleBinInfo,
  SharedChanges,
  ShredVisualTrigger,
  SystemStats,
  WallpaperMediaInfo,
  WeatherData,
} from "../types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const MOCK_ITEMS: DesktopItem[] = [
  { id: "mock-1", name: "Visual Studio Code", fileName: "Visual Studio Code.lnk", path: "C:\\Users\\Public\\Desktop\\VSCode.lnk", ext: "lnk", isDir: false, size: 1204, modified: 1735000000, category: "apps", iconDataUrl: null, isPublic: true },
  { id: "mock-2", name: "Microsoft Edge", fileName: "Microsoft Edge.lnk", path: "C:\\Users\\Public\\Desktop\\Edge.lnk", ext: "lnk", isDir: false, size: 1100, modified: 1735000000, category: "apps", iconDataUrl: null, isPublic: true },
  { id: "mock-3", name: "Windows Terminal", fileName: "Windows Terminal.lnk", path: "C:\\Users\\Public\\Desktop\\Terminal.lnk", ext: "lnk", isDir: false, size: 980, modified: 1735000000, category: "apps", iconDataUrl: null, isPublic: false },
  { id: "mock-4", name: "FluentDesk_设计规范.pdf", fileName: "FluentDesk_设计规范.pdf", path: "C:\\Users\\User\\Desktop\\FluentDesk_设计规范.pdf", ext: "pdf", isDir: false, size: 4210000, modified: 1735100000, category: "docs", iconDataUrl: null, isPublic: false },
  { id: "mock-5", name: "Q4项目进度表.xlsx", fileName: "Q4项目进度表.xlsx", path: "C:\\Users\\User\\Desktop\\Q4项目进度表.xlsx", ext: "xlsx", isDir: false, size: 512000, modified: 1735090000, category: "docs", iconDataUrl: null, isPublic: false },
  { id: "mock-6", name: "工作项目资料", fileName: "工作项目资料", path: "C:\\Users\\User\\Desktop\\工作项目资料", ext: "folder", isDir: true, size: 0, modified: 1735080000, category: "folders", iconDataUrl: null, isPublic: false },
  { id: "mock-7", name: "桌面壁纸原图.png", fileName: "桌面壁纸原图.png", path: "C:\\Users\\User\\Desktop\\桌面壁纸原图.png", ext: "png", isDir: false, size: 3200000, modified: 1735070000, category: "media", iconDataUrl: null, isPublic: false },
  { id: "mock-8", name: "安装包备份.zip", fileName: "安装包备份.zip", path: "C:\\Users\\User\\Desktop\\安装包备份.zip", ext: "zip", isDir: false, size: 18500000, modified: 1735060000, category: "archives", iconDataUrl: null, isPublic: false },
];

export async function getDesktopItems(force = false): Promise<DesktopItem[]> {
  if (!isTauri()) return MOCK_ITEMS;
  return invoke<DesktopItem[]>("get_desktop_items", { force });
}

export async function refreshDesktop(): Promise<void> {
  if (isTauri()) await invoke("refresh_desktop");
}

export async function toggleFences(): Promise<void> {
  if (isTauri()) await emit("tray-action", "toggle-fences");
}

export async function openItem(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("open_item", { path });
}

export async function revealItem(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("reveal_item", { path });
}

export async function deleteItemToTrash(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("delete_item_to_trash", { path });
}

export async function shredPathsToTrash(paths: string[]): Promise<RecycleBinInfo> {
  if (!isTauri()) return { itemCount: paths.length, sizeBytes: paths.length * 145000 };
  return invoke<RecycleBinInfo>("shred_paths_to_trash", { paths });
}

export async function getRecycleBinInfo(): Promise<RecycleBinInfo> {
  if (!isTauri()) return { itemCount: 3, sizeBytes: 4820000 };
  return invoke<RecycleBinInfo>("get_recycle_bin_info");
}

export async function emptyRecycleBin(): Promise<RecycleBinInfo> {
  if (!isTauri()) return { itemCount: 0, sizeBytes: 0 };
  return invoke<RecycleBinInfo>("empty_recycle_bin");
}

export async function openRecycleBin(): Promise<void> {
  if (!isTauri()) return;
  await invoke("open_recycle_bin");
}

export async function updateInteractiveRegions(
  rects: HitRect[],
  forceInteractive: boolean,
  playingVideo: boolean
): Promise<void> {
  if (!isTauri()) return;
  await invoke("update_interactive_regions", { rects, forceInteractive, playingVideo });
}

export async function createDesktopEntry(isDir: boolean, baseName: string): Promise<string> {
  if (!isTauri()) return baseName;
  return invoke<string>("create_desktop_entry", { isDir, baseName });
}

export async function startNativeFileDrag(paths: string[]): Promise<string> {
  if (!isTauri()) return "none";
  return invoke<string>("start_native_file_drag", { paths });
}

export async function copyPathsToClipboard(paths: string[]): Promise<void> {
  if (!isTauri()) return;
  await invoke("copy_paths_to_clipboard", { paths });
}

export async function moveOrCopyPathsToDir(
  paths: string[],
  destDir: string,
  moveFiles: boolean
): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("move_or_copy_paths_to_dir", { paths, destDir, moveFiles });
}

export async function importPathsToDesktop(paths: string[]): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("import_paths_to_desktop", { paths });
}

export async function getLiveWeather(customCity?: string): Promise<WeatherData> {
  if (!isTauri()) {
    return {
      city: customCity || "杭州",
      region: "浙江",
      country: "中国",
      lat: 30.29,
      lon: 120.16,
      temperature: 6.4,
      apparentTemperature: 3.1,
      humidity: 58,
      windSpeed: 12.6,
      precipitation: 0,
      weatherCode: 1,
      isDay: true,
      scene: "partly_cloudy",
      label: "晴间少云",
      tempMax: 9,
      tempMin: 1,
      daily: [
        { date: "今天", tempMax: 9, tempMin: 1, weatherCode: 1, scene: "partly_cloudy", label: "晴间少云" },
        { date: "明天", tempMax: 11, tempMin: 2, weatherCode: 0, scene: "clear", label: "晴朗" },
        { date: "后天", tempMax: 8, tempMin: 3, weatherCode: 61, scene: "rain", label: "小雨" },
      ],
      updatedAt: Math.floor(Date.now() / 1000),
      source: "mock",
    };
  }
  return invoke<WeatherData>("get_live_weather", {
    customCity: customCity && customCity.trim() ? customCity.trim() : null,
  });
}

export async function renameItem(oldPath: string, newName: string): Promise<string> {
  if (!isTauri()) return oldPath;
  return invoke<string>("rename_item", { oldPath, newName });
}

export async function setNativeIconsVisible(visible: boolean): Promise<boolean> {
  if (!isTauri()) return visible;
  return invoke<boolean>("set_native_icons_visible", { visible });
}

export async function getNativeIconsVisible(): Promise<boolean> {
  if (!isTauri()) return true;
  return invoke<boolean>("get_native_icons_visible");
}

export async function getAutoStart(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("get_auto_start");
}

export async function setAutoStart(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return enabled;
  return invoke<boolean>("set_auto_start", { enabled });
}

export async function setDesktopLayer(pinnedTop: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke("set_desktop_layer", { pinnedTop });
}

export async function resetWorkarea(): Promise<void> {
  if (!isTauri()) return;
  await invoke("reset_workarea");
}

export const currentLabel = () => isTauri() ? getCurrentWebviewWindow().label : "main";

export async function getDisplays(): Promise<DisplayStatus> {
  if (!isTauri()) {
    return { fallback: false, screens: [{
      id: "preview", label: "main", primary: true, x: 0, y: 0,
      logicalCoords: isMac,
      width: window.screen.width, height: window.screen.height,
      work: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
      scalePercent: 100,
    }] };
  }
  return invoke<DisplayStatus>("get_displays");
}

export function setDisplays(ids: string[]): Promise<DisplayStatus> {
  return invoke<DisplayStatus>("set_displays", { ids });
}

export async function onDisplaysChanged(cb: (status: DisplayStatus) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<DisplayStatus>("displays-changed", (ev) => cb(ev.payload));
}

export async function loadLayoutState(): Promise<PersistedState | null> {
  try {
    if (!isTauri()) {
      const raw = localStorage.getItem("fluentdesk_state_v1");
      return raw ? (JSON.parse(raw) as PersistedState) : null;
    }
    return await invoke<PersistedState | null>("load_layout_state");
  } catch {
    return null;
  }
}

export async function saveLayoutState(state: PersistedState, shared: SharedChanges, initial: boolean): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem("fluentdesk_state_v1", JSON.stringify(state));
    return;
  }
  await invoke("save_layout_state", { layout: initial ? state : null, shared });
}

export async function sendShredVisual(label: string, visual: ShredVisualTrigger) {
  if (isTauri()) await emitTo(label, "shred-visual", visual);
}

export async function onShredVisual(cb: (visual: ShredVisualTrigger) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return getCurrentWebviewWindow().listen<ShredVisualTrigger>("shred-visual", ev => cb(ev.payload));
}

export async function onSharedChanges(cb: (changes: SharedChanges) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return getCurrentWebviewWindow().listen<SharedChanges>("shared-state-changed", (ev) => cb(ev.payload));
}

export async function onWallpaperChanged(cb: (media: WallpaperMediaInfo | null) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<WallpaperMediaInfo | null>("wallpaper-changed", (ev) => cb(ev.payload));
}

export async function onAutoStartChanged(cb: (enabled: boolean) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<boolean>("auto-start-changed", (ev) => cb(ev.payload));
}

export async function loadWallpaperMedia(): Promise<WallpaperMediaInfo | null> {
  try {
    if (!isTauri()) return null;
    return await invoke<WallpaperMediaInfo | null>("load_wallpaper_media");
  } catch {
    return null;
  }
}

export async function pickWallpaperMedia(): Promise<WallpaperMediaInfo | null> {
  if (!isTauri()) return null;
  return invoke<WallpaperMediaInfo | null>("pick_wallpaper_media");
}

export async function clearCustomWallpaper(): Promise<void> {
  if (!isTauri()) return;
  await invoke("clear_custom_wallpaper");
}

export async function quitAndRestore(): Promise<void> {
  if (!isTauri()) return;
  await invoke("quit_and_restore");
}

export async function onDesktopChanged(cb: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen("desktop-changed", () => cb());
}

export async function onSystemStats(cb: (stats: SystemStats) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<SystemStats>("system-stats", (ev) => cb(ev.payload));
}

export async function onTrayAction(cb: (action: string) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return getCurrentWebviewWindow().listen<string>("tray-action", (ev) => cb(ev.payload));
}

export async function onNativeIconsChanged(cb: (visible: boolean) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<boolean>("native-icons-changed", (ev) => cb(ev.payload));
}

export async function onOsFileDrag(cb: (payload: OsFileDragPayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return getCurrentWebviewWindow().listen<OsFileDragPayload>("os-file-drag", (ev) => cb(ev.payload));
}

export async function onWorkareaChanged(cb: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return getCurrentWebviewWindow().listen("workarea-changed", () => cb());
}
