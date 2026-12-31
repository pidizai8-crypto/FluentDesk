import type {
  DesktopDisplay, DisplayStatus, FenceConfig, PersistedState, ResolutionLayoutProfile,
  SharedChanges, ViewportSize, WidgetBoxLayout,
} from "../types";
import { adaptLayoutToViewport, createInitialState, getViewportKey, inferSourceViewport, resolveWidgetSize } from "./categorize";
import { SHREDDER_WIDGET_ID, SYSTEM_WIDGET_ID, WEATHER_WIDGET_ID, resolveStaticOverlaps } from "./repulsion";

export const widgetKeys = {
  [SYSTEM_WIDGET_ID]: "widgetPos",
  [SHREDDER_WIDGET_ID]: "shredderPos",
  [WEATHER_WIDGET_ID]: "weatherPos",
} as const;

export function screenViewport(screen: DesktopDisplay): ViewportSize {
  if (screen.logicalCoords) {
    return {
      width: Math.round(screen.work.width),
      height: Math.round(screen.work.height),
    };
  }
  return {
    width: Math.round(screen.work.width * 100 / screen.scalePercent),
    height: Math.round(screen.work.height * 100 / screen.scalePercent),
  };
}

export function createWorkspace(status: DisplayStatus) {
  const active = status.screens.filter((s) => s.label);
  const home = active.find((s) => s.primary) ?? active[0];
  const owner = (panel: { displayId?: string }) =>
    active.find((s) => s.id === panel.displayId) ?? home;
  return { active, home, owner };
}

export type Workspace = ReturnType<typeof createWorkspace>;

function fit<T extends WidgetBoxLayout>(box: T, vp: ViewportSize, width: number, height: number): T {
  const w = Math.min(width, vp.width - 20);
  const h = Math.min(height, vp.height - 20);
  const x = Math.max(10, Math.min(box.x, vp.width - w - 10));
  const y = Math.max(10, Math.min(box.y, vp.height - (box.collapsed ? 36 : h) - 10));
  if (x === box.x && y === box.y && w === box.width && h === box.height) return box;
  return { ...box, x, y, width: w, height: h };
}

// Project a single logical layout onto one work area. The full fence list stays
// available to file categorization, even when this screen has no fences at all.
export function panelsOn(state: PersistedState, workspace: Workspace, screen: DesktopDisplay, vp: ViewportSize) {
  const here = (panel: WidgetBoxLayout) => workspace.owner(panel) === screen;
  const { settings } = state;
  const widget = (kind: "system" | "shredder" | "weather", box: WidgetBoxLayout) => {
    const size = resolveWidgetSize(kind, box, vp.width, vp.height, settings.shredderSkin);
    return fit(box, vp, size.width, size.height);
  };
  return {
    fences: state.fences.filter(here).map(f => fit(f, vp, f.width, f.height)),
    widgetPos: widget("system", state.widgetPos),
    shredderPos: widget("shredder", state.shredderPos),
    weatherPos: widget("weather", state.weatherPos),
    showSystemWidget: settings.showSystemWidget && here(state.widgetPos),
    showShredder: settings.showShredder && here(state.shredderPos),
    showWeatherWidget: settings.showWeatherWidget && here(state.weatherPos),
    showQuickPill: settings.showQuickPill,
    shredderSkin: settings.shredderSkin,
    viewportW: vp.width,
    viewportH: vp.height,
  };
}

export function healScreen(state: PersistedState, workspace: Workspace, screen: DesktopDisplay, vp: ViewportSize, focusId?: string | null) {
  if (!state.settings.preventOverlap) return state;
  const panels = panelsOn(state, workspace, screen, vp);
  if (!panels.fences.length && !panels.showSystemWidget && !panels.showShredder && !panels.showWeatherWidget) return state;
  const result = resolveStaticOverlaps({ ...panels, focusId });
  if (!result.changed) return state;
  return {
    ...state,
    fences: state.fences.map(f => result.fences.find(next => next.id === f.id) ?? f),
    widgetPos: panels.showSystemWidget ? result.widgetPos : state.widgetPos,
    shredderPos: panels.showShredder ? result.shredderPos : state.shredderPos,
    weatherPos: panels.showWeatherWidget ? result.weatherPos : state.weatherPos,
  };
}

