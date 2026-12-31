import type {
  DesktopItem,
  FenceConfig,
  PersistedState,
  ResolutionLayoutProfile,
  ShredderSkin,
  ViewportSize,
  WidgetBoxLayout,
} from "../types";
import { isMac } from "./platform";

export const GRID_STEP = 16;
export const WEATHER_ASPECT = 300 / 258;
export const BUNNY_SHREDDER_ASPECT = 300 / 338;

export interface WidgetSizeBounds {
  minW: number;
  maxW: number;
  minH: number;
  maxH: number;
  defaultW: number;
  defaultH: number;
  aspectRatio?: number;
}

export function isBunnySkin(skin: ShredderSkin): boolean {
  return skin === "bunny_blue" || skin === "bunny_sakura";
}

export function getWidgetBounds(
  kind: "fence" | "system" | "shredder" | "weather",
  viewportW: number,
  viewportH: number,
  shredderSkin: ShredderSkin = "bunny_blue"
): WidgetSizeBounds {
  const vpW = Math.max(640, viewportW);
  const vpH = Math.max(480, viewportH);
  const compact = isCompactViewport(vpW, vpH);
  const baseW = getWidgetWidth(vpW);

  if (kind === "fence") {
    return {
      minW: 220,
      maxW: Math.max(260, Math.min(780, vpW - 24)),
      minH: 120,
      maxH: Math.max(160, Math.min(760, vpH - 24)),
      defaultW: 320,
      defaultH: 240,
    };
  }

  if (kind === "system") {
    return {
      minW: 248,
      maxW: Math.max(260, Math.min(420, vpW - 24)),
      minH: 204,
      maxH: Math.max(240, Math.min(480, vpH - 24)),
      defaultW: baseW,
      defaultH: compact ? 236 : 268,
    };
  }

  if (kind === "weather") {
    const minW = 248;
    const maxW = Math.max(minW, Math.min(440, vpW - 24, Math.floor((vpH - 48) * WEATHER_ASPECT)));
    const defaultW = Math.max(minW, Math.min(maxW, baseW));
    return {
      minW,
      maxW,
      minH: Math.round(minW / WEATHER_ASPECT),
      maxH: Math.round(maxW / WEATHER_ASPECT),
      defaultW,
      defaultH: Math.round(defaultW / WEATHER_ASPECT),
      aspectRatio: WEATHER_ASPECT,
    };
  }

  // Shredder: aspect-locked for bunny skins so the 3D bunny never distorts; free resize for fluent/cyber
  if (isBunnySkin(shredderSkin)) {
    const minW = 236;
    const maxW = Math.max(
      minW,
      Math.min(390, vpW - 24, Math.floor((vpH - 48) * BUNNY_SHREDDER_ASPECT))
    );
    const defaultW = Math.max(minW, Math.min(maxW, compact ? 256 : 284));
    return {
      minW,
      maxW,
      minH: Math.round(minW / BUNNY_SHREDDER_ASPECT),
      maxH: Math.round(maxW / BUNNY_SHREDDER_ASPECT),
      defaultW,
      defaultH: Math.round(defaultW / BUNNY_SHREDDER_ASPECT),
      aspectRatio: BUNNY_SHREDDER_ASPECT,
    };
  }

  return {
    minW: 248,
    maxW: Math.max(260, Math.min(410, vpW - 24)),
    minH: 236,
    maxH: Math.max(250, Math.min(380, vpH - 24)),
    defaultW: baseW,
    defaultH: compact ? 248 : 278,
  };
}

export function resolveWidgetSize(
  kind: "system" | "shredder" | "weather",
  layout: WidgetBoxLayout | undefined,
  viewportW: number,
  viewportH: number,
  shredderSkin: ShredderSkin = "bunny_blue"
): { width: number; height: number } {
  const b = getWidgetBounds(kind, viewportW, viewportH, shredderSkin);
  let w = Math.max(b.minW, Math.min(b.maxW, Math.round(layout?.width ?? b.defaultW)));

  if (b.aspectRatio) {
    let h = Math.round(w / b.aspectRatio);
    if (h > b.maxH) {
      h = b.maxH;
      w = Math.round(h * b.aspectRatio);
    } else if (h < b.minH) {
      h = b.minH;
      w = Math.round(h * b.aspectRatio);
    }
    return { width: w, height: h };
  }

  const h = Math.max(b.minH, Math.min(b.maxH, Math.round(layout?.height ?? b.defaultH)));
  return { width: w, height: h };
}

