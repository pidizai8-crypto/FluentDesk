export type CategoryKey = "apps" | "docs" | "folders" | "media" | "archives" | "other";

export interface DesktopItem {
  id: string;
  name: string;
  fileName: string;
  path: string;
  ext: string;
  isDir: boolean;
  size: number;
  modified: number;
  category: CategoryKey;
  iconDataUrl: string | null;
  isPublic: boolean;
}

export interface FenceConfig {
  id: string;
  displayId?: string;
  title: string;
  icon: "apps" | "docs" | "folders" | "media" | "archives" | "custom";
  accentColor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  locked: boolean;
  viewMode: "grid" | "list";
  categories: CategoryKey[];
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

export interface LayoutSnapshot {
  id: string;
  name: string;
  createdAt: number;
  fences: FenceConfig[];
  itemOverrides: Record<string, string>;
}

export type ShredderSkin = "bunny_blue" | "bunny_sakura" | "fluent_dark" | "cyber_neon";

export interface WidgetBoxLayout {
  displayId?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  collapsed: boolean;
}

export interface AppSettings {
  theme: "dark" | "light";
  accent: string;
  opacity: number;       // 35 - 92
  blur: number;          // 12 - 40
  radius: number;        // 6 - 20
  iconSize: "sm" | "md" | "lg";
  hideNativeIcons: boolean;
  showQuickPill: boolean;
  showSystemWidget: boolean;
  showShredder: boolean;
  shredderSkin: ShredderSkin;
  showWeatherWidget: boolean;
  weatherCity: string;
  shredderSound: boolean;
  previewWallpaper: boolean;
  customWallpaperName?: string;
  wallpaperMuted?: boolean;
  snapToGrid: boolean;
  preventOverlap: boolean;
  doubleClickHide: boolean;
  autoSortNewFiles: boolean;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface DesktopDisplay extends ViewportSize {
  id: string;
  primary: boolean;
  x: number;
  y: number;
  pixelWidth?: number;
  pixelHeight?: number;
  logicalCoords?: boolean;
  label: string | null;
  work: ViewportSize & { x: number; y: number };
  scalePercent: number;
}

export interface DisplayStatus {
  screens: DesktopDisplay[];
  fallback: boolean;
}

export interface SharedChanges extends Partial<Omit<PersistedState, "settings" | "fences">> {
  settings?: Partial<AppSettings>;
  panels?: FenceConfig[];
  removed?: string[];
}

export interface ResolutionLayoutProfile {
  viewport: ViewportSize;
  fences: FenceConfig[];
  widgetPos: WidgetBoxLayout;
  shredderPos: WidgetBoxLayout;
  weatherPos?: WidgetBoxLayout;
}

export interface PersistedState {
  version: number;
  layoutViewport?: ViewportSize;
  fences: FenceConfig[];
  widgetPos: WidgetBoxLayout;
  shredderPos: WidgetBoxLayout;
  weatherPos: WidgetBoxLayout;
  resolutionLayouts?: Record<string, ResolutionLayoutProfile>;
  itemOverrides: Record<string, string>; // itemId -> fenceId
  settings: AppSettings;
  todos: TodoItem[];
  snapshots: LayoutSnapshot[];
}

export type WeatherSceneKey =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "fog"
  | "rain"
  | "storm"
  | "snow";

export interface DailyForecastItem {
  date: string;
  tempMax: number;
  tempMin: number;
  weatherCode: number;
  scene: WeatherSceneKey;
  label: string;
}

export interface WeatherData {
  city: string;
  region: string;
  country: string;
  lat: number;
  lon: number;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  precipitation: number;
  weatherCode: number;
  isDay: boolean;
  scene: WeatherSceneKey;
  label: string;
  tempMax: number;
  tempMin: number;
  daily: DailyForecastItem[];
  updatedAt: number;
  source: string;
}

export interface RecycleBinInfo {
  itemCount: number;
  sizeBytes: number;
}

export interface OsFileDragPayload {
  kind: "enter" | "over" | "drop" | "leave";
  paths: string[];
  x: number;
  y: number;
}

export interface HitRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ShredVisualTrigger {
  id: number;
  name: string;
  ext: string;
  iconDataUrl: string | null;
}

export interface WallpaperMediaInfo {
  path: string;
  name: string;
  kind: "image" | "video";
  url: string;
}

export interface SystemStats {
  cpuPercent: number;
  memPercent: number;
  memUsedGb: number;
  memTotalGb: number;
}
