import type { FenceConfig, ShredderSkin, WidgetBoxLayout } from "../types";
import { resolveWidgetSize } from "./categorize";

export const SYSTEM_WIDGET_ID = "__system_widget__";
export const SHREDDER_WIDGET_ID = "__shredder__";
export const WEATHER_WIDGET_ID = "__weather_widget__";
export const QUICK_PILL_ID = "__quick_pill__";
export const REPULSION_GAP = 12;

export interface PanelRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
}

export interface MagneticMoveResult {
  x: number;
  y: number;
  blockedByIds: string[];
}

export interface MagneticResizeResult {
  width: number;
  height: number;
  blockedByIds: string[];
}

export interface SelfHealResult {
  fences: FenceConfig[];
  widgetPos: WidgetBoxLayout;
  shredderPos: WidgetBoxLayout;
  weatherPos: WidgetBoxLayout;
  changed: boolean;
}

function measureDomRect(selector: string): { x: number; y: number; width: number; height: number } | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height),
  };
}

function measurePanelHeight(panelId: string, fallback: number): number {
  const r = measureDomRect(`[data-panel-id="${panelId}"]`);
  // Ignore collapsed 36px height when transitioning to expanded
  return r && r.height > 56 ? r.height : fallback;
}

/** Collects all currently visible panels (plus centered QuickPill as a magnetic no-cover barrier) */
export function collectPanelRects(params: {
  measureLocal?: boolean;
  fences: FenceConfig[];
  widgetPos: WidgetBoxLayout;
  shredderPos: WidgetBoxLayout;
  weatherPos: WidgetBoxLayout;
  showSystemWidget: boolean;
  showShredder: boolean;
  showWeatherWidget: boolean;
  showQuickPill: boolean;
  shredderSkin?: ShredderSkin;
  viewportW: number;
  viewportH: number;
}): PanelRect[] {
  const {
    measureLocal = true,
    fences,
    widgetPos,
    shredderPos,
    weatherPos,
    showSystemWidget,
    showShredder,
    showWeatherWidget,
    showQuickPill,
    shredderSkin = "bunny_blue",
    viewportW,
    viewportH,
  } = params;

  const rects: PanelRect[] = fences.map((f) => ({
    id: f.id,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.collapsed ? 36 : f.height,
    locked: f.locked,
  }));

  if (showSystemWidget) {
    const sz = resolveWidgetSize("system", widgetPos, viewportW, viewportH, shredderSkin);
    rects.push({
      id: SYSTEM_WIDGET_ID,
      x: widgetPos.x,
      y: widgetPos.y,
      width: sz.width,
      height: widgetPos.collapsed ? 36 : measureLocal ? measurePanelHeight(SYSTEM_WIDGET_ID, sz.height) : sz.height,
      locked: false,
    });
  }

  if (showShredder) {
    const sz = resolveWidgetSize("shredder", shredderPos, viewportW, viewportH, shredderSkin);
    rects.push({
      id: SHREDDER_WIDGET_ID,
      x: shredderPos.x,
      y: shredderPos.y,
      width: sz.width,
      height: shredderPos.collapsed ? 36 : measureLocal ? measurePanelHeight(SHREDDER_WIDGET_ID, sz.height) : sz.height,
      locked: false,
    });
  }

  if (showWeatherWidget) {
    const sz = resolveWidgetSize("weather", weatherPos, viewportW, viewportH, shredderSkin);
    rects.push({
      id: WEATHER_WIDGET_ID,
      x: weatherPos.x,
      y: weatherPos.y,
      width: sz.width,
      height: weatherPos.collapsed ? 36 : measureLocal ? measurePanelHeight(WEATHER_WIDGET_ID, sz.height) : sz.height,
      locked: false,
    });
  }

  if (showQuickPill) {
    const domPill = measureLocal && measureDomRect(".quick-pill");
    if (domPill) {
      rects.push({
        id: QUICK_PILL_ID,
        ...domPill,
        locked: true,
      });
    } else {
      const pillW = Math.min(620, Math.max(420, viewportW * 0.44));
      rects.push({
        id: QUICK_PILL_ID,
        x: Math.round((viewportW - pillW) / 2),
        y: 14,
        width: Math.round(pillW),
        height: 42,
        locked: true,
      });
    }
  }

  return rects;
}

function overlapsWithGap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  b: PanelRect,
  gap: number
): boolean {
  return (
    ax < b.x + b.width + gap - 0.5 &&
    ax + aw + gap - 0.5 > b.x &&
    ay < b.y + b.height + gap - 0.5 &&
    ay + ah + gap - 0.5 > b.y
  );
}