export function snap(value: number, enabled: boolean): number {
  if (!enabled) return Math.round(value);
  return Math.round(value / GRID_STEP) * GRID_STEP;
}

export function isCompactViewport(w: number, h: number): boolean {
  return w <= 1380 || h <= 840;
}

export function getWidgetWidth(viewportW: number): number {
  return viewportW <= 1380 ? 272 : 300;
}

/** Bucket logical viewport size to nearest 16px so tiny chrome differences map to the same display profile */
export function getViewportKey(w: number, h: number): string {
  const bw = Math.max(640, Math.round(w / 16) * 16);
  const bh = Math.max(480, Math.round(h / 16) * 16);
  return `${bw}x${bh}`;
}

export function createDefaultFences(viewportW = 1440, viewportH = 860): FenceConfig[] {
  const safeW = Math.max(900, viewportW);
  const safeH = Math.max(600, viewportH);
  const compact = isCompactViewport(safeW, safeH);
  const widgetW = getWidgetWidth(safeW);
  const margin = compact ? 14 : 20;
  const gap = compact ? 12 : 16;
  const topY = compact ? 64 : 72;

  const usableW = safeW - widgetW - margin * 2 - gap * 2;
  const colW = Math.min(352, Math.max(228, Math.floor(usableW * 0.46)));
  const availH = safeH - topY - margin;
  const row1H = Math.max(160, Math.floor((availH - gap) * 0.48));
  const row2H = Math.max(160, availH - row1H - gap);

  return [
    {
      id: "fence-apps",
      title: "常用软件",
      icon: "apps",
      accentColor: "#60cdff",
      x: margin,
      y: topY,
      width: colW,
      height: row1H,
      collapsed: false,
      locked: false,
      viewMode: "grid",
      categories: ["apps"],
    },
    {
      id: "fence-docs",
      title: "办公文档",
      icon: "docs",
      accentColor: "#60a5fa",
      x: margin,
      y: topY + row1H + gap,
      width: colW,
      height: row2H,
      collapsed: false,
      locked: false,
      viewMode: "list",
      categories: ["docs"],
    },
    {
      id: "fence-folders",
      title: "文件夹与项目",
      icon: "folders",
      accentColor: "#fbbf24",
      x: margin + colW + gap,
      y: topY,
      width: colW,
      height: row1H,
      collapsed: false,
      locked: false,
      viewMode: "grid",
      categories: ["folders"],
    },
    {
      id: "fence-media",
      title: "素材与压缩包",
      icon: "media",
      accentColor: "#a78bfa",
      x: margin + colW + gap,
      y: topY + row1H + gap,
      width: colW,
      height: row2H,
      collapsed: false,
      locked: false,
      viewMode: "grid",
      categories: ["media", "archives", "other"],
    },
  ];
}

