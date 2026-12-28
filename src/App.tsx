import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye } from "lucide-react";
import defaultWallpaperImg from "./assets/wallpapers/default_wallpaper.jpg";
import { ControlCenter } from "./components/ControlCenter";
import { ContextMenu, type ContextMenuEntry } from "./components/ContextMenu";
import { DesktopFence } from "./components/DesktopFence";
import { FluentPromptModal } from "./components/FluentPromptModal";
import { QuickPill } from "./components/QuickPill";
import { SHREDDER_SKIN_META, ShredderWidget } from "./components/ShredderWidget";
import { SystemWidgetFence } from "./components/SystemWidgetFence";
import { WeatherDioramaWidget } from "./components/WeatherDioramaWidget";
import type {
  AppSettings,
  DesktopItem,
  FenceConfig,
  HitRect,
  OsFileDragPayload,
  PersistedState,
  RecycleBinInfo,
  ResolutionLayoutProfile,
  ShredVisualTrigger,
  SystemStats,
  ViewportSize,
  WallpaperMediaInfo,
  WeatherData,
  WidgetBoxLayout,
} from "./types";
import {
  clearCustomWallpaper,
  copyPathsToClipboard,
  createDesktopEntry,
  emptyRecycleBin,
  getAutoStart,
  getDesktopItems,
  getLiveWeather,
  getNativeIconsVisible,
  getRecycleBinInfo,
  importPathsToDesktop,
  isTauri,
  loadLayoutState,
  loadWallpaperMedia,
  moveOrCopyPathsToDir,
  onDesktopChanged,
  onNativeIconsChanged,
  onOsFileDrag,
  onSystemStats,
  onTrayAction,
  onWorkareaChanged,
  openItem,
  openRecycleBin,
  pickWallpaperMedia,
  quitAndRestore,
  renameItem,
  revealItem,
  saveLayoutState,
  setAutoStart,
  setDesktopLayer,
  setNativeIconsVisible,
  shredPathsToTrash,
  startNativeFileDrag,
  updateInteractiveRegions,
} from "./utils/api";
import {
  adaptLayoutToViewport,
  assignItemsToFences,
  createDefaultFences,
  createInitialState,
  formatBytes,
  getViewportKey,
  getWidgetBounds,
  inferSourceViewport,
  isCompactViewport,
  resolveWidgetSize,
} from "./utils/categorize";
import {
  collectPanelRects,
  resolveStaticOverlaps,
  SHREDDER_WIDGET_ID,
  solveMagneticMove,
  solveMagneticResize,
  SYSTEM_WIDGET_ID,
  WEATHER_WIDGET_ID,
} from "./utils/repulsion";

interface ActiveIconDrag {
  item: DesktopItem;
  x: number;
  y: number;
  targetType: "none" | "fence" | "shredder";
  targetFenceId: string | null;
  targetLabel: string;
}

function readViewport(): ViewportSize {
  return {
    width: Math.max(640, Math.round(window.innerWidth || 1440)),
    height: Math.max(480, Math.round(window.innerHeight || 860)),
  };
}

function withSyncedCurrentProfile(state: PersistedState, vp: ViewportSize): PersistedState {
  const key = getViewportKey(vp.width, vp.height);
  const profile: ResolutionLayoutProfile = {
    viewport: vp,
    fences: state.fences,
    widgetPos: state.widgetPos,
    shredderPos: state.shredderPos,
    weatherPos: state.weatherPos,
  };
  return {
    ...state,
    version: 2,
    layoutViewport: vp,
    resolutionLayouts: {
      ...(state.resolutionLayouts ?? {}),
      [key]: profile,
    },
  };
}

