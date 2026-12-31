import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { DesktopDisplay, PersistedState, WidgetBoxLayout } from "../types";
import { isTauri } from "./api";
import { resolveWidgetSize, snap } from "./categorize";
import { collectPanelRects, solveMagneticMove, SYSTEM_WIDGET_ID, WEATHER_WIDGET_ID, SHREDDER_WIDGET_ID } from "./repulsion";
import { panelsOn, screenViewport, type Workspace } from "./workspace";

export type StartPanelDrag = (
  event: ReactPointerEvent<HTMLDivElement>, id: string,
  setDragging: (value: boolean) => void, onDelta?: (dx: number) => void
) => void;

type Preview = { x: number; y: number; width: number; height: number; title: string };

export function usePanelPreview() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let timeout = 0;
    const listener = getCurrentWebviewWindow().listen<Preview | null>("panel-preview", ({ payload }) => {
      const el = ref.current;
      if (!el) return;
      window.clearTimeout(timeout);
      el.hidden = !payload;
      if (!payload) return;
      el.textContent = payload.title;
      el.style.width = payload.width + "px";
      el.style.height = payload.height + "px";
      el.style.transform = "translate3d(" + payload.x + "px," + payload.y + "px,0)";
      // Also clear if the source display was physically disconnected mid-drag.
      timeout = window.setTimeout(() => { el.hidden = true; }, 5000);
    });
    return () => {
      window.clearTimeout(timeout);
      listener.then(stop => stop());
    };
  }, []);
  return ref;
}

const widgets = {
  [SYSTEM_WIDGET_ID]: { kind: "system", title: "系统概览与便签" },
  [WEATHER_WIDGET_ID]: { kind: "weather", title: "天气" },
  [SHREDDER_WIDGET_ID]: { kind: "shredder", title: "桌面碎纸机" },
} as const;

export function usePanelDrag(
  workspace: Workspace, source: DesktopDisplay, state: PersistedState,
  setLock: (value: boolean) => void, commit: (id: string, placement: Partial<WidgetBoxLayout>) => void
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
    const pointer = event.pointerId;
    header.setPointerCapture(pointer);
    setDragging(true);
    setLock(true);

    const { clientX: startX, clientY: startY } = event;
    const rect = el.getBoundingClientRect();
    const grabX = startX - rect.left;
    const grabY = startY - rect.top;
    const widget = widgets[id as keyof typeof widgets];
    const title = widget?.title ?? fence?.title ?? "桌面分区";
    const obstacles = new Map(workspace.active.map(screen => [
      screen, collectPanelRects({
        ...panelsOn(state, workspace, screen, screenViewport(screen)), measureLocal: screen === source,
      }),
    ]));
    let lastX = startX;
    let lastY = startY;
    let raf = 0;
    let moved = false;
    let previewLabel: string | null = null;
    let drop: (Preview & { screen: DesktopDisplay }) | null = null;

    function clearPreview() {
      if (previewLabel) void emitTo(previewLabel, "panel-preview", null);
      previewLabel = null;
    }

    const render = () => {
      raf = 0;
      // A captured pointer remains in source-client coordinates outside its window.
      // Windows uses physical pixels; macOS uses unified CG logical points.
      const srcScale = source.logicalCoords ? 1 : window.devicePixelRatio;
      const px = source.work.x + lastX * srcScale;
      const py = source.work.y + lastY * srcScale;
      const screen = workspace.active.find(({ work }) => px >= work.x && px < work.x + work.width &&
        py >= work.y && py < work.y + work.height);
      if (previewLabel && previewLabel !== screen?.label) clearPreview();
      if (!screen) {
        drop = null;
        el.style.opacity = "";
        el.style.translate = "";
        return;
      }
      const local = screen === source;
      const vp = screenViewport(screen);
      const size = widget ? resolveWidgetSize(widget.kind, { width: rect.width, height: rect.height, x: 0, y: 0, collapsed: false }, vp.width, vp.height, state.settings.shredderSkin) : rect;
      const width = Math.min(size.width, vp.width - 20);
      const height = rect.height <= 38 ? 36 : Math.min(size.height, vp.height - 20);
      const dstFactor = screen.logicalCoords ? 1 : 100 / screen.scalePercent;
      const x = snap((px - screen.work.x) * dstFactor - grabX, state.settings.snapToGrid);
      const y = snap((py - screen.work.y) * dstFactor - grabY, state.settings.snapToGrid);
      const solved = solveMagneticMove({
        activeId: id, width, height, desiredX: x, desiredY: y,
        curX: local ? rect.left : x, curY: local ? rect.top : y,
        obstacles: state.settings.preventOverlap ? obstacles.get(screen)! : [],
        viewportW: vp.width, viewportH: vp.height,
      });
      if (drop?.screen === screen && drop.x === solved.x && drop.y === solved.y) return;
      const preview = { x: solved.x, y: solved.y, width, height, title };
      drop = { ...preview, screen };
      el.style.opacity = local ? "" : "0";
      el.classList.toggle("repelled", solved.blockedByIds.length > 0);
      if (local) {
        el.style.translate = (solved.x - rect.left) + "px " + (solved.y - rect.top) + "px";
      } else {
        previewLabel = screen.label;
        void emitTo(screen.label!, "panel-preview", preview);
      }
    };

    const track = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
      moved = true;
      onDelta?.(e.clientX - lastX);
      lastX = e.clientX;
      lastY = e.clientY;
      if (!raf) raf = requestAnimationFrame(render);
    };
    const finish = (up?: PointerEvent) => {
      if (up && up.pointerId !== pointer) return;
      if (up) track(up);
      if (raf) cancelAnimationFrame(raf);
      if (up && moved) render();
      clearPreview();
      window.removeEventListener("pointermove", track);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("blur", abort);
      window.removeEventListener("keydown", onKey);
      header.removeEventListener("lostpointercapture", abort);
      header.removeEventListener("pointercancel", abort);
      if (header.hasPointerCapture(pointer)) header.releasePointerCapture(pointer);
      cancel.current = null;
      el.style.opacity = "";
      el.style.translate = "";
      el.classList.remove("repelled");
      setDragging(false);
      setLock(false);
      if (!up || !moved || !drop) return;
      if (drop.screen === source) {
        el.style.left = drop.x + "px";
        el.style.top = drop.y + "px";
      }
      commit(id, {
        x: drop.x, y: drop.y,
        displayId: drop.screen === workspace.home ? undefined : drop.screen.id,
        ...(fence && { width: drop.width, height: fence.collapsed ? fence.height : drop.height }),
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