export function createInitialState(viewportW = 1440, viewportH = 860): PersistedState {
  const safeW = Math.max(900, viewportW);
  const safeH = Math.max(600, viewportH);
  const compact = isCompactViewport(safeW, safeH);
  const margin = compact ? 14 : 20;
  const topY = compact ? 64 : 72;

  const sysBounds = getWidgetBounds("system", safeW, safeH, "bunny_blue");
  const shredBounds = getWidgetBounds("shredder", safeW, safeH, "bunny_blue");
  const weatherBounds = getWidgetBounds("weather", safeW, safeH, "bunny_blue");

  const fences = createDefaultFences(safeW, safeH);
  const widgetPos: WidgetBoxLayout = {
    x: Math.max(margin, safeW - sysBounds.defaultW - margin),
    y: topY,
    width: sysBounds.defaultW,
    height: sysBounds.defaultH,
    collapsed: false,
  };
  const shredderPos: WidgetBoxLayout = {
    x: Math.max(margin, safeW - shredBounds.defaultW - margin),
    y: Math.max(topY + sysBounds.defaultH + 14, safeH - shredBounds.defaultH - margin),
    width: shredBounds.defaultW,
    height: shredBounds.defaultH,
    collapsed: false,
  };
  const weatherPos: WidgetBoxLayout = {
    x: Math.max(margin, safeW - weatherBounds.defaultW - margin),
    y: Math.max(
      topY + sysBounds.defaultH + 14,
      Math.min(shredderPos.y - weatherBounds.defaultH - 14, Math.round(safeH * 0.36))
    ),
    width: weatherBounds.defaultW,
    height: weatherBounds.defaultH,
    collapsed: false,
  };

  const key = getViewportKey(safeW, safeH);
  const profile: ResolutionLayoutProfile = {
    viewport: { width: safeW, height: safeH },
    fences,
    widgetPos,
    shredderPos,
    weatherPos,
  };

  return {
    version: 2,
    layoutViewport: { width: safeW, height: safeH },
    fences,
    widgetPos,
    shredderPos,
    weatherPos,
    resolutionLayouts: { [key]: profile },
    itemOverrides: {},
    settings: {
      theme: "dark",
      accent: "#60cdff",
      opacity: 68,
      blur: 28,
      radius: 12,
      iconSize: "md",
      hideNativeIcons: !isMac,
      showQuickPill: true,
      showSystemWidget: true,
      showShredder: true,
      shredderSkin: "bunny_blue",
      showWeatherWidget: true,
      weatherCity: "",
      shredderSound: true,
      previewWallpaper: false,
      customWallpaperName: "",
      wallpaperMuted: true,
      snapToGrid: true,
      preventOverlap: true,
      doubleClickHide: true,
      autoSortNewFiles: true,
    },
    todos: [
      { id: "t1", text: "右键或拖动图标可自由调整分区", done: false },
      { id: "t2", text: "双击分区标题栏可快速折叠卷起", done: false },
      { id: "t3", text: "在控制中心开启「隐藏原生图标」体验纯净桌面", done: false },
    ],
    snapshots: [],
  };
}

/** Infers the original screen size from legacy state.json coordinates that lacked layoutViewport */
export function inferSourceViewport(
  fences: FenceConfig[],
  widgetPos: { x: number; y: number },
  shredderPos: { x: number; y: number },
  fallbackW: number,
  fallbackH: number
): ViewportSize {
  let maxR = fallbackW;
  let maxB = fallbackH;

  for (const f of fences) {
    maxR = Math.max(maxR, f.x + f.width + 16);
    maxB = Math.max(maxB, f.y + (f.collapsed ? 36 : f.height) + 16);
  }
  maxR = Math.max(maxR, widgetPos.x + 300 + 12, shredderPos.x + 300 + 16);
  maxB = Math.max(maxB, widgetPos.y + 270 + 16, shredderPos.y + 280 + 16);

  return {
    width: Math.round(maxR / 16) * 16,
    height: Math.round(maxB / 16) * 16,
  };
}

/**
 * Intelligently adapts a desktop layout from one resolution/DPI to another:
 * - Preserves edge-anchoring (left column, right widgets, full-width bottom docks)
 * - Scales coordinates & dimensions proportionally
 * - Prevents vertical column overflow & overlap on shorter laptop displays
 * - Strictly clamps every panel inside the visible viewport so nothing EVER disappears off-screen
 */
