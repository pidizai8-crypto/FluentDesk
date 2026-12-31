import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { DesktopDisplay, PersistedState, WidgetBoxLayout } from "../types";
import { isTauri } from "./api";
import { resolveWidgetSize } from "./categorize";
import { createDragBounds, resistance, type Point } from "./dragBounds";
import { collectPanelRects, SYSTEM_WIDGET_ID, WEATHER_WIDGET_ID, SHREDDER_WIDGET_ID } from "./repulsion";
import { panelsOn, screenViewport, type Workspace } from "./workspace";

export type StartPanelDrag = (
  event: ReactPointerEvent<HTMLDivElement>, id: string,
  setDragging: (value: boolean) => void, onDelta?: (dx: number) => void
) => void;

type Preview = Point & {
  id: string; width: number; height: number; title: string; landing?: Point;
};

const widgets = {
  [SYSTEM_WIDGET_ID]: { kind: "system", title: "系统概览与便签" },
  [WEATHER_WIDGET_ID]: { kind: "weather", title: "天气" },
  [SHREDDER_WIDGET_ID]: { kind: "shredder", title: "桌面碎纸机" },
} as const;

const settling = new WeakMap<HTMLElement, Animation>();
const translation = (x: number, y: number) => x + "px " + y + "px";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// One spring curve for local drops and cross-display arrivals. Start at rest,
// overshoot by about 31%, then decay to the exact saved coordinates.
const spring = Array.from({ length: 37 }, (_, i) => {
  const t = i / 36;
  return i === 36 ? 0 : Math.exp(-5.2 * t) * (Math.cos(14 * t) + (5.2 / 14) * Math.sin(14 * t));
});

function rebound(el: HTMLElement, from: Point, to: Point) {
  settling.get(el)?.cancel();
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  if (reducedMotion() || Math.abs(dx) + Math.abs(dy) < 0.25 || !el.animate) return;
  const frames = spring.map(k => ({ translate: translation(dx * k, dy * k) }));
  const animation = el.animate(frames, { duration: 345, easing: "linear" });
  settling.set(el, animation);
  const clear = () => {
    if (settling.get(el) === animation) settling.delete(el);
  };
  animation.onfinish = clear;
  animation.oncancel = clear;
}

// Hit testing and wallpaper crops use the real layout, even during the
// temporary visual offset of a settling panel.
export function layoutRect(el: HTMLElement) {
  const panel = el.classList.contains("panel-glass") ? el.parentElement : el;
  if (panel && settling.has(panel)) {
    const left = panel.offsetLeft + (panel === el ? 0 : panel.clientLeft + el.offsetLeft);
    const top = panel.offsetTop + (panel === el ? 0 : panel.clientTop + el.offsetTop);
    return new DOMRect(left, top, el.offsetWidth, el.offsetHeight);
  }
  return el.getBoundingClientRect();
}

// Keep at most one in-flight IPC call and one latest position per screen.
// Slow consumers never have to replay an entire drag.
function previewSender() {
  const pending = new Map<string, Preview | null>();
  const sending = new Set<string>();
  return async (label: string, payload: Preview | null) => {
    pending.set(label, payload);
    if (sending.has(label)) return;
    sending.add(label);
    try {
      while (pending.has(label)) {
        const latest = pending.get(label);
        pending.delete(label);
        await emitTo(label, "panel-preview", latest);
      }
    } catch {
      // The target can disappear when a display disconnects mid-drag.
      pending.delete(label);
    } finally {
      sending.delete(label);
    }
  };
}

