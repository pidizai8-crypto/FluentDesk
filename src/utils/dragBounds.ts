import { snap } from "./categorize";
import { REPULSION_GAP, type PanelRect } from "./repulsion";

export type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };

const MARGIN = 10;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// A panel's top-left corner must remain outside each expanded obstacle.
// Split the work area into legal rectangles once at grab time, including
// zero-width lanes where the panel fits with exactly 12px on both sides.
export function createDragBounds(
  viewportW: number, viewportH: number, width: number, height: number, obstacles: PanelRect[]
) {
  const maxX = Math.max(MARGIN, Math.floor(viewportW - width - MARGIN));
  const maxY = Math.max(MARGIN, Math.floor(viewportH - height - MARGIN));
  const forbidden = obstacles.map(o => ({
    left: Math.floor(o.x - width - REPULSION_GAP),
    right: Math.ceil(o.x + o.width + REPULSION_GAP),
    top: Math.floor(o.y - height - REPULSION_GAP),
    bottom: Math.ceil(o.y + o.height + REPULSION_GAP),
  })).filter(r => r.left < maxX && r.right > MARGIN && r.top < maxY && r.bottom > MARGIN)
    .sort((a, b) => a.top - b.top);
  const cuts = new Set([MARGIN, maxX]);
  for (const r of forbidden) {
    if (r.left > MARGIN && r.left < maxX) cuts.add(r.left);
    if (r.right > MARGIN && r.right < maxX) cuts.add(r.right);
  }
  const xs = Array.from(cuts).sort((a, b) => a - b);
  const legal: Box[] = [];
  function addStrip(left: number, right: number) {
    let top = MARGIN;
    for (const r of forbidden) {
      if (left >= r.right || right <= r.left) continue;
      if (r.top >= top) legal.push({ left, right, top, bottom: r.top });
      top = Math.max(top, r.bottom);
      if (top > maxY) return;
    }
    legal.push({ left, right, top, bottom: maxY });
  }
  for (let i = 0; i < xs.length; i++) {
    addStrip(xs[i], xs[i]);
    if (i > 0) addStrip(xs[i - 1], xs[i]);
  }

  function project(x: number, y: number, previous: Point | null): Point | null {
    if (!legal.length) return null;
    const tx = clamp(x, MARGIN, maxX);
    const ty = clamp(y, MARGIN, maxY);
    if (!forbidden.some(r => tx > r.left && tx < r.right && ty > r.top && ty < r.bottom)) {
      return { x: tx, y: ty };
    }
    let best = Infinity;
    let bx = 0, by = 0;
    for (const r of legal) {
      const px = clamp(tx, r.left, r.right);
      const py = clamp(ty, r.top, r.bottom);
      const distance = (tx - px) ** 2 + (ty - py) ** 2;
      if (distance >= best) continue;
      // Small continuity bias at corners. Unlike a bias toward the original
      // grab location this does not pull a moving panel back across the desk.
      const continuity = previous ? (px - previous.x) ** 2 + (py - previous.y) ** 2 : 0;
      const score = distance + Math.min(3600, continuity * 0.16);
      if (score < best) {
        best = score;
        bx = px;
        by = py;
      }
    }
    return { x: bx, y: by };
  }

  function landing(x: number, y: number, grid: boolean, previous: Point | null): Point | null {
    const point = project(x, y, previous);
    if (!point) return null;
    const sx = point.x !== x || point.x === MARGIN || point.x === maxX ? Math.round(point.x) : snap(x, grid);
    const sy = point.y !== y || point.y === MARGIN || point.y === maxY ? Math.round(point.y) : snap(y, grid);
    const end = project(sx, sy, point)!;
    // Do not switch to a distant lane just because a grid point is obstructed.
    if (Math.abs(end.x - point.x) > 12 || Math.abs(end.y - point.y) > 12) {
      return { x: Math.round(point.x), y: Math.round(point.y) };
    }
    return end;
  }

  return { project, landing };
}

// Compress the gap visually, without crossing another panel or saving overshoot.
export function resistance(distance: number) {
  // Keep even a hard push inside both the 10px screen margin and 12px gap.
  const travel = Math.min(MARGIN, REPULSION_GAP) - 0.5;
  return travel * distance / (travel + Math.abs(distance));
}