export function adaptLayoutToViewport(
  source: ResolutionLayoutProfile,
  targetW: number,
  targetH: number,
  snapEnabled: boolean,
  shredderSkin: ShredderSkin = "bunny_blue"
): ResolutionLayoutProfile {
  const safeW = Math.max(640, Math.round(targetW));
  const safeH = Math.max(480, Math.round(targetH));
  const srcW = Math.max(640, source.viewport.width);
  const srcH = Math.max(480, source.viewport.height);

  const compact = isCompactViewport(safeW, safeH);
  const margin = compact ? 12 : 16;
  const topSafe = compact ? 58 : 60;
  const gap = compact ? 10 : 12;
  const widgetW = getWidgetWidth(safeW);

  const availSrcH = Math.max(360, srcH - topSafe - margin);
  const availDstH = Math.max(340, safeH - topSafe - margin);
  const scaleX = safeW / srcW;
  const scaleY = availDstH / availSrcH;

  // 1. Proportionally adapt and edge-anchor all Desktop Fences
  const adaptedFences: FenceConfig[] = source.fences.map((f) => {
    const srcBottom = f.y + f.height;
    const isBottomDock = f.width >= srcW * 0.58 && srcBottom >= srcH - 88;
    const isLeftAnchored = f.x <= 48 && !isBottomDock;
    const isRightAnchored = f.x + f.width >= srcW - 76 && f.x > srcW * 0.42 && !isBottomDock;

    let newW: number;
    let newH: number;
    let newX: number;
    let newY: number;

    if (isBottomDock) {
      newW = Math.max(320, safeW - margin * 2);
      newH = Math.max(108, Math.min(Math.round(availDstH * 0.34), Math.round(f.height * scaleY)));
      newX = margin;
      newY = safeH - (f.collapsed ? 36 : newH) - margin;
    } else {
      const gentleScaleX = Math.max(0.72, Math.min(1.15, scaleX));
      newW = Math.round(
        Math.max(216, Math.min(safeW - margin * 2, f.width * gentleScaleX))
      );
      // Avoid a single side fence eating more than 38% width on compact screens
      if (isLeftAnchored || isRightAnchored) {
        newW = Math.min(newW, Math.max(220, Math.floor(safeW * 0.36)));
      }
      newH = Math.round(Math.max(104, Math.min(availDstH, f.height * scaleY)));

      if (isLeftAnchored) {
        newX = margin;
      } else if (isRightAnchored) {
        newX = safeW - newW - margin;
      } else {
        newX = Math.round(f.x * scaleX);
      }

      newY = Math.round(topSafe + Math.max(0, f.y - topSafe) * scaleY);
    }

    if (snapEnabled) {
      newX = snap(newX, true);
      newY = snap(newY, true);
      newW = Math.max(208, snap(newW, true));
      newH = Math.max(104, snap(newH, true));
    }

    const effH = f.collapsed ? 36 : newH;
    newX = Math.max(8, Math.min(safeW - newW - 8, newX));
    newY = Math.max(topSafe, Math.min(safeH - effH - 8, newY));

    return {
      ...f,
      x: newX,
      y: newY,
      width: newW,
      height: newH,
    };
  });

  // 2. Column stack reflow: if vertically stacked fences (e.g., 4 left-column fences) overlap or overflow bottom,
  //    smoothly pack and distribute heights so ALL fences remain 100% visible inside the new height!
  const visited = new Set<string>();
  for (const seed of adaptedFences) {
    if (visited.has(seed.id)) continue;
    const colGroup = adaptedFences
      .filter((other) => {
        const overlapX = Math.min(seed.x + seed.width, other.x + other.width) - Math.max(seed.x, other.x);
        return overlapX > Math.min(seed.width, other.width) * 0.45;
      })
      .sort((a, b) => a.y - b.y);

    colGroup.forEach((g) => visited.add(g.id));
    if (colGroup.length <= 1) continue;

    // Check if any fence collides or overflows bottom
    let hasIssue = false;
    for (let i = 0; i < colGroup.length; i++) {
      const cur = colGroup[i];
      const curH = cur.collapsed ? 36 : cur.height;
      if (cur.y + curH > safeH - margin + 2) hasIssue = true;
      if (i > 0) {
        const prev = colGroup[i - 1];
        const prevH = prev.collapsed ? 36 : prev.height;
        if (prev.y + prevH + 6 > cur.y) hasIssue = true;
      }
    }

    if (hasIssue) {
      const collapsedCount = colGroup.filter((c) => c.collapsed).length;
      const expanded = colGroup.filter((c) => !c.collapsed);
      const totalGaps = (colGroup.length - 1) * gap;
      const budgetForExpanded = Math.max(
        expanded.length * 96,
        availDstH - collapsedCount * 36 - totalGaps
      );
      const sumOrigExpanded = expanded.reduce((acc, c) => acc + c.height, 0) || 1;

      let cursorY = topSafe;
      for (const item of colGroup) {
        item.y = cursorY;
        if (!item.collapsed) {
          const share = Math.max(96, Math.floor((item.height / sumOrigExpanded) * budgetForExpanded));
          item.height = share;
          cursorY += share + gap;
        } else {
          cursorY += 36 + gap;
        }
      }

      // Final bottom clamp on last expanded item
      const last = colGroup[colGroup.length - 1];
      if (!last.collapsed && last.y + last.height > safeH - margin) {
        last.height = Math.max(92, safeH - margin - last.y);
      }
    }
  }

  // 3. Adapt SystemWidget, Shredder & Weather positions + custom dimensions with bounds enforcement
  const adaptFloatingWidget = (
    kind: "system" | "shredder" | "weather",
    orig: WidgetBoxLayout
  ): WidgetBoxLayout => {
    const srcSize = resolveWidgetSize(kind, orig, srcW, srcH, shredderSkin);
    const gentleScale = Math.max(0.82, Math.min(1.12, Math.min(scaleX, scaleY)));
    const scaledCandidate: WidgetBoxLayout = {
      ...orig,
      width: orig.width ? Math.round(orig.width * gentleScale) : undefined,
      height: orig.height ? Math.round(orig.height * gentleScale) : undefined,
    };
    const nextSize = resolveWidgetSize(kind, scaledCandidate, safeW, safeH, shredderSkin);
    const effH = orig.collapsed ? 36 : nextSize.height;
    const srcEffH = orig.collapsed ? 36 : srcSize.height;

    const wasRight = orig.x + srcSize.width >= srcW - 84;
    const wasBottom = orig.y + srcEffH >= srcH - 84;

    let nx = wasRight ? safeW - nextSize.width - margin : Math.round(orig.x * scaleX);
    let ny = wasBottom
      ? safeH - effH - margin
      : Math.round(topSafe + Math.max(0, orig.y - topSafe) * scaleY);

    nx = Math.max(8, Math.min(safeW - nextSize.width - 8, nx));
    ny = Math.max(topSafe, Math.min(safeH - effH - 8, ny));
    return {
      x: nx,
      y: ny,
      width: nextSize.width,
      height: nextSize.height,
      collapsed: orig.collapsed,
    };
  };

  const newWidgetPos = adaptFloatingWidget("system", source.widgetPos);
  const newShredderPos = adaptFloatingWidget("shredder", source.shredderPos);
  const weatherBounds = getWidgetBounds("weather", safeW, safeH, shredderSkin);
  const sysEstH = newWidgetPos.collapsed ? 36 : newWidgetPos.height ?? 268;
  const shredEstH = newShredderPos.collapsed ? 36 : newShredderPos.height ?? 290;
  const fallbackWeather: WidgetBoxLayout = {
    x: safeW - weatherBounds.defaultW - margin,
    y: Math.max(topSafe + sysEstH + gap, Math.round((safeH - weatherBounds.defaultH) * 0.45)),
    width: weatherBounds.defaultW,
    height: weatherBounds.defaultH,
    collapsed: false,
  };
  const newWeatherPos = source.weatherPos
    ? adaptFloatingWidget("weather", source.weatherPos)
    : fallbackWeather;

  // Prevent SystemWidget and Shredder from overlapping on shorter laptop displays
  const sameColumn = Math.abs(newWidgetPos.x - newShredderPos.x) < widgetW - 24;
  if (sameColumn && newWidgetPos.y + sysEstH + gap > newShredderPos.y) {
    newWidgetPos.y = topSafe;
    const idealShredY = newWidgetPos.y + sysEstH + gap;
    newShredderPos.y = Math.max(
      topSafe + 42,
      Math.min(safeH - shredEstH - margin, idealShredY)
    );
  }

  return {
    viewport: { width: safeW, height: safeH },
    fences: adaptedFences,
    widgetPos: newWidgetPos,
    shredderPos: newShredderPos,
    weatherPos: newWeatherPos,
  };
}

export function assignItemsToFences(
  items: DesktopItem[],
  fences: FenceConfig[],
  overrides: Record<string, string>
): Record<string, DesktopItem[]> {
  const result: Record<string, DesktopItem[]> = {};
  for (const f of fences) {
    result[f.id] = [];
  }
  if (fences.length === 0) return result;

  const fallbackFenceId =
    fences.find((f) => f.categories.includes("other"))?.id ?? fences[fences.length - 1].id;

  for (const item of items) {
    const manualFence = overrides[item.id];
    if (manualFence && result[manualFence]) {
      result[manualFence].push(item);
      continue;
    }

    const matchedFence = fences.find((f) => f.categories.includes(item.category));
    const targetId = matchedFence ? matchedFence.id : fallbackFenceId;
    result[targetId].push(item);
  }

  return result;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "文件夹";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