export function usePanelPreview() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let timeout = 0;
    let frame = 0;
    let next: Preview | null = null;
    const hide = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      next = null;
      if (ref.current) ref.current.hidden = true;
    };
    const paint = () => {
      frame = 0;
      const el = ref.current;
      if (!el || !next) return;
      const { id, title, width, height, x, y, landing } = next;
      if (landing) {
        // Keep the preview until the receiving webview has mounted the panel.
        const panel = Array.from(document.querySelectorAll<HTMLElement>("[data-panel-id]"))
          .find(p => p.dataset.panelId === id);
        if (panel) {
          rebound(panel, next, landing);
          hide();
          return;
        }
        frame = requestAnimationFrame(paint);
      }
      if (el.hidden || el.dataset.panel !== id) {
        el.dataset.panel = id;
        el.textContent = title;
        el.style.width = width + "px";
        el.style.height = height + "px";
        el.hidden = false;
      }
      el.style.translate = translation(x, y);
    };
    const listener = getCurrentWebviewWindow().listen<Preview | null>("panel-preview", ({ payload }) => {
      window.clearTimeout(timeout);
      if (!payload) return hide();
      next = payload;
      if (!frame) frame = requestAnimationFrame(paint);
      timeout = window.setTimeout(hide, payload.landing ? 1200 : 8000);
    });
    return () => {
      window.clearTimeout(timeout);
      hide();
      listener.then(stop => stop());
    };
  }, []);
  return ref;
}