function clampToViewport(
  x: number,
  y: number,
  w: number,
  h: number,
  vpW: number,
  vpH: number,
  margin = 10
): { x: number; y: number } {
  const maxX = Math.max(margin, vpW - w - margin);
  const maxY = Math.max(margin, vpH - h - margin);
  return {
    x: Math.max(margin, Math.min(maxX, x)),
    y: Math.max(margin, Math.min(maxY, y)),
  };
}

/**
 * Magnetic Barrier Solver for Dragging a Single Panel:
 * - Other panels NEVER move (0px displacement — like fixed repelling magnets).
 * - The dragged panel cannot pass into any other panel's 12px magnetic cushion;
 *   instead it stops cleanly at the border and glides smoothly along the edge or around corners.
 */
export function solveMagneticMove(params: {
  activeId: string;
  curX: number;
  curY: number;
  desiredX: number;
  desiredY: number;
  width: number;
  height: number;
  obstacles: PanelRect[];
  viewportW: number;
  viewportH: number;
  gap?: number;
}): MagneticMoveResult {
  const {
    activeId,
    curX,
    curY,
    desiredX,
    desiredY,
    width,
    height,
    obstacles,
    viewportW,
    viewportH,
    gap = REPULSION_GAP,
  } = params;

  const margin = 10;
  const others = obstacles.filter((o) => o.id !== activeId);
  const target = clampToViewport(desiredX, desiredY, width, height, viewportW, viewportH, margin);

  const findColliders = (tx: number, ty: number) =>
    others.filter((o) => overlapsWithGap(tx, ty, width, height, o, gap));

  const directHits = findColliders(target.x, target.y);
  if (directHits.length === 0) {
    return { x: Math.round(target.x), y: Math.round(target.y), blockedByIds: [] };
  }

  // Generate magnetic-border slide candidates around every colliding obstacle
  // (plus axis-locked slides from curX/curY so the dragged panel glides smoothly along edges)
  const rawCandidates: Array<{ x: number; y: number }> = [
    { x: target.x, y: curY },
    { x: curX, y: target.y },
    { x: curX, y: curY },
  ];

  // Expand candidate set for direct hits and potential secondary hits when sliding
  const candidateObstacles = new Map<string, PanelRect>();
  for (const h of directHits) candidateObstacles.set(h.id, h);

  const addBorderCandidates = (obs: PanelRect) => {
    const leftEdge = obs.x - width - gap;
    const rightEdge = obs.x + obs.width + gap;
    const topEdge = obs.y - height - gap;
    const bottomEdge = obs.y + obs.height + gap;

    // Slide cleanly along all 4 magnetic walls of `obs`
    rawCandidates.push(
      { x: leftEdge, y: target.y },
      { x: rightEdge, y: target.y },
      { x: target.x, y: topEdge },
      { x: target.x, y: bottomEdge },
      // Keep-current-axis variants for smooth resistance against a single wall
      { x: leftEdge, y: curY },
      { x: rightEdge, y: curY },
      { x: curX, y: topEdge },
      { x: curX, y: bottomEdge },
      // 4 outer corners of `obs` (for gliding smoothly around corners)
      { x: leftEdge, y: topEdge },
      { x: rightEdge, y: topEdge },
      { x: leftEdge, y: bottomEdge },
      { x: rightEdge, y: bottomEdge }
    );
  };

  for (const obs of directHits) {
    addBorderCandidates(obs);
  }

  // Check pairwise corner intersections when wedged between 2 obstacles (e.g. obstacle A's left edge + obstacle B's bottom edge)
  const hitList = Array.from(candidateObstacles.values());
  for (const c of [...rawCandidates]) {
    const cl = clampToViewport(c.x, c.y, width, height, viewportW, viewportH, margin);
    const secondary = findColliders(cl.x, cl.y);
    for (const s of secondary) {
      if (!candidateObstacles.has(s.id)) {
        candidateObstacles.set(s.id, s);
        hitList.push(s);
      }
    }
  }

  for (let i = 0; i < hitList.length; i++) {
    const a = hitList[i];
    const axVals = [a.x - width - gap, a.x + a.width + gap];
    const ayVals = [a.y - height - gap, a.y + a.height + gap];
    for (let j = i + 1; j < hitList.length; j++) {
      const b = hitList[j];
      const bxVals = [b.x - width - gap, b.x + b.width + gap];
      const byVals = [b.y - height - gap, b.y + b.height + gap];
      for (const ax of axVals) {
        for (const by of byVals) rawCandidates.push({ x: ax, y: by });
      }
      for (const bx of bxVals) {
        for (const ay of ayVals) rawCandidates.push({ x: bx, y: ay });
      }
    }
  }

  // Evaluate only strictly collision-free, in-bounds candidates
  let best: { x: number; y: number; score: number } | null = null;
  for (const raw of rawCandidates) {
    const c = clampToViewport(raw.x, raw.y, width, height, viewportW, viewportH, margin);
    if (findColliders(c.x, c.y).length > 0) continue;

    // Primary cost: distance to user's pointer target;
    // Secondary continuity bias (0.42): prevents snapping abruptly to the opposite side of an obstacle
    // while pushing against the near magnetic wall!
    const distToTarget = Math.hypot(c.x - target.x, c.y - target.y);
    const distToCurrent = Math.hypot(c.x - curX, c.y - curY);
    const score = distToTarget + distToCurrent * 0.42;

    if (!best || score < best.score) {
      best = { x: c.x, y: c.y, score };
    }
  }

  const blockedIds = directHits.map((h) => h.id);
  if (best) {
    return {
      x: Math.round(best.x),
      y: Math.round(best.y),
      blockedByIds: blockedIds,
    };
  }

  // Fallback: stay at current position (blocked cleanly by surrounding magnets)
  return {
    x: Math.round(curX),
    y: Math.round(curY),
    blockedByIds: blockedIds,
  };
}