export function movePanel(state: PersistedState, id: string, patch: Partial<WidgetBoxLayout>): PersistedState {
  const key = widgetKeys[id as keyof typeof widgetKeys];
  if (key) return { ...state, [key]: { ...state[key], ...patch } };
  return { ...state, fences: state.fences.map(f => f.id === id ? { ...f, ...patch } : f) };
}

// Resolution profiles describe the home screen only. A change of DPI on one
// screen cannot recreate or rescale a panel that belongs to another screen.
export function adaptHome(state: PersistedState, vp: ViewportSize, force = false): PersistedState {
  const from = state.layoutViewport ?? vp;
  const fromKey = getViewportKey(from.width, from.height);
  const toKey = getViewportKey(vp.width, vp.height);
  if (!force && fromKey === toKey) return state;
  const outgoing: ResolutionLayoutProfile = {
    viewport: from, fences: state.fences, widgetPos: state.widgetPos,
    shredderPos: state.shredderPos, weatherPos: state.weatherPos,
  };
  const profiles = { ...state.resolutionLayouts, [fromKey]: outgoing };
  const existing = profiles[toKey];
  const source = existing ?? outgoing;
  const adapted = adaptLayoutToViewport(
    { ...source, fences: source.fences.filter(f => !f.displayId) },
    vp.width, vp.height, state.settings.snapToGrid, state.settings.shredderSkin
  );
  const fences = state.fences.map(f => {
    if (f.displayId) return f;
    const next = adapted.fences.find(item => item.id === f.id);
    if (!next) return fit(f, vp, f.width, f.height);
    return { ...f, x: next.x, y: next.y, width: next.width, height: next.height };
  });
  return {
    ...state, layoutViewport: vp, resolutionLayouts: profiles, fences,
    widgetPos: state.widgetPos.displayId ? state.widgetPos : adapted.widgetPos,
    shredderPos: state.shredderPos.displayId ? state.shredderPos : adapted.shredderPos,
    weatherPos: state.weatherPos.displayId ? state.weatherPos : adapted.weatherPos ?? state.weatherPos,
  };
}

export function hydrateWorkspace(saved: PersistedState | null, vp: ViewportSize) {
  const defaults = createInitialState(vp.width, vp.height);
  if (!saved?.settings || !saved.fences) return { ...defaults, version: 3 };
  const state = {
    ...defaults, ...saved, version: 3,
    settings: { ...defaults.settings, ...saved.settings },
    layoutViewport: saved.layoutViewport ?? inferSourceViewport(
      saved.fences, saved.widgetPos ?? defaults.widgetPos, saved.shredderPos ?? defaults.shredderPos, vp.width, vp.height
    ),
  };
  return adaptHome(state, vp);
}

export function mergeChanges(state: PersistedState, changes: SharedChanges): PersistedState {
  const { panels, removed, settings, ...rest } = changes;
  let fences = state.fences;
  if (removed?.length) fences = fences.filter(f => !removed.includes(f.id));
  if (panels?.length) {
    const updated = new Map(panels.map(f => [f.id, f]));
    fences = fences.map(f => updated.get(f.id) ?? f);
    for (const f of panels) if (!fences.some(current => current.id === f.id)) fences.push(f);
  }
  return { ...state, ...rest, fences, settings: settings ? { ...state.settings, ...settings } : state.settings };
}

export function workspaceChanges(before: PersistedState, after: PersistedState): SharedChanges {
  const changes: SharedChanges = {};
  if (before.settings !== after.settings) {
    const fields = Object.entries(after.settings).filter(([key, value]) =>
      value !== before.settings[key as keyof typeof before.settings]);
    if (fields.length) changes.settings = Object.fromEntries(fields);
  }
  if (before.fences !== after.fences) {
    const old = new Map(before.fences.map(f => [f.id, f]));
    const panels = after.fences.filter(f => {
      const prior = old.get(f.id);
      return !prior || (prior !== f && Object.keys(f).some(key =>
        f[key as keyof FenceConfig] !== prior[key as keyof FenceConfig])) || f.displayId !== prior.displayId;
    });
    const removed = before.fences.filter(f => !after.fences.some(next => next.id === f.id)).map(f => f.id);
    if (panels.length) changes.panels = panels;
    if (removed.length) changes.removed = removed;
  }
  for (const key of ["version", "layoutViewport", "resolutionLayouts", "widgetPos", "shredderPos",
    "weatherPos", "itemOverrides", "todos", "snapshots"] as const) {
    if (before[key] !== after[key]) Object.assign(changes, { [key]: after[key] });
  }
  return changes;
}