export function usePanelDrag(
  workspace: Workspace, source: DesktopDisplay, state: PersistedState,
  setLock: (value: boolean) => void, commit: (id: string, placement: Partial<WidgetBoxLayout>) => void,
  noSpace: () => void
): StartPanelDrag {
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), [workspace]);

  return (event, id, setDragging, onDelta) => {
    if (event.button !== 0 || !event.isPrimary || (event.target as HTMLElement).closest("button")) return;
    const fence = state.fences.find(f => f.id === id);
    if (fence?.locked) return;
    const header = event.currentTarget;
    const el = header.closest<HTMLElement>("[data-panel-id]");
    if (!el) return;
    event.preventDefault();
    event.stopPropagation();
    cancel.current?.();
    settling.get(el)?.cancel();
    const pointer = event.pointerId;
    header.setPointerCapture(pointer);
    const rect = el.getBoundingClientRect();
    const { clientX: startX, clientY: startY } = event;
    const grabX = startX - rect.left;
    const grabY = startY - rect.top;
    const widget = widgets[id as keyof typeof widgets];
    const title = widget?.title ?? fence?.title ?? "桌面分区";
    const { preventOverlap, snapToGrid, shredderSkin } = state.settings;
    const sourceScale = source.logicalCoords ? 1 : window.devicePixelRatio || 1;
    const reduce = reducedMotion();
    const send = previewSender();

    const targets = workspace.active.map(screen => {
      const local = screen === source;
      const vp = screenViewport(screen);
      const size = widget ? resolveWidgetSize(widget.kind, {
        width: rect.width, height: rect.height, x: 0, y: 0, collapsed: false,
      }, vp.width, vp.height, shredderSkin) : rect;
      const width = Math.min(size.width, vp.width - 20);
      const height = rect.height <= 38 ? 36 : Math.min(size.height, vp.height - 20);
      const obstacles = preventOverlap ? collectPanelRects({
        ...panelsOn(state, workspace, screen, vp), measureLocal: local,
      }).filter(o => o.id !== id) : [];
      return {
        screen, local, width, height, scale: screen.logicalCoords ? 1 : 100 / screen.scalePercent,
        bounds: createDragBounds(vp.width, vp.height, width, height, obstacles),
      };
    });

    let target = targets.find(t => t.local)!;
    let previous: Point | null = { x: rect.left, y: rect.top };
    let lastX = startX, lastY = startY;
    let desiredX = rect.left, desiredY = rect.top;
    let raf = 0;
    let moved = false;
    let impactX = 0, impactY = 0;
    let wasBlockedX = false, wasBlockedY = false;
    let preview: Preview | null = null;
    const clearRemote = () => {
      if (!target.local) void send(target.screen.label!, null);
    };

    const render = (now: number, final = false) => {
      raf = 0;
      const px = source.work.x + lastX * sourceScale;
      const py = source.work.y + lastY * sourceScale;
      // Keep the last valid screen at taskbar edges and gaps between monitors.
      const next = targets.find(({ screen: { work } }) =>
        px >= work.x && px < work.x + work.width && py >= work.y && py < work.y + work.height) ?? target;
      if (target !== next) {
        clearRemote();
        target = next;
        preview = previous = null;
        wasBlockedX = wasBlockedY = false;
      }
      const { screen, bounds, width, height, scale, local } = target;
      desiredX = (px - screen.work.x) * scale - grabX;
      desiredY = (py - screen.work.y) * scale - grabY;
      const point = bounds.project(desiredX, desiredY, previous);
      if (!point) {
        el.style.opacity = "";
        el.style.translate = "";
        el.classList.add("repelled");
        return;
      }
      previous = point;
      const dx = desiredX - point.x;
      const dy = desiredY - point.y;
      if (dx && !wasBlockedX) impactX = now;
      if (dy && !wasBlockedY) impactY = now;
      wasBlockedX = !!dx;
      wasBlockedY = !!dy;
      // Compress some of the empty gap and yield once on contact. Keep the
      // free axis under the cursor even if the other axis is fully blocked.
      const soften = (distance: number, impact: number) => {
        if (!distance || reduce) return 0;
        const t = Math.max(0, now - impact) / 180;
        const push = resistance(distance);
        if (t >= 1) return push;
        if (!final && !raf) raf = requestAnimationFrame(render);
        return push * (1 - 0.88 * Math.sin(Math.PI * t) ** 2);
      };
      const x = point.x + soften(dx, impactX);
      const y = point.y + soften(dy, impactY);
      if (preview?.x === x && preview.y === y) return;
      preview = { id, x, y, width, height, title };
      el.style.opacity = local ? "" : "0";
      el.classList.toggle("repelled", !!dx || !!dy);
      if (local) el.style.translate = translation(x - rect.left, y - rect.top);
      else if (!final) void send(screen.label!, preview);
    };

    const track = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      if (!moved) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
        moved = true;
        setDragging(true);
        setLock(true);
      }
      onDelta?.(e.clientX - lastX);
      lastX = e.clientX;
      lastY = e.clientY;
      if (!raf) raf = requestAnimationFrame(render);
    };
    const finish = (up?: PointerEvent) => {
      if (up && up.pointerId !== pointer) return;
      if (up) track(up);
      if (raf) cancelAnimationFrame(raf);
      if (up && moved) render(performance.now(), true);
      window.removeEventListener("pointermove", track);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("blur", abort);
      window.removeEventListener("keydown", onKey);
      header.removeEventListener("lostpointercapture", abort);
      header.removeEventListener("pointercancel", abort);
      if (header.hasPointerCapture(pointer)) header.releasePointerCapture(pointer);
      cancel.current = null;
      if (!moved) return;
      el.style.opacity = "";
      el.style.translate = "";
      el.classList.remove("repelled");
      setDragging(false);
      setLock(false);
      if (!up) {
        clearRemote();
        return;
      }
      const landing = target.bounds.landing(desiredX, desiredY, snapToGrid, previous);
      if (!landing || !preview) {
        clearRemote();
        noSpace();
        return;
      }
      if (target.local) {
        el.style.left = landing.x + "px";
        el.style.top = landing.y + "px";
        rebound(el, preview, landing);
      } else {
        void send(target.screen.label!, { ...preview, landing });
      }
      commit(id, {
        ...landing,
        displayId: target.screen === workspace.home ? undefined : target.screen.id,
        ...(fence && { width: target.width, height: fence.collapsed ? fence.height : target.height }),
      });
    };
    const abort = () => finish();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") abort(); };
    cancel.current = abort;
    window.addEventListener("pointermove", track);
    window.addEventListener("pointerup", finish);
    window.addEventListener("blur", abort);
    window.addEventListener("keydown", onKey);
    header.addEventListener("lostpointercapture", abort);
    header.addEventListener("pointercancel", abort);
  };
}