export default function App() {
  const [viewport, setViewport] = useState<ViewportSize>(() => readViewport());
  const [state, setState] = useState<PersistedState>(() => {
    const vp = readViewport();
    return createInitialState(vp.width, vp.height);
  });
  const [hydrated, setHydrated] = useState(false);
  const [items, setItems] = useState<DesktopItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [fencesHidden, setFencesHidden] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [nativeIconsVisible, setNativeVisible] = useState(true);
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);
  const [recycleInfo, setRecycleInfo] = useState<RecycleBinInfo>({ itemCount: 0, sizeBytes: 0 });
  const [osDrag, setOsDrag] = useState<OsFileDragPayload | null>(null);
  const [osDropTarget, setOsDropTarget] = useState<{
    type: "none" | "fence" | "folder" | "shredder";
    fenceId: string | null;
    folderPath: string | null;
  }>({ type: "none", fenceId: null, folderPath: null });
  const [widgetDragLock, setWidgetDragLock] = useState(false);
  const [nativeDraggingId, setNativeDraggingId] = useState<string | null>(null);
  const [activeIconDrag, setActiveIconDrag] = useState<ActiveIconDrag | null>(null);
  const [shredTrigger, setShredTrigger] = useState<ShredVisualTrigger | null>(null);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [wallpaperMedia, setWallpaperMedia] = useState<WallpaperMediaInfo | null>(null);
  const [stats, setStats] = useState<SystemStats>({
    cpuPercent: 18,
    memPercent: 46,
    memUsedGb: 14.2,
    memTotalGb: 32.0,
  });
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);
  const [promptModal, setPromptModal] = useState<{
    title: string;
    description?: string;
    placeholder?: string;
    initialValue: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [repelledIds, setRepelledIds] = useState<string[]>([]);
  const toastTimer = useRef<number | null>(null);
  const repelTimer = useRef<number | null>(null);
  const fencesRef = useRef<FenceConfig[]>(state.fences);
  fencesRef.current = state.fences;
  const itemsRef = useRef<DesktopItem[]>(items);
  itemsRef.current = items;
  const activeOsPathsRef = useRef<string[]>([]);
  const lastOsFenceDropRef = useRef<string>("");
  const activeKeyRef = useRef<string>(getViewportKey(viewport.width, viewport.height));

  const compact = isCompactViewport(viewport.width, viewport.height);
  const sysSize = resolveWidgetSize(
    "system",
    state.widgetPos,
    viewport.width,
    viewport.height,
    state.settings.shredderSkin
  );
  const shredSize = resolveWidgetSize(
    "shredder",
    state.shredderPos,
    viewport.width,
    viewport.height,
    state.settings.shredderSkin
  );
  const weatherSize = resolveWidgetSize(
    "weather",
    state.weatherPos,
    viewport.width,
    viewport.height,
    state.settings.shredderSkin
  );

  const flashRepelled = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setRepelledIds(ids);
    if (repelTimer.current) window.clearTimeout(repelTimer.current);
    repelTimer.current = window.setTimeout(() => setRepelledIds([]), 240);
  }, []);

  const applyStaticHealToState = useCallback(
    (candidate: PersistedState, vp: ViewportSize, focusId?: string | null): PersistedState => {
      if (!candidate.settings.preventOverlap) {
        return withSyncedCurrentProfile(candidate, vp);
      }
      const res = resolveStaticOverlaps({
        fences: candidate.fences,
        widgetPos: candidate.widgetPos,
        shredderPos: candidate.shredderPos,
        weatherPos: candidate.weatherPos,
        showSystemWidget: candidate.settings.showSystemWidget,
        showShredder: candidate.settings.showShredder,
        showWeatherWidget: candidate.settings.showWeatherWidget,
        showQuickPill: candidate.settings.showQuickPill,
        shredderSkin: candidate.settings.shredderSkin,
        viewportW: vp.width,
        viewportH: vp.height,
        focusId,
      });
      return withSyncedCurrentProfile(
        {
          ...candidate,
          fences: res.fences,
          widgetPos: res.widgetPos,
          shredderPos: res.shredderPos,
          weatherPos: res.weatherPos,
        },
        vp
      );
    },
    []
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const refreshRecycleBin = useCallback(async () => {
    try {
      const info = await getRecycleBinInfo();
      setRecycleInfo(info);
    } catch {
      // ignore
    }
  }, []);

  const refreshItems = useCallback(async () => {
    try {
      const list = await getDesktopItems();
      setItems(list);
    } catch (err) {
      showToast(`读取桌面文件失败: ${String(err)}`);
    }
  }, [showToast]);

  const refreshWeather = useCallback(
    async (cityOverride?: string, silent = false) => {
      setWeatherLoading(true);
      setWeatherError(null);
      try {
        const data = await getLiveWeather(cityOverride);
        setWeather(data);
        if (!silent) {
          showToast(`已更新 ${data.city} 实时天气：${data.label} ${Math.round(data.temperature)}°C`);
        }
      } catch (err) {
        const msg = String(err);
        setWeatherError(msg);
        if (!silent) showToast(msg);
      } finally {
        setWeatherLoading(false);
      }
    },
    [showToast]
  );

  // Switch or proportionally adapt layout whenever resolution / DPI / monitor workarea changes
  const switchToViewport = useCallback(
    (nextVp: ViewportSize, announce = true) => {
      const nextKey = getViewportKey(nextVp.width, nextVp.height);
      const prevKey = activeKeyRef.current;
      setViewport(nextVp);

      if (nextKey === prevKey) return;
      activeKeyRef.current = nextKey;

      setState((prev) => {
        const prevVp = prev.layoutViewport ?? { width: nextVp.width, height: nextVp.height };
        const savedMap: Record<string, ResolutionLayoutProfile> = {
          ...(prev.resolutionLayouts ?? {}),
          [prevKey]: {
            viewport: prevVp,
            fences: prev.fences,
            widgetPos: prev.widgetPos,
            shredderPos: prev.shredderPos,
            weatherPos: prev.weatherPos,
          },
        };

        const existingTarget = savedMap[nextKey];
        let nextProfile: ResolutionLayoutProfile;
        if (existingTarget) {
          // Restore saved layout for this exact resolution (clamped safely to exact bounds)
          nextProfile = adaptLayoutToViewport(
            existingTarget,
            nextVp.width,
            nextVp.height,
            prev.settings.snapToGrid,
            prev.settings.shredderSkin
          );
        } else {
          // First time on this resolution: smartly adapt from the outgoing layout
          const sourceProfile = savedMap[prevKey];
          nextProfile = adaptLayoutToViewport(
            sourceProfile,
            nextVp.width,
            nextVp.height,
            prev.settings.snapToGrid,
            prev.settings.shredderSkin
          );
        }

        savedMap[nextKey] = nextProfile;

        return applyStaticHealToState(
          {
            ...prev,
            version: 2,
            layoutViewport: nextVp,
            fences: nextProfile.fences,
            widgetPos: nextProfile.widgetPos,
            shredderPos: nextProfile.shredderPos,
            weatherPos: nextProfile.weatherPos ?? prev.weatherPos,
            resolutionLayouts: savedMap,
          },
          nextVp,
          null
        );
      });

      if (announce) {
        showToast(`已自适应切换至 ${nextVp.width}×${nextVp.height} 桌面布局`);
      }
    },
    [applyStaticHealToState, showToast]
  );

  // Sync interactive widget bounding boxes to Rust so blank wallpaper clicks pass 100% natively to Windows Explorer!
  const forceInteractive =
    settingsOpen ||
    ctxMenu !== null ||
    promptModal !== null ||
    widgetDragLock ||
    activeIconDrag !== null;

  const syncHitRegions = useCallback(() => {
    const dpr = window.devicePixelRatio || 1;
    const nodes = document.querySelectorAll<HTMLElement>('[data-hit-region="true"]');
    const rects: HitRect[] = [];
    nodes.forEach((el) => {
      if (fencesHidden && el.closest(".fences-layer")) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({
          left: Math.floor(r.left * dpr),
          top: Math.floor(r.top * dpr),
          right: Math.ceil(r.right * dpr),
          bottom: Math.ceil(r.bottom * dpr),
        });
      }
    });
    updateInteractiveRegions(rects, forceInteractive).catch(() => {});
  }, [fencesHidden, forceInteractive]);

  useEffect(() => {
    const raf = requestAnimationFrame(syncHitRegions);
    return () => cancelAnimationFrame(raf);
  }, [
    syncHitRegions,
    viewport,
    state.fences,
    state.widgetPos,
    state.shredderPos,
    state.weatherPos,
    state.settings.showQuickPill,
    state.settings.showSystemWidget,
    state.settings.showShredder,
    state.settings.showWeatherWidget,
    fencesHidden,
    forceInteractive,
  ]);

  // Listen to window resize + Rust Win32 workarea-changed (DPI / resolution / monitor hotplug)
  useEffect(() => {
    let resizeTimer: number | null = null;
    const scheduleViewportCheck = () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const nextVp = readViewport();
        if (hydrated) {
          switchToViewport(nextVp, true);
        } else {
          setViewport(nextVp);
        }
        requestAnimationFrame(syncHitRegions);
      }, 150);
    };

    window.addEventListener("resize", scheduleViewportCheck);
    const unlistenPromise = onWorkareaChanged(scheduleViewportCheck);

    const observer = new MutationObserver(() => {
      requestAnimationFrame(syncHitRegions);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", scheduleViewportCheck);
      unlistenPromise.then((u) => u());
      observer.disconnect();
    };
  }, [hydrated, switchToViewport, syncHitRegions]);

  // Initial Hydration + Subscriptions
  useEffect(() => {
    let mounted = true;

    (async () => {
      const curVp = readViewport();
      const curKey = getViewportKey(curVp.width, curVp.height);
      activeKeyRef.current = curKey;
      setViewport(curVp);

      const defaults = createInitialState(curVp.width, curVp.height);
      const [saved, nativeVis, rbInfo, savedWallpaper, autoStart] = await Promise.all([
        loadLayoutState(),
        getNativeIconsVisible(),
        getRecycleBinInfo(),
        loadWallpaperMedia(),
        getAutoStart(),
      ]);
      if (!mounted) return;
      setRecycleInfo(rbInfo);
      setAutoStartEnabled(autoStart);
      if (savedWallpaper) {
        setWallpaperMedia(savedWallpaper);
      }

      if (saved && saved.fences && saved.settings) {
        const mergedSettings: AppSettings = {
          ...defaults.settings,
          ...saved.settings,
        };
        const rawWidgetPos = saved.widgetPos ?? defaults.widgetPos;
        const rawShredderPos = saved.shredderPos ?? defaults.shredderPos;
        const rawWeatherPos = saved.weatherPos ?? defaults.weatherPos;

        // Reconstruct original source viewport if loading a legacy v1 state.json (e.g., saved on 2560x1392)
        const origVp =
          saved.layoutViewport ??
          inferSourceViewport(saved.fences, rawWidgetPos, rawShredderPos, curVp.width, curVp.height);
        const origKey = getViewportKey(origVp.width, origVp.height);

        const profiles: Record<string, ResolutionLayoutProfile> = {
          ...(saved.resolutionLayouts ?? {}),
        };
        if (!profiles[origKey]) {
          profiles[origKey] = {
            viewport: origVp,
            fences: saved.fences,
            widgetPos: rawWidgetPos,
            shredderPos: rawShredderPos,
            weatherPos: rawWeatherPos,
          };
        }

        // Choose or smartly adapt profile for the CURRENT screen resolution!
        let activeProfile: ResolutionLayoutProfile;
        if (profiles[curKey]) {
          activeProfile = adaptLayoutToViewport(
            profiles[curKey],
            curVp.width,
            curVp.height,
            mergedSettings.snapToGrid,
            mergedSettings.shredderSkin
          );
        } else {
          activeProfile = adaptLayoutToViewport(
            profiles[origKey],
            curVp.width,
            curVp.height,
            mergedSettings.snapToGrid,
            mergedSettings.shredderSkin
          );
        }
        profiles[curKey] = activeProfile;

        const merged: PersistedState = {
          ...defaults,
          ...saved,
          version: 2,
          layoutViewport: curVp,
          fences: activeProfile.fences,
          widgetPos: activeProfile.widgetPos,
          shredderPos: activeProfile.shredderPos,
          weatherPos: activeProfile.weatherPos ?? defaults.weatherPos,
          resolutionLayouts: profiles,
          settings: mergedSettings,
        };
        setState(merged);

        if (mergedSettings.hideNativeIcons && nativeVis) {
          const vis = await setNativeIconsVisible(false).catch(() => nativeVis);
          setNativeVisible(vis);
        } else {
          setNativeVisible(nativeVis);
        }
      } else {
        if (defaults.settings.hideNativeIcons && nativeVis) {
          const vis = await setNativeIconsVisible(false).catch(() => nativeVis);
          setNativeVisible(vis);
        } else {
          setNativeVisible(nativeVis);
        }
      }
      setHydrated(true);
      await refreshItems();
    })();

    const unsubs: Array<() => void> = [];
    onDesktopChanged(() => {
      refreshItems();
      refreshRecycleBin();
    }).then((u) => unsubs.push(u));

    onSystemStats((s) => setStats(s)).then((u) => unsubs.push(u));

    onOsFileDrag((payload) => {
      setOsDrag(payload.kind === "leave" ? null : payload);
    }).then((u) => unsubs.push(u));

    onNativeIconsChanged((vis) => {
      setNativeVisible(vis);
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, hideNativeIcons: !vis },
      }));
    }).then((u) => unsubs.push(u));

    onTrayAction((action) => {
      if (action === "open-settings") setSettingsOpen(true);
      if (action === "toggle-fences") setFencesHidden((h) => !h);
      if (action === "organize") {
        setState((prev) => ({ ...prev, itemOverrides: {} }));
        showToast("已按文件类型一键整理桌面");
      }
    }).then((u) => unsubs.push(u));

    const rbTimer = window.setInterval(() => {
      refreshRecycleBin();
    }, 15000);

    return () => {
      mounted = false;
      window.clearInterval(rbTimer);
      unsubs.forEach((u) => u());
    };
  }, [refreshItems, refreshRecycleBin, showToast]);

  // Run one static overlap self-heal pass right after initial DOM paint so pre-existing overlaps separate cleanly
  useEffect(() => {
    if (!hydrated || !state.settings.preventOverlap) return;
    const raf = requestAnimationFrame(() => {
      const vp = readViewport();
      setState((prev) => applyStaticHealToState(prev, vp, null));
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  // Fetch live IP weather on startup & auto-refresh every 20 minutes
  useEffect(() => {
    if (!hydrated || !state.settings.showWeatherWidget) return;
    refreshWeather(state.settings.weatherCity, true);
    const timer = window.setInterval(() => {
      refreshWeather(state.settings.weatherCity, true);
    }, 20 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [hydrated, state.settings.showWeatherWidget, state.settings.weatherCity, refreshWeather]);

  // Persist state on change (debounced)
  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      saveLayoutState(state).catch(() => {});
    }, 320);
    return () => window.clearTimeout(t);
  }, [state, hydrated]);

  // Disable WebView2 default browser context menu ("返回/刷新/另存为/打印/更多工具") across all app UI areas
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onGlobalContextMenu, true);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu, true);
  }, []);

  // Apply CSS Theme & Fluent Tokens
  useEffect(() => {
    const { theme, accent, opacity, blur, radius } = state.settings;
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.setProperty("--accent", accent);
    document.documentElement.style.setProperty("--box-opacity", (opacity / 100).toFixed(2));
    document.documentElement.style.setProperty("--box-blur", `${blur}px`);
    document.documentElement.style.setProperty("--box-radius", `${radius}px`);
  }, [state.settings]);

  const itemsByFence = useMemo(
    () => assignItemsToFences(items, state.fences, state.itemOverrides),
    [items, state.fences, state.itemOverrides]
  );
  const itemsByFenceRef = useRef(itemsByFence);
  itemsByFenceRef.current = itemsByFence;

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const vp = readViewport();
      setState((prev) => {
        const nextSettings: AppSettings = { ...prev.settings, ...patch };
        let nextShredderPos = prev.shredderPos;
        if (patch.shredderSkin && patch.shredderSkin !== prev.settings.shredderSkin) {
          const nextDim = resolveWidgetSize(
            "shredder",
            { ...prev.shredderPos, width: undefined, height: undefined },
            vp.width,
            vp.height,
            patch.shredderSkin
          );
          const effH = prev.shredderPos.collapsed ? 36 : nextDim.height;
          nextShredderPos = {
            ...prev.shredderPos,
            x: Math.max(10, Math.min(vp.width - nextDim.width - 10, prev.shredderPos.x)),
            y: Math.max(10, Math.min(vp.height - effH - 10, prev.shredderPos.y)),
            width: nextDim.width,
            height: nextDim.height,
          };
        }

        const next: PersistedState = {
          ...prev,
          shredderPos: nextShredderPos,
          settings: nextSettings,
        };
        if (
          patch.preventOverlap === true ||
          patch.showSystemWidget === true ||
          patch.showShredder === true ||
          patch.showWeatherWidget === true ||
          patch.showQuickPill === true ||
          patch.shredderSkin !== undefined
        ) {
          return applyStaticHealToState(
            next,
            vp,
            patch.shredderSkin ? SHREDDER_WIDGET_ID : null
          );
        }
        return next;
      });
      if (patch.preventOverlap === true) {
        showToast("已开启磁铁互斥力，其他面板将保持固定并排斥重叠");
      }
      if (patch.shredderSkin) {
        showToast(`碎纸机皮肤已切换为「${SHREDDER_SKIN_META[patch.shredderSkin].label}」`);
      }
    },
    [applyStaticHealToState, showToast]
  );

  const updateFence = useCallback(
    (id: string, patch: Partial<FenceConfig>) => {
      const vp = readViewport();
      const fenceBounds = getWidgetBounds("fence", vp.width, vp.height);
      setState((prev) => {
        const current = prev.fences.find((f) => f.id === id);
        if (!current) return prev;

        const isMoving = patch.x !== undefined || patch.y !== undefined;
        const isResizing = patch.width !== undefined || patch.height !== undefined;
        const isExpanding = patch.collapsed === false && current.collapsed === true;

        if (!prev.settings.preventOverlap) {
          const clamped = { ...patch };
          if (clamped.width !== undefined) {
            clamped.width = Math.max(fenceBounds.minW, Math.min(fenceBounds.maxW, clamped.width));
          }
          if (clamped.height !== undefined) {
            clamped.height = Math.max(fenceBounds.minH, Math.min(fenceBounds.maxH, clamped.height));
          }
          return withSyncedCurrentProfile(
            {
              ...prev,
              fences: prev.fences.map((f) => (f.id === id ? { ...f, ...clamped } : f)),
            },
            vp
          );
        }

        const obstacles = collectPanelRects({
          fences: prev.fences,
          widgetPos: prev.widgetPos,
          shredderPos: prev.shredderPos,
          weatherPos: prev.weatherPos,
          showSystemWidget: prev.settings.showSystemWidget,
          showShredder: prev.settings.showShredder,
          showWeatherWidget: prev.settings.showWeatherWidget,
          showQuickPill: prev.settings.showQuickPill,
          shredderSkin: prev.settings.shredderSkin,
          viewportW: vp.width,
          viewportH: vp.height,
        });

        let finalPatch = { ...patch };

        if (isMoving) {
          const solved = solveMagneticMove({
            activeId: id,
            curX: current.x,
            curY: current.y,
            desiredX: patch.x ?? current.x,
            desiredY: patch.y ?? current.y,
            width: patch.width ?? current.width,
            height: (patch.collapsed ?? current.collapsed) ? 36 : patch.height ?? current.height,
            obstacles,
            viewportW: vp.width,
            viewportH: vp.height,
          });
          finalPatch.x = solved.x;
          finalPatch.y = solved.y;
          if (solved.blockedByIds.length > 0) {
            flashRepelled([...solved.blockedByIds, id]);
          }
        } else if (isResizing) {
          const solved = solveMagneticResize({
            activeId: id,
            x: current.x,
            y: current.y,
            curW: current.width,
            curH: current.height,
            desiredW: patch.width ?? current.width,
            desiredH: patch.height ?? current.height,
            obstacles,
            viewportW: vp.width,
            viewportH: vp.height,
            minW: fenceBounds.minW,
            maxW: fenceBounds.maxW,
            minH: fenceBounds.minH,
            maxH: fenceBounds.maxH,
          });
          finalPatch.width = solved.width;
          finalPatch.height = solved.height;
          if (solved.blockedByIds.length > 0) {
            flashRepelled([...solved.blockedByIds, id]);
          }
        }

        const nextState: PersistedState = {
          ...prev,
          fences: prev.fences.map((f) => (f.id === id ? { ...f, ...finalPatch } : f)),
        };

        if (isExpanding) {
          return applyStaticHealToState(nextState, vp, id);
        }
        return withSyncedCurrentProfile(nextState, vp);
      });
    },
    [applyStaticHealToState, flashRepelled]
  );

  const updateFloatingWidget = useCallback(
    (kind: "system" | "shredder" | "weather", nextPos: WidgetBoxLayout) => {
      const vp = readViewport();
      const panelId =
        kind === "system"
          ? SYSTEM_WIDGET_ID
          : kind === "shredder"
          ? SHREDDER_WIDGET_ID
          : WEATHER_WIDGET_ID;

      const applyKindPos = (base: PersistedState, posVal: WidgetBoxLayout): PersistedState => {
        if (kind === "system") return { ...base, widgetPos: posVal };
        if (kind === "shredder") return { ...base, shredderPos: posVal };
        return { ...base, weatherPos: posVal };
      };

      setState((prev) => {
        const skin = prev.settings.shredderSkin;
        const curPos =
          kind === "system"
            ? prev.widgetPos
            : kind === "shredder"
            ? prev.shredderPos
            : prev.weatherPos;
        const curDim = resolveWidgetSize(kind, curPos, vp.width, vp.height, skin);
        const desiredDim = resolveWidgetSize(kind, nextPos, vp.width, vp.height, skin);
        const bounds = getWidgetBounds(kind, vp.width, vp.height, skin);

        const isExpanding = !nextPos.collapsed && curPos.collapsed;
        const isMoving = nextPos.x !== curPos.x || nextPos.y !== curPos.y;
        const isResizing =
          nextPos.width !== curPos.width || nextPos.height !== curPos.height;

        if (!prev.settings.preventOverlap) {
          const clampedPos: WidgetBoxLayout = {
            ...nextPos,
            width: desiredDim.width,
            height: desiredDim.height,
          };
          return withSyncedCurrentProfile(applyKindPos(prev, clampedPos), vp);
        }

        const obstacles = collectPanelRects({
          fences: prev.fences,
          widgetPos: prev.widgetPos,
          shredderPos: prev.shredderPos,
          weatherPos: prev.weatherPos,
          showSystemWidget: prev.settings.showSystemWidget,
          showShredder: prev.settings.showShredder,
          showWeatherWidget: prev.settings.showWeatherWidget,
          showQuickPill: prev.settings.showQuickPill,
          shredderSkin: skin,
          viewportW: vp.width,
          viewportH: vp.height,
        });

        let finalPos: WidgetBoxLayout = {
          ...nextPos,
          width: desiredDim.width,
          height: desiredDim.height,
        };

        if (isMoving) {
          const myH = nextPos.collapsed ? 36 : curDim.height;
          const solved = solveMagneticMove({
            activeId: panelId,
            curX: curPos.x,
            curY: curPos.y,
            desiredX: nextPos.x,
            desiredY: nextPos.y,
            width: curDim.width,
            height: myH,
            obstacles,
            viewportW: vp.width,
            viewportH: vp.height,
          });
          finalPos = { ...finalPos, x: solved.x, y: solved.y };
          if (solved.blockedByIds.length > 0) {
            flashRepelled([...solved.blockedByIds, panelId]);
          }
        } else if (isResizing) {
          const solved = solveMagneticResize({
            activeId: panelId,
            x: curPos.x,
            y: curPos.y,
            curW: curDim.width,
            curH: curDim.height,
            desiredW: desiredDim.width,
            desiredH: desiredDim.height,
            obstacles,
            viewportW: vp.width,
            viewportH: vp.height,
            minW: bounds.minW,
            maxW: bounds.maxW,
            minH: bounds.minH,
            maxH: bounds.maxH,
            aspectRatio: bounds.aspectRatio,
          });
          finalPos = { ...finalPos, width: solved.width, height: solved.height };
          if (solved.blockedByIds.length > 0) {
            flashRepelled([...solved.blockedByIds, panelId]);
          }
        }

        const nextState = applyKindPos(prev, finalPos);
        if (isExpanding) {
          return applyStaticHealToState(nextState, vp, panelId);
        }
        return withSyncedCurrentProfile(nextState, vp);
      });
    },
    [applyStaticHealToState, flashRepelled]
  );

  const handleToggleNativeIcons = useCallback(
    async (hideNative: boolean) => {
      try {
        const nextVisible = !hideNative;
        const actualVisible = await setNativeIconsVisible(nextVisible);
        setNativeVisible(actualVisible);
        updateSettings({ hideNativeIcons: !actualVisible });
        showToast(actualVisible ? "已恢复 Windows 原生桌面图标" : "已隐藏原生图标，由 FluentDesk 接管展示");
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast, updateSettings]
  );

  const handleToggleAutoStart = useCallback(
    async (enable: boolean) => {
      try {
        const actual = await setAutoStart(enable);
        setAutoStartEnabled(actual);
        showToast(actual ? "已开启开机自启动" : "已关闭开机自启动");
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  const handleOpenItem = useCallback(
    async (item: DesktopItem) => {
      try {
        await openItem(item.path);
        await setDesktopLayer(false);
      } catch (err) {
        showToast(`打开失败: ${String(err)}`);
      }
    },
    [showToast]
  );

  const handleDropItemToFence = useCallback(
    (itemId: string, fenceId: string) => {
      setState((prev) => ({
        ...prev,
        itemOverrides: { ...prev.itemOverrides, [itemId]: fenceId },
      }));
      const target = fencesRef.current.find((f) => f.id === fenceId);
      if (target) showToast(`已移入分区「${target.title}」`);
    },
    [showToast]
  );

  const triggerShredDesktopItem = useCallback(
    async (item: DesktopItem) => {
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, showShredder: true },
        shredderPos: { ...prev.shredderPos, collapsed: false },
      }));

      setShredTrigger({
        id: Date.now(),
        name: item.name,
        ext: item.ext,
        iconDataUrl: item.iconDataUrl,
      });

      try {
        const nextInfo = await shredPathsToTrash([item.path]);
        setRecycleInfo(nextInfo);
        await refreshItems();
        showToast(`已粉碎「${item.name}」并移入系统回收站`);
      } catch (err) {
        showToast(`粉碎失败: ${String(err)}`);
      }
    },
    [refreshItems, showToast]
  );

  const handleCopyItem = useCallback(
    async (item: DesktopItem) => {
      try {
        await copyPathsToClipboard([item.path]);
        showToast(`已复制「${item.name}」，可直接 Ctrl+V 粘贴到微信 / QQ / 文件夹`);
      } catch (err) {
        showToast(`复制失败: ${String(err)}`);
      }
    },
    [showToast]
  );

  // Keyboard Ctrl+C shortcut for selected desktop item (paste directly into WeChat / QQ / Explorer)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (!selectedItemId) return;
      const sel = itemsRef.current.find((it) => it.id === selectedItemId);
      if (!sel) return;
      e.preventDefault();
      handleCopyItem(sel);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedItemId, handleCopyItem]);

  // Unified native OS drag-and-drop receiver for Fences & Folders
  // (handles BOTH internal native OLE drags between fences/folders AND external files dragged from WeChat/QQ/Explorer!)
  useEffect(() => {
    if (!osDrag || osDrag.kind === "leave") {
      setOsDropTarget({ type: "none", fenceId: null, folderPath: null });
      activeOsPathsRef.current = [];
      return;
    }

    if (osDrag.paths.length > 0) {
      activeOsPathsRef.current = osDrag.paths;
    }

    const dpr = window.devicePixelRatio || 1;
    const cssX = osDrag.x / dpr;
    const cssY = osDrag.y / dpr;

    const hitTestOsTarget = () => {
      // 1. Shredder has top priority (handled inside ShredderWidget)
      const shredEl = document.querySelector<HTMLElement>('[data-shredder-dropzone="true"]');
      if (shredEl) {
        const sr = shredEl.getBoundingClientRect();
        if (cssX >= sr.left - 10 && cssX <= sr.right + 10 && cssY >= sr.top - 10 && cssY <= sr.bottom + 10) {
          return { type: "shredder" as const, fenceId: null, folderPath: null };
        }
      }

      // 2. Folder icon inside any Fence (drop file directly into that folder!)
      const activeLowers = new Set(activeOsPathsRef.current.map((p) => p.toLowerCase()));
      const folderEls = document.querySelectorAll<HTMLElement>("[data-folder-path]");
      for (const el of Array.from(folderEls)) {
        const r = el.getBoundingClientRect();
        if (cssX >= r.left && cssX <= r.right && cssY >= r.top && cssY <= r.bottom) {
          const fp = el.getAttribute("data-folder-path");
          if (fp && !activeLowers.has(fp.toLowerCase())) {
            const fenceEl = el.closest<HTMLElement>("[data-fence-id]");
            return {
              type: "folder" as const,
              fenceId: fenceEl?.getAttribute("data-fence-id") ?? null,
              folderPath: fp,
            };
          }
        }
      }

      // 3. Fence container (reorganize internal desktop item OR import external file from WeChat/Explorer into this Fence!)
      const fenceEls = document.querySelectorAll<HTMLElement>("[data-fence-id]");
      for (const el of Array.from(fenceEls)) {
        const r = el.getBoundingClientRect();
        if (cssX >= r.left && cssX <= r.right && cssY >= r.top && cssY <= r.bottom) {
          const fid = el.getAttribute("data-fence-id");
          if (fid) {
            return { type: "fence" as const, fenceId: fid, folderPath: null };
          }
        }
      }

      return { type: "none" as const, fenceId: null, folderPath: null };
    };

    const hit = hitTestOsTarget();

    if (osDrag.kind === "enter" || osDrag.kind === "over") {
      setOsDropTarget(hit);
      return;
    }

    if (osDrag.kind === "drop") {
      setOsDropTarget({ type: "none", fenceId: null, folderPath: null });
      const paths = osDrag.paths.length > 0 ? osDrag.paths : activeOsPathsRef.current;
      activeOsPathsRef.current = [];
      if (paths.length === 0 || hit.type === "none" || hit.type === "shredder") return;

      const dropKey = `${paths.join("|")}@${Math.round(osDrag.x)},${Math.round(osDrag.y)}`;
      if (lastOsFenceDropRef.current === dropKey) return;
      lastOsFenceDropRef.current = dropKey;
      window.setTimeout(() => {
        if (lastOsFenceDropRef.current === dropKey) lastOsFenceDropRef.current = "";
      }, 600);

      const desktopMap = new Map<string, DesktopItem>();
      for (const it of itemsRef.current) {
        desktopMap.set(it.path.toLowerCase(), it);
      }

      if (hit.type === "folder" && hit.folderPath) {
        const folderPath = hit.folderPath;
        const folderName = folderPath.split(/[\\/]/).pop() || "文件夹";
        const allFromDesktop = paths.every((p) => desktopMap.has(p.toLowerCase()));
        const firstBase = paths[0].split(/[\\/]/).pop() || "文件";
        const label = paths.length > 1 ? `${firstBase} 等 ${paths.length} 项` : firstBase;

        (async () => {
          try {
            await moveOrCopyPathsToDir(paths, folderPath, allFromDesktop);
            await refreshItems();
            showToast(
              allFromDesktop
                ? `已将「${label}」移入文件夹「${folderName}」`
                : `已将「${label}」放入文件夹「${folderName}」`
            );
          } catch (err) {
            showToast(String(err));
          }
        })();
        return;
      }

      if (hit.type === "fence" && hit.fenceId) {
        const fenceId = hit.fenceId;
        const targetFence = fencesRef.current.find((f) => f.id === fenceId);
        const existingIds: string[] = [];
        const externalPaths: string[] = [];

        for (const p of paths) {
          const found = desktopMap.get(p.toLowerCase());
          if (found) existingIds.push(found.id);
          else externalPaths.push(p);
        }

        if (existingIds.length > 0) {
          const alreadyInTarget = new Set(
            (itemsByFenceRef.current[fenceId] ?? []).map((x) => x.id)
          );
          const movedAny = existingIds.some((id) => !alreadyInTarget.has(id));
          if (movedAny) {
            setState((prev) => {
              const nextOverrides = { ...prev.itemOverrides };
              for (const id of existingIds) {
                nextOverrides[id] = fenceId;
              }
              return { ...prev, itemOverrides: nextOverrides };
            });
            if (externalPaths.length === 0 && targetFence) {
              showToast(`已移入分区「${targetFence.title}」`);
            }
          }
        }

        if (externalPaths.length > 0) {
          (async () => {
            try {
              const importedPaths = await importPathsToDesktop(externalPaths);
              if (importedPaths.length > 0) {
                setState((prev) => {
                  const nextOverrides = { ...prev.itemOverrides };
                  for (const np of importedPaths) {
                    nextOverrides[np.toLowerCase()] = fenceId;
                  }
                  return { ...prev, itemOverrides: nextOverrides };
                });
              }
              await refreshItems();
              const firstBase = externalPaths[0].split(/[\\/]/).pop() || "文件";
              const label =
                externalPaths.length > 1
                  ? `${firstBase} 等 ${externalPaths.length} 项`
                  : firstBase;
              showToast(
                targetFence
                  ? `已将「${label}」放入桌面分区「${targetFence.title}」`
                  : `已将「${label}」放入桌面`
              );
            } catch (err) {
              showToast(`放入桌面失败: ${String(err)}`);
            }
          })();
        }
      }
    }
  }, [osDrag, refreshItems, showToast]);

  const handleStartIconDrag = useCallback(
    (item: DesktopItem, startEvent: React.PointerEvent) => {
      if (startEvent.button !== 0) return;
      const startX = startEvent.clientX;
      const startY = startEvent.clientY;
      let started = false;
      let lastHit: {
        targetType: "none" | "fence" | "shredder";
        targetFenceId: string | null;
        targetLabel: string;
      } = { targetType: "none", targetFenceId: null, targetLabel: "" };

      const hitTestDropTarget = (cx: number, cy: number) => {
        const shredEl = document.querySelector<HTMLElement>('[data-shredder-dropzone="true"]');
        if (shredEl) {
          const r = shredEl.getBoundingClientRect();
          if (cx >= r.left - 10 && cx <= r.right + 10 && cy >= r.top - 10 && cy <= r.bottom + 10) {
            return {
              targetType: "shredder" as const,
              targetFenceId: null,
              targetLabel: "松开立即粉碎并移入回收站",
            };
          }
        }
        const fenceEls = document.querySelectorAll<HTMLElement>("[data-fence-id]");
        for (const el of Array.from(fenceEls)) {
          const r = el.getBoundingClientRect();
          if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
            const fid = el.getAttribute("data-fence-id");
            const fObj = fencesRef.current.find((f) => f.id === fid);
            return {
              targetType: "fence" as const,
              targetFenceId: fid,
              targetLabel: fObj ? `移动到「${fObj.title}」` : "移动到此分区",
            };
          }
        }
        return { targetType: "none" as const, targetFenceId: null, targetLabel: "拖到分区或碎纸机" };
      };

      const onMove = (ev: PointerEvent) => {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!started) {
          if (dist < 6) return;
          started = true;
          setSelectedItemId(item.id);

          // In Windows Tauri app: launch genuine Windows Shell OLE DoDragDrop immediately!
          // Works natively with WeChat, QQ, Chrome, Explorer, WPS/Office, AND FluentDesk's own fences/folders/shredder!
          if (isTauri()) {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            setNativeDraggingId(item.id);
            startNativeFileDrag([item.path])
              .then((effect) => {
                if (effect === "move") {
                  refreshItems();
                }
              })
              .catch(() => {})
              .finally(() => {
                setNativeDraggingId(null);
              });
            return;
          }
        }
        lastHit = hitTestDropTarget(ev.clientX, ev.clientY);
        setActiveIconDrag({
          item,
          x: ev.clientX,
          y: ev.clientY,
          ...lastHit,
        });
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (!started) return;
        setActiveIconDrag(null);

        if (lastHit.targetType === "shredder") {
          triggerShredDesktopItem(item);
        } else if (lastHit.targetType === "fence" && lastHit.targetFenceId) {
          handleDropItemToFence(item.id, lastHit.targetFenceId);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [handleDropItemToFence, refreshItems, triggerShredDesktopItem]
  );

  const handleShredExternalPaths = useCallback(
    async (paths: string[]) => {
      try {
        const nextInfo = await shredPathsToTrash(paths);
        setRecycleInfo(nextInfo);
        await refreshItems();
        showToast(`已粉碎 ${paths.length} 个项目并移入系统回收站`);
        return true;
      } catch (err) {
        showToast(`粉碎失败: ${String(err)}`);
        return false;
      }
    },
    [refreshItems, showToast]
  );

  const handleEmptyRecycleBin = useCallback(async () => {
    const freedSize = recycleInfo.sizeBytes;
    try {
      const nextInfo = await emptyRecycleBin();
      setRecycleInfo(nextInfo);
      showToast(
        freedSize > 0
          ? `碎纸屑已清空，释放回收站 ${formatBytes(freedSize)}`
          : "碎纸屑与系统回收站已清空"
      );
      return true;
    } catch (err) {
      showToast(`清空回收站失败: ${String(err)}`);
      return false;
    }
  }, [recycleInfo.sizeBytes, showToast]);

  const handleCreateDesktopFile = useCallback(
    async (isDir: boolean) => {
      const defaultName = isDir ? "新建文件夹" : "新建文本文档.txt";
      try {
        await createDesktopEntry(isDir, defaultName);
        await refreshItems();
        showToast(isDir ? "已在桌面新建文件夹" : "已在桌面新建文本文档");
      } catch (err) {
        showToast(String(err));
      }
    },
    [refreshItems, showToast]
  );

  const handleCreateFence = useCallback(() => {
    const vp = readViewport();
    const idx = state.fences.length + 1;
    const newW = Math.min(320, Math.max(220, Math.floor(vp.width * 0.25)));
    const newH = Math.min(240, Math.max(160, Math.floor(vp.height * 0.28)));
    const newFence: FenceConfig = {
      id: `fence-custom-${Date.now()}`,
      title: `自定义分区 ${idx}`,
      icon: "custom",
      accentColor: state.settings.accent,
      x: Math.min(vp.width - newW - 24, 100 + (idx % 4) * 32),
      y: Math.min(vp.height - newH - 24, 96 + (idx % 4) * 28),
      width: newW,
      height: newH,
      collapsed: false,
      locked: false,
      viewMode: "grid",
      categories: [],
    };
    setState((prev) =>
      applyStaticHealToState({ ...prev, fences: [...prev.fences, newFence] }, vp, newFence.id)
    );
    showToast(`已新建「${newFence.title}」，可将图标拖入其中`);
  }, [applyStaticHealToState, state.fences.length, state.settings.accent, showToast]);

  const handleAutoOrganize = useCallback(() => {
    setState((prev) => ({
      ...prev,
      itemOverrides: {},
      fences: prev.fences.map((f) => ({ ...f, collapsed: false })),
    }));
    showToast("已按文件类型重新整理桌面图标");
  }, [showToast]);

  const handleAdaptToCurrentScreen = useCallback(() => {
    const vp = readViewport();
    setState((prev) => {
      const srcVp = prev.layoutViewport ?? vp;
      const adapted = adaptLayoutToViewport(
        {
          viewport: srcVp,
          fences: prev.fences,
          widgetPos: prev.widgetPos,
          shredderPos: prev.shredderPos,
          weatherPos: prev.weatherPos,
        },
        vp.width,
        vp.height,
        prev.settings.snapToGrid,
        prev.settings.shredderSkin
      );
      return applyStaticHealToState(
        {
          ...prev,
          fences: adapted.fences,
          widgetPos: adapted.widgetPos,
          shredderPos: adapted.shredderPos,
          weatherPos: adapted.weatherPos ?? prev.weatherPos,
        },
        vp,
        null
      );
    });
    showToast(`已重新适配当前屏幕 (${vp.width}×${vp.height})`);
  }, [applyStaticHealToState, showToast]);

  const handleResetLayout = useCallback(() => {
    const vp = readViewport();
    const fresh = createInitialState(vp.width, vp.height);
    setState((prev) =>
      withSyncedCurrentProfile(
        {
          ...prev,
          fences: createDefaultFences(vp.width, vp.height),
          widgetPos: fresh.widgetPos,
          shredderPos: fresh.shredderPos,
          weatherPos: fresh.weatherPos,
          itemOverrides: {},
        },
        vp
      )
    );
    showToast("已重置为当前屏幕的标准 Fluent 2 布局");
  }, [showToast]);

  const handleItemContextMenu = useCallback(
    (e: React.MouseEvent, item: DesktopItem) => {
      const moveEntries: ContextMenuEntry[] = state.fences.map((f) => ({
        label: `移动到 → ${f.title}`,
        onClick: () => handleDropItemToFence(item.id, f.id),
      }));

      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          { label: "打开", shortcut: "Enter", onClick: () => handleOpenItem(item) },
          {
            label: "📋 复制文件（可粘贴到微信/QQ）",
            shortcut: "Ctrl+C",
            onClick: () => handleCopyItem(item),
          },
          {
            label: "在资源管理器中显示",
            onClick: () => revealItem(item.path).catch((err) => showToast(String(err))),
          },
          {
            label: "重命名...",
            onClick: () => {
              setPromptModal({
                title: "重命名桌面项目",
                placeholder: "输入新的名称",
                initialValue: item.name,
                onConfirm: async (next) => {
                  const trimmed = next.trim();
                  if (!trimmed || trimmed === item.name) return;
                  try {
                    await renameItem(item.path, trimmed);
                    await refreshItems();
                    showToast("已重命名");
                  } catch (err) {
                    showToast(String(err));
                  }
                },
              });
            },
          },
          { separator: true, label: "" },
          ...moveEntries,
          { separator: true, label: "" },
          {
            label: "✂️ 送入碎纸机粉碎（移入回收站）",
            danger: true,
            onClick: () => triggerShredDesktopItem(item),
          },
        ],
      });
    },
    [handleCopyItem, handleDropItemToFence, handleOpenItem, refreshItems, showToast, state.fences, triggerShredDesktopItem]
  );

  const handleFenceContextMenu = useCallback(
    (e: React.MouseEvent, fence: FenceConfig) => {
      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          {
            label: "📁 在桌面新建文件夹",
            onClick: () => handleCreateDesktopFile(true),
          },
          {
            label: "📄 在桌面新建文本文档",
            onClick: () => handleCreateDesktopFile(false),
          },
          { separator: true, label: "" },
          {
            label: fence.collapsed ? "展开分区" : "折叠卷起分区",
            onClick: () => updateFence(fence.id, { collapsed: !fence.collapsed }),
          },
          {
            label: fence.viewMode === "grid" ? "切换为列表视图" : "切换为图标网格视图",
            onClick: () =>
              updateFence(fence.id, { viewMode: fence.viewMode === "grid" ? "list" : "grid" }),
          },
          {
            label: fence.locked ? "解锁分区位置" : "锁定分区位置",
            onClick: () => updateFence(fence.id, { locked: !fence.locked }),
          },
          {
            label: "重命名分区...",
            onClick: () => {
              setPromptModal({
                title: "重命名桌面分区",
                placeholder: "输入新的分区标题",
                initialValue: fence.title,
                onConfirm: (name) => {
                  if (name && name.trim()) {
                    updateFence(fence.id, { title: name.trim() });
                  }
                },
              });
            },
          },
          { separator: true, label: "" },
          {
            label: "删除该分区（文件不会丢失）",
            danger: true,
            onClick: () => {
              if (state.fences.length <= 1) {
                showToast("至少保留一个桌面分区");
                return;
              }
              const vp = readViewport();
              setState((prev) =>
                withSyncedCurrentProfile(
                  {
                    ...prev,
                    fences: prev.fences.filter((f) => f.id !== fence.id),
                  },
                  vp
                )
              );
              showToast(`已移除分区「${fence.title}」，图标已自动归入其他分区`);
            },
          },
        ],
      });
    },
    [handleCreateDesktopFile, showToast, state.fences.length, updateFence]
  );

  const handlePickWallpaperMedia = useCallback(async () => {
    try {
      const picked = await pickWallpaperMedia();
      if (!picked) return;
      setWallpaperMedia(picked);
      updateSettings({ previewWallpaper: true, customWallpaperName: picked.name });
      showToast(
        picked.kind === "video"
          ? `已应用本地动态视频壁纸「${picked.name}」`
          : `已应用本地图片壁纸「${picked.name}」`
      );
    } catch (err) {
      showToast(`选择壁纸失败: ${String(err)}`);
    }
  }, [showToast, updateSettings]);

  const handleResetDefaultWallpaper = useCallback(async () => {
    try {
      await clearCustomWallpaper();
      setWallpaperMedia(null);
      updateSettings({ customWallpaperName: "" });
      showToast("已恢复内置默认壁纸");
    } catch (err) {
      showToast(`恢复默认壁纸失败: ${String(err)}`);
    }
  }, [showToast, updateSettings]);

  const savedResCount = Object.keys(state.resolutionLayouts ?? {}).length || 1;

  return (
    <div
      className={`desktop-stage ${state.settings.previewWallpaper ? "preview-wallpaper" : ""}`}
      onClick={() => {
        setSelectedItemId(null);
        setCtxMenu(null);
      }}
    >
      {state.settings.previewWallpaper &&
        (wallpaperMedia?.kind === "video" ? (
          <video
            key={wallpaperMedia.url}
            src={wallpaperMedia.url}
            className="custom-wallpaper-media"
            autoPlay
            loop
            muted={state.settings.wallpaperMuted ?? true}
            playsInline
            onError={() => showToast("视频播放失败，请选用 H.264 MP4 / WebM 常见格式视频")}
          />
        ) : (
          <img
            src={wallpaperMedia?.url || defaultWallpaperImg}
            alt=""
            className="custom-wallpaper-media"
            draggable={false}
          />
        ))}
      {state.settings.showQuickPill && !fencesHidden && (
        <QuickPill
          items={items}
          fencesHidden={fencesHidden}
          onOpenItem={handleOpenItem}
          onAutoOrganize={handleAutoOrganize}
          onCreateFence={handleCreateFence}
          onToggleHidden={() => setFencesHidden((h) => !h)}
          onOpenSettings={() => setSettingsOpen(true)}
          onRefresh={() => {
            refreshItems();
            refreshRecycleBin();
            showToast("已刷新桌面文件与回收站状态");
          }}
        />
      )}

      <div className={`fences-layer ${fencesHidden ? "hidden-mode" : ""}`}>
        {state.fences.map((fence) => (
          <DesktopFence
            key={fence.id}
            fence={fence}
            items={itemsByFence[fence.id] ?? []}
            iconSize={state.settings.iconSize}
            snapToGrid={state.settings.snapToGrid}
            selectedItemId={selectedItemId}
            draggingItemId={nativeDraggingId ?? activeIconDrag?.item.id ?? null}
            isDropHighlighted={
              (activeIconDrag?.targetType === "fence" && activeIconDrag.targetFenceId === fence.id) ||
              (osDropTarget.type === "fence" && osDropTarget.fenceId === fence.id)
            }
            dropTargetFolderPath={osDropTarget.type === "folder" ? osDropTarget.folderPath : null}
            repelled={repelledIds.includes(fence.id)}
            onSelectItem={setSelectedItemId}
            onOpenItem={handleOpenItem}
            onUpdateFence={updateFence}
            onStartIconDrag={handleStartIconDrag}
            onDragLockChange={setWidgetDragLock}
            onItemContextMenu={handleItemContextMenu}
            onFenceContextMenu={handleFenceContextMenu}
          />
        ))}

        {state.settings.showSystemWidget && (
          <SystemWidgetFence
            pos={state.widgetPos}
            width={sysSize.width}
            height={sysSize.height}
            compact={compact}
            snapToGrid={state.settings.snapToGrid}
            repelled={repelledIds.includes(SYSTEM_WIDGET_ID)}
            stats={stats}
            todos={state.todos}
            onChangePos={(widgetPos) => updateFloatingWidget("system", widgetPos)}
            onDragLockChange={setWidgetDragLock}
            onToggleTodo={(id) =>
              setState((prev) => ({
                ...prev,
                todos: prev.todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
              }))
            }
            onAddTodo={(text) =>
              setState((prev) => ({
                ...prev,
                todos: [...prev.todos, { id: `todo-${Date.now()}`, text, done: false }],
              }))
            }
            onDeleteTodo={(id) =>
              setState((prev) => ({
                ...prev,
                todos: prev.todos.filter((t) => t.id !== id),
              }))
            }
          />
        )}

        {state.settings.showShredder && (
          <ShredderWidget
            pos={state.shredderPos}
            width={shredSize.width}
            height={shredSize.height}
            compact={compact}
            snapToGrid={state.settings.snapToGrid}
            skin={state.settings.shredderSkin}
            repelled={repelledIds.includes(SHREDDER_WIDGET_ID)}
            soundEnabled={state.settings.shredderSound}
            recycleInfo={recycleInfo}
            osDrag={osDrag}
            pointerHover={activeIconDrag?.targetType === "shredder"}
            shredTrigger={shredTrigger}
            onChangePos={(shredderPos) => updateFloatingWidget("shredder", shredderPos)}
            onChangeSkin={(shredderSkin) => updateSettings({ shredderSkin })}
            onDragLockChange={setWidgetDragLock}
            onToggleSound={() => updateSettings({ shredderSound: !state.settings.shredderSound })}
            onShredExternalPaths={handleShredExternalPaths}
            onEmptyRecycleBin={handleEmptyRecycleBin}
            onOpenRecycleBin={() => openRecycleBin().catch((err) => showToast(String(err)))}
          />
        )}

        {state.settings.showWeatherWidget && (
          <WeatherDioramaWidget
            pos={state.weatherPos}
            width={weatherSize.width}
            height={weatherSize.height}
            compact={compact}
            snapToGrid={state.settings.snapToGrid}
            repelled={repelledIds.includes(WEATHER_WIDGET_ID)}
            weather={weather}
            loading={weatherLoading}
            error={weatherError}
            onChangePos={(weatherPos) => updateFloatingWidget("weather", weatherPos)}
            onDragLockChange={setWidgetDragLock}
            onRefresh={() => refreshWeather(state.settings.weatherCity, false)}
            onChangeCity={(city) => {
              updateSettings({ weatherCity: city });
              refreshWeather(city, false);
            }}
          />
        )}
      </div>

      {fencesHidden && (
        <button
          data-hit-region="true"
          className="restore-pill"
          onClick={(e) => {
            e.stopPropagation();
            setFencesHidden(false);
          }}
        >
          <Eye size={13} />
          恢复 FluentDesk 桌面分区
        </button>
      )}

      {activeIconDrag && (
        <div
          className={`pointer-drag-ghost ${
            activeIconDrag.targetType === "shredder"
              ? "over-shredder"
              : activeIconDrag.targetType === "fence"
              ? "over-fence"
              : ""
          }`}
          style={{ left: activeIconDrag.x, top: activeIconDrag.y }}
        >
          {activeIconDrag.item.iconDataUrl && (
            <img src={activeIconDrag.item.iconDataUrl} alt="" className="drag-ghost-icon" />
          )}
          <div className="drag-ghost-text">
            <span className="drag-ghost-name">{activeIconDrag.item.name}</span>
            <span className="drag-ghost-hint">{activeIconDrag.targetLabel}</span>
          </div>
        </div>
      )}

      <ControlCenter
        open={settingsOpen}
        settings={state.settings}
        snapshots={state.snapshots}
        nativeIconsVisible={nativeIconsVisible}
        autoStartEnabled={autoStartEnabled}
        viewportLabel={`${viewport.width} × ${viewport.height}`}
        savedResolutionCount={savedResCount}
        defaultWallpaperUrl={defaultWallpaperImg}
        wallpaperMedia={wallpaperMedia}
        onPickWallpaperMedia={handlePickWallpaperMedia}
        onResetWallpaper={handleResetDefaultWallpaper}
        onClose={() => {
          setSettingsOpen(false);
          setDesktopLayer(false).catch(() => {});
        }}
        onUpdateSettings={updateSettings}
        onToggleNativeIcons={handleToggleNativeIcons}
        onToggleAutoStart={handleToggleAutoStart}
        onAutoOrganize={handleAutoOrganize}
        onAdaptToScreen={handleAdaptToCurrentScreen}
        onResetLayout={handleResetLayout}
        onSaveSnapshot={(name) => {
          setState((prev) => ({
            ...prev,
            snapshots: [
              {
                id: `snap-${Date.now()}`,
                name,
                createdAt: Date.now(),
                fences: prev.fences,
                itemOverrides: prev.itemOverrides,
              },
              ...prev.snapshots,
            ],
          }));
          showToast(`已保存布局快照「${name}」`);
        }}
        onRestoreSnapshot={(id) => {
          const snap = state.snapshots.find((s) => s.id === id);
          if (!snap) return;
          const vp = readViewport();
          setState((prev) =>
            withSyncedCurrentProfile(
              {
                ...prev,
                fences: snap.fences,
                itemOverrides: snap.itemOverrides,
              },
              vp
            )
          );
          showToast(`已恢复布局快照「${snap.name}」`);
        }}
        onDeleteSnapshot={(id) =>
          setState((prev) => ({
            ...prev,
            snapshots: prev.snapshots.filter((s) => s.id !== id),
          }))
        }
        onQuitAndRestore={() => quitAndRestore()}
      />

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          entries={ctxMenu.entries}
          onClose={() => setCtxMenu(null)}
        />
      )}

      <FluentPromptModal
        open={promptModal !== null}
        title={promptModal?.title ?? ""}
        description={promptModal?.description}
        placeholder={promptModal?.placeholder}
        initialValue={promptModal?.initialValue ?? ""}
        onConfirm={(val) => promptModal?.onConfirm(val)}
        onClose={() => setPromptModal(null)}
      />

      {toast && <div className="toast-bar">{toast}</div>}
    </div>
  );
}