/**
 * Magnetic Barrier Solver for Resizing any Panel (bottom-right handle):
 * - Enforces per-widget min/max bounds (and optional locked aspect ratio to prevent distortion).
 * - Stationary panels NEVER move.
 * - Expanding right or downward stops cleanly 12px before touching any neighboring panel.
 */
export function solveMagneticResize(params: {
  activeId: string;
  x: number;
  y: number;
  curW: number;
  curH: number;
  desiredW: number;
  desiredH: number;
  obstacles: PanelRect[];
  viewportW: number;
  viewportH: number;
  minW?: number;
  maxW?: number;
  minH?: number;
  maxH?: number;
  aspectRatio?: number;
  gap?: number;
}): MagneticResizeResult {
  const {
    activeId,
    x,
    y,
    curW,
    curH,
    desiredW,
    desiredH,
    obstacles,
    viewportW,
    viewportH,
    minW = 220,
    maxW = 780,
    minH = 120,
    maxH = 760,
    aspectRatio,
    gap = REPULSION_GAP,
  } = params;

  const others = obstacles.filter((o) => o.id !== activeId);
  const vpMaxW = Math.max(minW, Math.min(maxW, viewportW - x - 10));
  const vpMaxH = Math.max(minH, Math.min(maxH, viewportH - y - 10));

  let nextW = Math.max(minW, Math.min(vpMaxW, desiredW));
  let nextH = aspectRatio
    ? nextW / aspectRatio
    : Math.max(minH, Math.min(vpMaxH, desiredH));

  if (aspectRatio) {
    if (nextH > vpMaxH) {
      nextH = vpMaxH;
      nextW = Math.max(minW, Math.min(vpMaxW, nextH * aspectRatio));
      nextH = nextW / aspectRatio;
    } else if (nextH < minH) {
      nextH = minH;
      nextW = Math.max(minW, Math.min(vpMaxW, nextH * aspectRatio));
      nextH = nextW / aspectRatio;
    }
  }

  const blocked = new Set<string>();

  // Clamp width against obstacles whose vertical band overlaps our target height
  for (const o of others) {
    const yOverlaps = y < o.y + o.height + gap - 0.5 && y + Math.max(curH, nextH) + gap - 0.5 > o.y;
    if (yOverlaps && o.x >= x + curW - 4 && x + nextW + gap > o.x) {
      const limitW = Math.max(minW, o.x - gap - x);
      if (nextW > limitW) {
        nextW = limitW;
        blocked.add(o.id);
      }
    }
  }

  if (aspectRatio) {
    nextH = nextW / aspectRatio;
  }

  // Clamp height against obstacles whose horizontal band overlaps our clamped width
  for (const o of others) {
    const xOverlaps = x < o.x + o.width + gap - 0.5 && x + nextW + gap - 0.5 > o.x;
    if (xOverlaps && o.y >= y + curH - 4 && y + nextH + gap > o.y) {
      const limitH = Math.max(minH, o.y - gap - y);
      if (nextH > limitH) {
        nextH = limitH;
        blocked.add(o.id);
      }
    }
  }

  if (aspectRatio) {
    nextW = Math.max(minW, Math.min(nextW, nextH * aspectRatio));
    nextH = nextW / aspectRatio;
  }

  // Final safety check for diagonal corner entry
  for (const o of others) {
    if (overlapsWithGap(x, y, nextW, nextH, o, gap)) {
      const limitW = Math.max(minW, o.x - gap - x);
      const limitH = Math.max(minH, o.y - gap - y);
      if (aspectRatio) {
        const capW = Math.min(
          o.x > x ? limitW : nextW,
          o.y > y ? limitH * aspectRatio : nextW
        );
        nextW = Math.max(minW, Math.min(nextW, capW));
        nextH = nextW / aspectRatio;
      } else if (Math.abs(nextW - limitW) < Math.abs(nextH - limitH) && o.x > x) {
        nextW = Math.min(nextW, limitW);
      } else if (o.y > y) {
        nextH = Math.min(nextH, limitH);
      }
      blocked.add(o.id);
    }
  }

  return {
    width: Math.round(nextW),
    height: Math.round(nextH),
    blockedByIds: Array.from(blocked),
  };
}

/**
 * Self-Heal Pass for Initial Startup / Screen Switch / Expanding Collapsed Panels:
 * - Resolves ANY pre-existing overlaps (including between locked fences like stacked left-column panels
 *   whose combined height exceeds a smaller laptop screen!) cleanly by:
 *   1. Checking vertically stacked fence columns: if their combined height exceeds the viewport,
 *      proportionally trims heights (min 96px) so ALL fences sit neatly with 12px gaps and ZERO overlap!
 *   2. For any remaining colliding unlocked panel (or newly expanded panel `focusId`),
 *      relocates ONLY that colliding panel to the nearest non-overlapping spot without scattering others.
 */
export function resolveStaticOverlaps(params: {
  fences: FenceConfig[];
  widgetPos: WidgetBoxLayout;
  shredderPos: WidgetBoxLayout;
  weatherPos: WidgetBoxLayout;
  showSystemWidget: boolean;
  showShredder: boolean;
  showWeatherWidget: boolean;
  showQuickPill: boolean;
  shredderSkin?: ShredderSkin;
  viewportW: number;
  viewportH: number;
  focusId?: string | null;
  gap?: number;
}): SelfHealResult {
  const {
    fences,
    widgetPos,
    shredderPos,
    weatherPos,
    showSystemWidget,
    showShredder,
    showWeatherWidget,
    showQuickPill,
    shredderSkin = "bunny_blue",
    viewportW,
    viewportH,
    focusId = null,
    gap = REPULSION_GAP,
  } = params;

  const vpW = Math.max(640, viewportW);
  const vpH = Math.max(480, viewportH);
  const margin = 12;

  const nextFences = fences.map((f) => ({ ...f }));
  const nextWidget = { ...widgetPos };
  const nextShredder = { ...shredderPos };
  const nextWeather = { ...weatherPos };
  let changed = false;

  // Step 1: Fix vertical column stacks of fences that overlap or exceed viewport height (even if locked!)
  const visited = new Set<string>();
  for (const seed of nextFences) {
    if (visited.has(seed.id)) continue;
    const colGroup = nextFences
      .filter((other) => {
        const overlapX =
          Math.min(seed.x + seed.width, other.x + other.width) - Math.max(seed.x, other.x);
        return overlapX > Math.min(seed.width, other.width) * 0.35;
      })
      .sort((a, b) => a.y - b.y);

    colGroup.forEach((g) => visited.add(g.id));
    if (colGroup.length <= 1) continue;

    let colHasOverlap = false;
    for (let i = 0; i < colGroup.length; i++) {
      const cur = colGroup[i];
      const curH = cur.collapsed ? 36 : cur.height;
      if (cur.y + curH > vpH - margin + 1) colHasOverlap = true;
      if (i > 0) {
        const prev = colGroup[i - 1];
        const prevH = prev.collapsed ? 36 : prev.height;
        if (prev.y + prevH + gap - 1 > cur.y) colHasOverlap = true;
      }
    }

    if (colHasOverlap) {
      // Determine clean top Y for this column (if it's on the far left/right outside centered QuickPill,
      // it can safely start at y = 16 for extra breathing room; if centered under QuickPill, start at y = 64!)
      const pillRect = showQuickPill
        ? measureDomRect(".quick-pill") ?? {
            x: Math.round((vpW - Math.min(620, vpW * 0.44)) / 2),
            y: 14,
            width: Math.round(Math.min(620, vpW * 0.44)),
            height: 42,
          }
        : null;

      const underPill =
        pillRect !== null &&
        colGroup.some(
          (f) => f.x < pillRect.x + pillRect.width + gap && f.x + f.width + gap > pillRect.x
        );

      const colTop = underPill ? 66 : Math.min(colGroup[0].y, 20);
      const safeTop = Math.max(14, colTop);
      const availH = Math.max(240, vpH - safeTop - margin);
      const collapsedCount = colGroup.filter((c) => c.collapsed).length;
      const expanded = colGroup.filter((c) => !c.collapsed);
      const totalGaps = (colGroup.length - 1) * gap;
      const totalExpandedH = expanded.reduce((acc, c) => acc + c.height, 0);
      const budgetH = Math.max(expanded.length * 96, availH - collapsedCount * 36 - totalGaps);

      // Only shrink heights if the column literally doesn't fit in `availH`; otherwise just separate gaps cleanly!
      const needShrink = totalExpandedH > budgetH;

      let cursorY = safeTop;
      for (const item of colGroup) {
        if (item.y !== Math.round(cursorY)) {
          item.y = Math.round(cursorY);
          changed = true;
        }
        if (!item.collapsed) {
          if (needShrink) {
            const nextH = Math.max(
              96,
              Math.floor((item.height / Math.max(1, totalExpandedH)) * budgetH)
            );
            if (item.height !== nextH) {
              item.height = nextH;
              changed = true;
            }
          }
          cursorY += item.height + gap;
        } else {
          cursorY += 36 + gap;
        }
      }

      // Final bottom clamp on last expanded panel in the column
      const last = colGroup[colGroup.length - 1];
      if (!last.collapsed && last.y + last.height > vpH - margin) {
        last.height = Math.max(96, vpH - margin - last.y);
        changed = true;
      }
    }
  }

  // Step 2: Resolve any remaining overlap (e.g., focusId just expanded, or Shredder/SystemWidget overlap)
  // using magnetic boundary placement so stationary panels stay put!
  const buildAllRects = () =>
    collectPanelRects({
      fences: nextFences,
      widgetPos: nextWidget,
      shredderPos: nextShredder,
      weatherPos: nextWeather,
      showSystemWidget,
      showShredder,
      showWeatherWidget,
      showQuickPill,
      shredderSkin,
      viewportW: vpW,
      viewportH: vpH,
    });

  const relocateIfOverlapping = (panelId: string) => {
    const all = buildAllRects();
    const me = all.find((r) => r.id === panelId);
    if (!me) return;
    const others = all.filter((r) => r.id !== panelId);
    const hits = others.filter((o) => overlapsWithGap(me.x, me.y, me.width, me.height, o, gap));
    if (hits.length === 0) return;

    const solved = solveMagneticMove({
      activeId: panelId,
      curX: me.x,
      curY: me.y,
      desiredX: me.x,
      desiredY: me.y,
      width: me.width,
      height: me.height,
      obstacles: all,
      viewportW: vpW,
      viewportH: vpH,
      gap,
    });

    if (solved.x !== me.x || solved.y !== me.y) {
      changed = true;
      if (panelId === SYSTEM_WIDGET_ID) {
        nextWidget.x = solved.x;
        nextWidget.y = solved.y;
      } else if (panelId === SHREDDER_WIDGET_ID) {
        nextShredder.x = solved.x;
        nextShredder.y = solved.y;
      } else if (panelId === WEATHER_WIDGET_ID) {
        nextWeather.x = solved.x;
        nextWeather.y = solved.y;
      } else {
        const f = nextFences.find((item) => item.id === panelId);
        if (f) {
          f.x = solved.x;
          f.y = solved.y;
        }
      }
    }
  };

  if (focusId) {
    relocateIfOverlapping(focusId);
  }
  if (showWeatherWidget) relocateIfOverlapping(WEATHER_WIDGET_ID);
  if (showShredder) relocateIfOverlapping(SHREDDER_WIDGET_ID);
  if (showSystemWidget) relocateIfOverlapping(SYSTEM_WIDGET_ID);
  for (const f of nextFences) {
    if (f.id !== focusId) relocateIfOverlapping(f.id);
  }

  return {
    fences: nextFences,
    widgetPos: nextWidget,
    shredderPos: nextShredder,
    weatherPos: nextWeather,
    changed,
  };
}
