import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  CloudSun,
  Droplets,
  LocateFixed,
  MapPin,
  RefreshCw,
  Sparkles,
  Wind,
  X,
} from "lucide-react";
import claySunnyImg from "../assets/weather/clay_sunny.jpg";
import clayNightImg from "../assets/weather/clay_night.jpg";
import claySnowImg from "../assets/weather/clay_snow.jpg";
import clayRainImg from "../assets/weather/clay_rain.jpg";
import clayStormImg from "../assets/weather/clay_storm.jpg";
import clayWindyImg from "../assets/weather/clay_windy.jpg";
import type { WeatherData, WeatherSceneKey, WidgetBoxLayout } from "../types";
import { getWidgetBounds, snap, WEATHER_ASPECT } from "../utils/categorize";
import { WEATHER_WIDGET_ID } from "../utils/repulsion";

interface WeatherDioramaWidgetProps {
  pos: WidgetBoxLayout;
  width: number;
  height: number;
  compact: boolean;
  snapToGrid: boolean;
  repelled?: boolean;
  weather: WeatherData | null;
  loading: boolean;
  error: string | null;
  onChangePos: (next: WidgetBoxLayout) => void;
  onDragLockChange: (locked: boolean) => void;
  onRefresh: () => void;
  onChangeCity: (city: string) => void;
}

type ClayBgKey = "sunny" | "night" | "rain" | "storm" | "snow" | "windy";

const CLAY_BG_MAP: Record<ClayBgKey, string> = {
  sunny: claySunnyImg,
  night: clayNightImg,
  rain: clayRainImg,
  storm: clayStormImg,
  snow: claySnowImg,
  windy: clayWindyImg,
};

const IMG_ASPECT = 720 / 618;

// Refined normalized anchors (0..1 of the 720x618 reference images)
const ANCHORS = {
  waterY: 0.725, // Lake horizon shoreline (left rocks ~0.72, duck/pier ~0.725)
  shimmerMinY: 0.735, // Lake shimmer band (y >= 73%)
  duckX: 0.325, // Yellow duck waterline ripple center
  duckY: 0.765,
  chimneyX: 0.86, // Cottage chimney opening
  chimneyY: 0.35,
  sunX: 0.83, // Sun orb center (clay_sunny)
  sunY: 0.145,
  moonX: 0.84, // Crescent moon center (clay_night)
  moonY: 0.14,
  windowReflX: 0.825, // Warm window reflection column on lake
  bunnyReflX: 0.505, // Bunny star / lantern reflection column on lake
  starX: 0.505, // Bunny's glowing star (clay_night)
  starY: 0.69,
  lightningX: 0.8, // Storm cloud under-lightning center (clay_storm)
  lightningY: 0.24,
  lanternX: 0.505, // Bunny's glass lantern (clay_storm)
  lanternY: 0.705,
} as const;

interface PreviewPreset {
  key: string;
  label: string;
  scene: WeatherSceneKey;
  isDay: boolean;
  windSpeed: number;
}

// Cycle: live -> sunny -> night -> rain -> storm -> snow -> windy -> fog
const PREVIEW_PRESETS: PreviewPreset[] = [
  { key: "live", label: "实况", scene: "clear", isDay: true, windSpeed: 10 },
  { key: "sunny", label: "晴昼", scene: "clear", isDay: true, windSpeed: 8 },
  { key: "night", label: "星空夜", scene: "clear", isDay: false, windSpeed: 6 },
  { key: "rain", label: "烟雨", scene: "rain", isDay: true, windSpeed: 18 },
  { key: "storm", label: "雷暴", scene: "storm", isDay: false, windSpeed: 34 },
  { key: "snow", label: "飘雪", scene: "snow", isDay: true, windSpeed: 11 },
  { key: "windy", label: "大风", scene: "cloudy", isDay: true, windSpeed: 30 },
  { key: "fog", label: "晨雾", scene: "fog", isDay: true, windSpeed: 5 },
];

const QUICK_CITIES = ["北京", "上海", "杭州", "南京", "深圳", "成都"];

interface ResolvedVisual {
  bg: ClayBgKey;
  lightning: boolean;
  leaves: boolean;
  fog: boolean;
  isRain: boolean;
  isNightRain: boolean;
  isStorm: boolean;
  isSnow: boolean;
  isNight: boolean;
  isSunny: boolean;
  isWindy: boolean;
  warmLakeReflection: boolean;
  smokePeakAlpha: number;
}

function resolveClayVisual(
  scene: WeatherSceneKey,
  isDay: boolean,
  windSpeed: number
): ResolvedVisual {
  if (scene === "storm") {
    return {
      bg: "storm",
      lightning: true,
      leaves: false,
      fog: false,
      isRain: true,
      isNightRain: false,
      isStorm: true,
      isSnow: false,
      isNight: true,
      isSunny: false,
      isWindy: false,
      warmLakeReflection: true,
      smokePeakAlpha: 0.56,
    };
  }
  if (scene === "rain" && !isDay) {
    return {
      bg: "storm",
      lightning: false,
      leaves: false,
      fog: false,
      isRain: true,
      isNightRain: true,
      isStorm: false,
      isSnow: false,
      isNight: true,
      isSunny: false,
      isWindy: false,
      warmLakeReflection: true,
      smokePeakAlpha: 0.56,
    };
  }
  if (scene === "rain") {
    return {
      bg: "rain",
      lightning: false,
      leaves: false,
      fog: false,
      isRain: true,
      isNightRain: false,
      isStorm: false,
      isSnow: false,
      isNight: false,
      isSunny: false,
      isWindy: false,
      warmLakeReflection: false,
      smokePeakAlpha: 0.52,
    };
  }
  if (scene === "snow") {
    return {
      bg: "snow",
      lightning: false,
      leaves: false,
      fog: false,
      isRain: false,
      isNightRain: false,
      isStorm: false,
      isSnow: true,
      isNight: false,
      isSunny: false,
      isWindy: false,
      warmLakeReflection: false,
      smokePeakAlpha: 0.64,
    };
  }
  if ((scene === "clear" || scene === "partly_cloudy") && !isDay) {
    return {
      bg: "night",
      lightning: false,
      leaves: false,
      fog: false,
      isRain: false,
      isNightRain: false,
      isStorm: false,
      isSnow: false,
      isNight: true,
      isSunny: false,
      isWindy: false,
      warmLakeReflection: true,
      smokePeakAlpha: 0.52,
    };
  }
  if (scene === "fog") {
    return {
      bg: "windy",
      lightning: false,
      leaves: windSpeed >= 26,
      fog: true,
      isRain: false,
      isNightRain: false,
      isStorm: false,
      isSnow: false,
      isNight: false,
      isSunny: false,
      isWindy: windSpeed >= 26,
      warmLakeReflection: false,
      smokePeakAlpha: 0.44,
    };
  }
  if (scene === "cloudy" || windSpeed >= 26) {
    return {
      bg: "windy",
      lightning: false,
      leaves: true,
      fog: false,
      isRain: false,
      isNightRain: false,
      isStorm: false,
      isSnow: false,
      isNight: false,
      isSunny: false,
      isWindy: true,
      warmLakeReflection: false,
      smokePeakAlpha: 0.48,
    };
  }
  return {
    bg: "sunny",
    lightning: false,
    leaves: false,
    fog: false,
    isRain: false,
    isNightRain: false,
    isStorm: false,
    isSnow: false,
    isNight: false,
    isSunny: true,
    isWindy: false,
    warmLakeReflection: false,
    smokePeakAlpha: 0.34,
  };
}

// ---------- Canvas FX particle structures (strictly <= 120 active in any scene) ----------
interface ShimmerGlint {
  u: number;
  v: number;
  len: number;
  speed: number;
  phase: number;
  freq: number;
  warmGroup: "window" | "bunny" | "cool";
}

interface RippleObj {
  u: number;
  v: number;
  rx: number;
  maxRx: number;
  growSpeed: number;
  alpha: number;
  isDuck: boolean;
}

interface SplashCrown {
  u: number;
  v: number;
  age: number;
  life: number;
  size: number;
}

interface SmokePuff {
  u: number;
  v: number;
  r: number;
  vu: number;
  vv: number;
  age: number;
  life: number;
  peakAlpha: number;
  wobblePhase: number;
}

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
  depth: number;
}

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  freq: number;
  sway: number;
  bokeh: boolean;
}

interface StarDot {
  u: number;
  v: number;
  r: number;
  phase: number;
  speed: number;
  tint: string;
  sparkle: boolean;
}

interface FireflyMote {
  u: number;
  v: number;
  vu: number;
  vv: number;
  r: number;
  phase: number;
  freq: number;
}

interface PollenMote {
  u: number;
  v: number;
  vu: number;
  vv: number;
  r: number;
  phase: number;
  freq: number;
}

interface LeafObj {
  u: number;
  v: number;
  baseV: number;
  speed: number;
  amp: number;
  freq: number;
  phase: number;
  rot: number;
  vRot: number;
  scale: number;
  color: string;
  vein: string;
}

interface WindArc {
  u: number;
  v: number;
  len: number;
  speed: number;
  amp: number;
  phase: number;
  alpha: number;
}

interface FogBand {
  offset: number;
  v: number;
  widthFrac: number;
  heightFrac: number;
  speed: number;
  alpha: number;
  phase: number;
}

interface ShootingStar {
  u: number;
  v: number;
  vu: number;
  vv: number;
  age: number;
  life: number;
}

function getForecastDayLabel(idx: number): string {
  if (idx === 1) return "明天";
  if (idx === 2) return "后天";
  return "今天";
}

function getMiniIcon(scene: WeatherSceneKey, isDay = true): string {
  switch (scene) {
    case "clear":
      return isDay ? "☀️" : "🌙";
    case "partly_cloudy":
      return isDay ? "⛅" : "☁️";
    case "cloudy":
      return "☁️";
    case "fog":
      return "🌫️";
    case "rain":
      return "🌧️";
    case "storm":
      return "⛈️";
    case "snow":
      return "❄️";
  }
}

export const WeatherDioramaWidget: React.FC<WeatherDioramaWidgetProps> = ({
  pos,
  width,
  height,
  compact,
  snapToGrid,
  repelled,
  weather,
  loading,
  error,
  onChangePos,
  onDragLockChange,
  onRefresh,
  onChangeCity,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cityInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [editingCity, setEditingCity] = useState(false);
  const [cityDraft, setCityDraft] = useState("");
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const resizeRef = useRef<{ sx: number; sy: number; ow: number } | null>(null);

  const activePreset = PREVIEW_PRESETS[previewIdx];
  const isPreviewing = previewIdx !== 0;

  const activeScene: WeatherSceneKey = isPreviewing
    ? activePreset.scene
    : weather?.scene ?? "partly_cloudy";
  const activeIsDay: boolean = isPreviewing
    ? activePreset.isDay
    : weather?.isDay ?? true;
  const activeWind: number = isPreviewing
    ? activePreset.windSpeed
    : weather?.windSpeed ?? 10;

  const visual = resolveClayVisual(activeScene, activeIsDay, activeWind);

  const visualRef = useRef<{ visual: ResolvedVisual; wind: number }>({
    visual,
    wind: activeWind,
  });
  visualRef.current = { visual, wind: activeWind };

  // Two-layer crossfade state (500ms smooth transition)
  const [bgPair, setBgPair] = useState<{
    prev: ClayBgKey | null;
    curr: ClayBgKey;
    showCurr: boolean;
  }>({
    prev: null,
    curr: visual.bg,
    showCurr: true,
  });
  const bgCurrRef = useRef<ClayBgKey>(visual.bg);

  // Preload all 6 clay textures once so scene switches never flash blank
  useEffect(() => {
    const urls = Object.values(CLAY_BG_MAP);
    urls.forEach((src) => {
      const img = new Image();
      img.decoding = "async";
      img.src = src;
    });
  }, []);

  // Crossfade whenever the resolved background key changes
  useEffect(() => {
    const nextBg = visual.bg;
    if (nextBg === bgCurrRef.current) return;
    const prevBg = bgCurrRef.current;
    bgCurrRef.current = nextBg;

    setBgPair({ prev: prevBg, curr: nextBg, showCurr: false });
    let rafInner = 0;
    const rafOuter = requestAnimationFrame(() => {
      rafInner = requestAnimationFrame(() => {
        setBgPair((p) => (p.curr === nextBg ? { ...p, showCurr: true } : p));
      });
    });
    const timer = window.setTimeout(() => {
      setBgPair((p) => (p.curr === nextBg ? { prev: null, curr: nextBg, showCurr: true } : p));
    }, 530);

    return () => {
      cancelAnimationFrame(rafOuter);
      cancelAnimationFrame(rafInner);
      window.clearTimeout(timer);
    };
  }, [visual.bg]);

  useEffect(() => {
    if (!editingCity) return;
    const t = window.setTimeout(() => {
      cityInputRef.current?.focus();
      cityInputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(t);
  }, [editingCity]);

  // ==================== 60FPS CLAY OVERLAY FX ENGINE ====================
  useEffect(() => {
    if (pos.collapsed) return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let viewW = 300;
    let viewH = 258;
    const syncCanvasSize = () => {
      const rect = stage.getBoundingClientRect();
      viewW = Math.max(120, Math.round(rect.width));
      viewH = Math.max(100, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncCanvasSize();

    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncCanvasSize) : null;
    ro?.observe(stage);

    // 16 water shimmer glints (6 near cottage window reflection, 4 near bunny reflection, 6 cool)
    const shimmers: ShimmerGlint[] = Array.from({ length: 16 }, (_, i) => {
      if (i < 6) {
        return {
          u: ANCHORS.windowReflX + (Math.random() - 0.5) * 0.14,
          v: 0.745 + (i / 6) * 0.21 + (Math.random() - 0.5) * 0.02,
          len: 0.045 + Math.random() * 0.055,
          speed: (Math.random() > 0.5 ? 1 : -1) * (0.008 + Math.random() * 0.01),
          phase: Math.random() * Math.PI * 2,
          freq: 1.5 + Math.random() * 1.6,
          warmGroup: "window",
        };
      }
      if (i < 10) {
        return {
          u: ANCHORS.bunnyReflX + (Math.random() - 0.5) * 0.12,
          v: 0.76 + ((i - 6) / 4) * 0.19 + (Math.random() - 0.5) * 0.02,
          len: 0.04 + Math.random() * 0.045,
          speed: (Math.random() > 0.5 ? 1 : -1) * (0.007 + Math.random() * 0.009),
          phase: Math.random() * Math.PI * 2,
          freq: 1.4 + Math.random() * 1.5,
          warmGroup: "bunny",
        };
      }
      return {
        u: 0.06 + Math.random() * 0.88,
        v: ANCHORS.shimmerMinY + 0.01 + Math.random() * 0.22,
        len: 0.04 + Math.random() * 0.06,
        speed: (Math.random() > 0.5 ? 1 : -1) * (0.009 + Math.random() * 0.012),
        phase: Math.random() * Math.PI * 2,
        freq: 1.2 + Math.random() * 1.6,
        warmGroup: "cool",
      };
    });

    // 28 twinkling night stars
    const starTints = ["#ffffff", "#e0f2fe", "#fef3c7", "#ddd6fe"];
    const stars: StarDot[] = Array.from({ length: 28 }, (_, i) => ({
      u: 0.04 + Math.random() * 0.92,
      v: 0.04 + Math.random() * 0.36,
      r: 0.75 + Math.random() * 1.15,
      phase: Math.random() * Math.PI * 2,
      speed: 1.4 + Math.random() * 2.2,
      tint: starTints[i % starTints.length],
      sparkle: i % 6 === 0,
    }));

    // 16 golden sunlit pollen motes
    const pollen: PollenMote[] = Array.from({ length: 16 }, () => ({
      u: Math.random(),
      v: 0.16 + Math.random() * 0.56,
      vu: 0.018 + Math.random() * 0.024,
      vv: -0.006 + Math.random() * 0.012,
      r: 1.1 + Math.random() * 1.7,
      phase: Math.random() * Math.PI * 2,
      freq: 1.2 + Math.random() * 1.4,
    }));

    // 14 glowing night fireflies over grass slope & lake
    const fireflies: FireflyMote[] = Array.from({ length: 14 }, () => ({
      u: 0.05 + Math.random() * 0.9,
      v: 0.54 + Math.random() * 0.34,
      vu: (Math.random() - 0.5) * 0.026,
      vv: (Math.random() - 0.5) * 0.016,
      r: 1.3 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
      freq: 1.6 + Math.random() * 1.8,
    }));

    // 64 multi-depth rain streaks (rain uses 52, storm/night-rain uses all 64)
    const rainDrops: RainStreak[] = Array.from({ length: 64 }, () => {
      const depth = 0.45 + Math.random() * 0.55;
      return {
        x: Math.random(),
        y: Math.random() * ANCHORS.waterY,
        len: 0.045 + depth * 0.055,
        speed: 0.65 + depth * 0.62,
        depth,
      };
    });

    // 52 depth snowflakes + 8 foreground soft bokeh flakes = 60
    const snowFlakes: SnowFlake[] = Array.from({ length: 60 }, (_, i) => {
      const bokeh = i >= 52;
      return {
        x: Math.random(),
        y: Math.random(),
        r: bokeh ? 3.8 + Math.random() * 2.8 : 0.9 + Math.random() * 2.1,
        vy: bokeh ? 0.14 + Math.random() * 0.09 : 0.055 + Math.random() * 0.11,
        phase: Math.random() * Math.PI * 2,
        freq: 1.1 + Math.random() * 1.4,
        sway: bokeh ? 0.022 : 0.018 + Math.random() * 0.018,
        bokeh,
      };
    });

    // 5 falling autumn leaves moving right-to-left along sinusoidal curves (matching clay_windy.jpg)
    const leafPalette = [
      { color: "#f08a3b", vein: "#b85519" },
      { color: "#f5be48", vein: "#c28619" },
      { color: "#e56a45", vein: "#a63d22" },
      { color: "#f29c46", vein: "#bc651d" },
      { color: "#e9b03b", vein: "#b07b15" },
    ];
    const leaves: LeafObj[] = Array.from({ length: 5 }, (_, i) => {
      const pal = leafPalette[i % leafPalette.length];
      const baseV = 0.24 + i * 0.11;
      return {
        u: 0.1 + i * 0.22,
        v: baseV,
        baseV,
        speed: 0.12 + Math.random() * 0.08,
        amp: 0.032 + Math.random() * 0.026,
        freq: 2.2 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() > 0.5 ? 1 : -1) * (1.8 + Math.random() * 1.8),
        scale: 0.85 + Math.random() * 0.35,
        color: pal.color,
        vein: pal.vein,
      };
    });

    // 4 delicate curved white wind arcs drifting right-to-left
    const windArcs: WindArc[] = Array.from({ length: 4 }, (_, i) => ({
      u: 0.15 + i * 0.28,
      v: 0.28 + i * 0.12,
      len: 0.16 + Math.random() * 0.1,
      speed: 0.24 + Math.random() * 0.12,
      amp: 0.018 + Math.random() * 0.012,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.22,
    }));

    // 3 horizontal layered fog bands
    const fogBands: FogBand[] = [
      { offset: 0.12, v: 0.44, widthFrac: 0.78, heightFrac: 0.18, speed: 0.032, alpha: 0.34, phase: 0.2 },
      { offset: 0.56, v: 0.57, widthFrac: 0.86, heightFrac: 0.2, speed: 0.024, alpha: 0.38, phase: 1.8 },
      { offset: 0.88, v: 0.7, widthFrac: 0.92, heightFrac: 0.16, speed: 0.04, alpha: 0.3, phase: 3.1 },
    ];

    const ripples: RippleObj[] = [];
    const crowns: SplashCrown[] = [];
    const smokes: SmokePuff[] = [];

    let duckTimer = 0.25;
    let smokeTimer = 0.1;
    let shootingStar: ShootingStar | null = null;
    let shootingStarCooldown = 2.8 + Math.random() * 2.5;
    let flashTimer = 0; // active flash age (>0 means flashing)
    let flashCooldown = 2.2 + Math.random() * 1.6;
    let elapsed = 0;
    let lastTime = performance.now();
    let rafId = 0;
    let running = !document.hidden;

    const frame = (now: number) => {
      if (!running) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const { visual: v, wind } = visualRef.current;
      const windFactor = Math.max(0.45, Math.min(2.4, wind / 14));

      // Compute exact object-fit: cover mapping so anchors stay pinned in any aspect ratio
      const boxAspect = viewW / viewH;
      let drawW = viewW;
      let drawH = viewH;
      let drawX = 0;
      let drawY = 0;
      if (boxAspect > IMG_ASPECT) {
        drawW = viewW;
        drawH = viewW / IMG_ASPECT;
        drawY = (viewH - drawH) * 0.5;
      } else {
        drawH = viewH;
        drawW = viewH * IMG_ASPECT;
        drawX = (viewW - drawW) * 0.5;
      }
      const ax = (u: number) => drawX + u * drawW;
      const ay = (vv: number) => drawY + vv * drawH;

      ctx.clearRect(0, 0, viewW, viewH);

      // ---------- 1. SUNNY HALO + POLLEN ----------
      if (v.isSunny) {
        const sx = ax(ANCHORS.sunX);
        const sy = ay(ANCHORS.sunY);
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.65);

        // Soft diagonal warm sunbeam veil breathing subtly
        ctx.save();
        const beamAlpha = 0.045 + pulse * 0.035;
        for (let b = 0; b < 2; b++) {
          const bx0 = sx - 12 + b * 24;
          const beam = ctx.createLinearGradient(bx0, sy, bx0 - drawW * 0.34, ay(0.75));
          beam.addColorStop(0, `rgba(255, 248, 214, ${beamAlpha})`);
          beam.addColorStop(1, "rgba(255, 248, 214, 0)");
          ctx.fillStyle = beam;
          ctx.beginPath();
          ctx.moveTo(bx0 - 10, sy);
          ctx.lineTo(bx0 + 14, sy);
          ctx.lineTo(bx0 - drawW * 0.24, ay(0.75));
          ctx.lineTo(bx0 - drawW * 0.42, ay(0.75));
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Breathing warm cream-gold corona around clay sun
        const haloR = drawW * (0.14 + pulse * 0.035);
        const halo = ctx.createRadialGradient(sx, sy, drawW * 0.03, sx, sy, haloR);
        halo.addColorStop(0, `rgba(255, 251, 224, ${0.34 + pulse * 0.14})`);
        halo.addColorStop(0.45, `rgba(255, 224, 118, ${0.14 + pulse * 0.08})`);
        halo.addColorStop(1, "rgba(255, 224, 118, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Floating golden pollen motes
        for (const pm of pollen) {
          pm.u += pm.vu * dt;
          pm.v += (pm.vv + Math.sin(elapsed * pm.freq + pm.phase) * 0.01) * dt;
          if (pm.u > 1.04) pm.u = -0.04;
          if (pm.v < 0.1 || pm.v > ANCHORS.waterY) pm.vv *= -1;
          const alpha = 0.24 + 0.42 * Math.max(0, Math.sin(elapsed * pm.freq + pm.phase));
          const px = ax(pm.u);
          const py = ay(pm.v);
          const pg = ctx.createRadialGradient(px, py, 0.2, px, py, pm.r * 2.4);
          pg.addColorStop(0, `rgba(255, 252, 224, ${alpha})`);
          pg.addColorStop(0.5, `rgba(255, 222, 112, ${alpha * 0.45})`);
          pg.addColorStop(1, "rgba(255, 222, 112, 0)");
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(px, py, pm.r * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ---------- 2. STARRY NIGHT: STARS, SHOOTING STAR, MOON HALO, STAR GLOW, FIREFLIES ----------
      if (v.isNight && !v.isRain) {
        // Subtle crescent moon glow breath
        const mx = ax(ANCHORS.moonX);
        const my = ay(ANCHORS.moonY);
        const mPulse = 0.5 + 0.5 * Math.sin(elapsed * 1.25);
        const mR = drawW * (0.12 + mPulse * 0.02);
        const mHalo = ctx.createRadialGradient(mx, my, 4, mx, my, mR);
        mHalo.addColorStop(0, `rgba(255, 248, 200, ${0.18 + mPulse * 0.08})`);
        mHalo.addColorStop(1, "rgba(186, 218, 255, 0)");
        ctx.fillStyle = mHalo;
        ctx.beginPath();
        ctx.arc(mx, my, mR, 0, Math.PI * 2);
        ctx.fill();

        // Twinkling stars
        for (const st of stars) {
          const tw = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsed * st.speed + st.phase));
          const sx = ax(st.u);
          const sy = ay(st.v);
          ctx.save();
          ctx.globalAlpha = tw;
          ctx.fillStyle = st.tint;
          if (st.sparkle) {
            const sp = st.r * (1.8 + tw * 1.4);
            ctx.beginPath();
            ctx.moveTo(sx, sy - sp);
            ctx.quadraticCurveTo(sx, sy, sx + sp, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy + sp);
            ctx.quadraticCurveTo(sx, sy, sx - sp, sy);
            ctx.quadraticCurveTo(sx, sy, sx, sy - sp);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(sx, sy, st.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Occasional shooting star
        if (!shootingStar) {
          shootingStarCooldown -= dt;
          if (shootingStarCooldown <= 0) {
            shootingStar = {
              u: 0.12 + Math.random() * 0.45,
              v: 0.06 + Math.random() * 0.16,
              vu: 0.46,
              vv: 0.2,
              age: 0,
              life: 0.72,
            };
            shootingStarCooldown = 5.5 + Math.random() * 4;
          }
        } else {
          shootingStar.age += dt;
          shootingStar.u += shootingStar.vu * dt;
          shootingStar.v += shootingStar.vv * dt;
          const p = shootingStar.age / shootingStar.life;
          const alpha = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
          const hx = ax(shootingStar.u);
          const hy = ay(shootingStar.v);
          const tx = ax(shootingStar.u - shootingStar.vu * 0.22);
          const ty = ay(shootingStar.v - shootingStar.vv * 0.22);
          const tail = ctx.createLinearGradient(hx, hy, tx, ty);
          tail.addColorStop(0, `rgba(255, 255, 240, ${alpha})`);
          tail.addColorStop(0.35, `rgba(204, 232, 255, ${alpha * 0.55})`);
          tail.addColorStop(1, "rgba(204, 232, 255, 0)");
          ctx.strokeStyle = tail;
          ctx.lineWidth = 1.8;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          ctx.lineTo(tx, ty);
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
          ctx.beginPath();
          ctx.arc(hx, hy, 1.8, 0, Math.PI * 2);
          ctx.fill();

          if (shootingStar.age >= shootingStar.life) shootingStar = null;
        }

        // Bunny's held glowing star warm pulse (50.5%, 69%)
        const bx = ax(ANCHORS.starX);
        const by = ay(ANCHORS.starY);
        const sPulse = 0.5 + 0.5 * Math.sin(elapsed * 2.7);
        const sR = drawW * (0.075 + sPulse * 0.025);
        const sGlow = ctx.createRadialGradient(bx, by, 2, bx, by, sR);
        sGlow.addColorStop(0, `rgba(255, 250, 186, ${0.42 + sPulse * 0.22})`);
        sGlow.addColorStop(0.42, `rgba(255, 212, 74, ${0.18 + sPulse * 0.12})`);
        sGlow.addColorStop(1, "rgba(255, 212, 74, 0)");
        ctx.fillStyle = sGlow;
        ctx.beginPath();
        ctx.arc(bx, by, sR, 0, Math.PI * 2);
        ctx.fill();

        // Fireflies floating over grass slope & lakeside
        for (const ff of fireflies) {
          ff.u += (ff.vu + Math.sin(elapsed * ff.freq + ff.phase) * 0.015) * dt;
          ff.v += (ff.vv + Math.cos(elapsed * ff.freq * 0.8 + ff.phase) * 0.01) * dt;
          if (ff.u < 0.04 || ff.u > 0.96) ff.vu *= -1;
          if (ff.v < 0.52 || ff.v > 0.88) ff.vv *= -1;
          const pulse = 0.16 + 0.84 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * ff.freq * 1.3 + ff.phase), 1.6);
          const fx = ax(ff.u);
          const fy = ay(ff.v);
          const fg = ctx.createRadialGradient(fx, fy, 0.2, fx, fy, ff.r * 3.8);
          fg.addColorStop(0, `rgba(254, 252, 191, ${pulse})`);
          fg.addColorStop(0.4, `rgba(217, 249, 120, ${pulse * 0.45})`);
          fg.addColorStop(1, "rgba(217, 249, 120, 0)");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(fx, fy, ff.r * 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ---------- 3. STORM / NIGHT RAIN: CLOUD LIGHTNING GLOW & LANTERN WARM GLOW ----------
      let stormFlashBoost = 0;
      if (v.lightning) {
        if (flashTimer > 0) {
          flashTimer -= dt;
          // Double-beat purple-white flash over 0.36s
          const t = 1 - Math.max(0, flashTimer) / 0.36;
          if (t < 0.18) {
            stormFlashBoost = 1 - (t / 0.18) * 0.45;
          } else if (t < 0.32) {
            stormFlashBoost = 0.25 + ((t - 0.18) / 0.14) * 0.65;
          } else {
            stormFlashBoost = Math.max(0, 0.9 * (1 - (t - 0.32) / 0.68));
          }
        } else {
          flashCooldown -= dt;
          if (flashCooldown <= 0) {
            flashTimer = 0.36;
            flashCooldown = 4 + Math.random() * 4;
          }
        }

        // Cloud-under lightning glow pulse (80%, 24%)
        const lx = ax(ANCHORS.lightningX);
        const ly = ay(ANCHORS.lightningY);
        const idlePulse = 0.16 + 0.1 * Math.sin(elapsed * 3.4);
        const glowAmt = Math.min(1, idlePulse + stormFlashBoost * 0.85);
        const lR = drawW * (0.14 + stormFlashBoost * 0.12);
        const lGlow = ctx.createRadialGradient(lx, ly, 4, lx, ly, lR);
        lGlow.addColorStop(0, `rgba(255, 251, 214, ${glowAmt * 0.82})`);
        lGlow.addColorStop(0.42, `rgba(216, 180, 254, ${glowAmt * 0.42})`);
        lGlow.addColorStop(1, "rgba(192, 132, 252, 0)");
        ctx.fillStyle = lGlow;
        ctx.beginPath();
        ctx.arc(lx, ly, lR, 0, Math.PI * 2);
        ctx.fill();
      }

      if (v.isStorm || v.isNightRain) {
        // Warm flickering lantern glow in bunny's hands (50.5%, 70.5%)
        const px = ax(ANCHORS.lanternX);
        const py = ay(ANCHORS.lanternY);
        const flicker =
          0.5 +
          0.28 * Math.sin(elapsed * 6.3) +
          0.22 * Math.sin(elapsed * 11.7 + 1.1);
        const lR = drawW * (0.085 + flicker * 0.02);
        const lanGlow = ctx.createRadialGradient(px, py, 2, px, py, lR);
        lanGlow.addColorStop(0, `rgba(255, 240, 166, ${0.42 + flicker * 0.18})`);
        lanGlow.addColorStop(0.45, `rgba(255, 174, 72, ${0.22 + flicker * 0.1})`);
        lanGlow.addColorStop(1, "rgba(255, 146, 56, 0)");
        ctx.fillStyle = lanGlow;
        ctx.beginPath();
        ctx.arc(px, py, lR, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---------- 4. CHIMNEY SMOKE PUFFS (86%, 35%) ----------
      smokeTimer -= dt;
      if (smokeTimer <= 0 && smokes.length < 9) {
        smokes.push({
          u: ANCHORS.chimneyX + (Math.random() - 0.5) * 0.01,
          v: ANCHORS.chimneyY,
          r: drawW * (0.013 + Math.random() * 0.005),
          vu: (0.02 + Math.random() * 0.01) * (0.75 + windFactor * 0.35),
          vv: -(0.044 + Math.random() * 0.014),
          age: 0,
          life: 2.6 + Math.random() * 0.8,
          peakAlpha: v.smokePeakAlpha,
          wobblePhase: Math.random() * Math.PI * 2,
        });
        smokeTimer = 0.48 + Math.random() * 0.22;
      }
      for (let i = smokes.length - 1; i >= 0; i--) {
        const sm = smokes[i];
        sm.age += dt;
        const p = sm.age / sm.life;
        if (p >= 1) {
          smokes.splice(i, 1);
          continue;
        }
        sm.u += (sm.vu + Math.sin(elapsed * 2.2 + sm.wobblePhase) * 0.006) * dt;
        sm.v += sm.vv * dt;
        const r = sm.r * (1 + p * 2.15);
        const alpha =
          p < 0.2
            ? (p / 0.2) * sm.peakAlpha
            : sm.peakAlpha * Math.pow(1 - (p - 0.2) / 0.8, 1.35);
        const sx = ax(sm.u);
        const sy = ay(sm.v);
        const sg = ctx.createRadialGradient(sx - r * 0.2, sy - r * 0.2, r * 0.1, sx, sy, r);
        sg.addColorStop(0, `rgba(255, 253, 248, ${alpha})`);
        sg.addColorStop(0.65, `rgba(248, 243, 236, ${alpha * 0.65})`);
        sg.addColorStop(1, "rgba(248, 243, 236, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---------- 5. WATER SHIMMER (y >= 73%) ----------
      for (const gl of shimmers) {
        gl.u += gl.speed * dt;
        if (gl.u > 0.98) gl.u = 0.02;
        if (gl.u < 0.02) gl.u = 0.98;
        const tw = 0.18 + 0.82 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * gl.freq + gl.phase), 1.5);
        const gx = ax(gl.u);
        const gy = ay(gl.v);
        const gw = gl.len * drawW * (0.8 + tw * 0.35);
        const gh = Math.max(1.4, drawH * 0.0085);

        let color: string;
        if (v.warmLakeReflection && gl.warmGroup !== "cool") {
          const baseA = gl.warmGroup === "window" ? 0.5 : 0.44;
          color = `rgba(255, 226, 128, ${tw * baseA})`;
        } else {
          const baseA = v.isNight ? 0.28 : 0.42;
          color = `rgba(255, 255, 255, ${tw * baseA})`;
        }
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(gx - gw * 0.5, gy - gh * 0.5, gw, gh, gh * 0.5);
        ctx.fill();
      }

      // ---------- 6. DUCK RIPPLES (every 1.6s centered at 32.5%, 76.5%) ----------
      duckTimer -= dt;
      if (duckTimer <= 0) {
        ripples.push({
          u: ANCHORS.duckX,
          v: ANCHORS.duckY,
          rx: 0.042,
          maxRx: 0.138,
          growSpeed: 0.052,
          alpha: 0.62,
          isDuck: true,
        });
        duckTimer = 1.6;
      }

      // Expanding ripples (duck + raindrop hits)
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.rx += rp.growSpeed * dt;
        const p = rp.rx / rp.maxRx;
        const a = rp.alpha * Math.max(0, 1 - p);
        if (p >= 1 || a <= 0.02) {
          ripples.splice(i, 1);
          continue;
        }
        const rxPx = rp.rx * drawW;
        const ryPx = rxPx * (rp.isDuck ? 0.24 : 0.28);
        ctx.strokeStyle = rp.isDuck
          ? `rgba(255, 255, 255, ${a * 0.85})`
          : `rgba(228, 245, 255, ${a})`;
        ctx.lineWidth = rp.isDuck ? 1.35 : 1.0;
        ctx.beginPath();
        ctx.ellipse(ax(rp.u), ay(rp.v), rxPx, ryPx, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Splash crowns on lake for rain & storm
      for (let i = crowns.length - 1; i >= 0; i--) {
        const cr = crowns[i];
        cr.age += dt;
        const p = cr.age / cr.life;
        if (p >= 1) {
          crowns.splice(i, 1);
          continue;
        }
        const cx = ax(cr.u);
        const cy = ay(cr.v);
        const spread = cr.size * (0.65 + p * 0.85);
        const hPop = cr.size * 1.15 * Math.sin(p * Math.PI);
        const alpha = (1 - p) * 0.82;
        ctx.save();
        ctx.strokeStyle = `rgba(236, 248, 255, ${alpha})`;
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.lineWidth = 1.05;
        ctx.lineCap = "round";
        // Delicate tiny crown arcs
        ctx.beginPath();
        ctx.moveTo(cx - spread, cy - hPop * 0.72);
        ctx.quadraticCurveTo(cx - spread * 0.45, cy, cx, cy - hPop);
        ctx.quadraticCurveTo(cx + spread * 0.45, cy, cx + spread, cy - hPop * 0.72);
        ctx.stroke();
        // Three micro droplet beads popping off crown tips
        const beads = [
          { x: cx - spread, y: cy - hPop * 0.92 },
          { x: cx, y: cy - hPop * 1.24 },
          { x: cx + spread, y: cy - hPop * 0.92 },
        ];
        for (const bd of beads) {
          ctx.beginPath();
          ctx.arc(bd.x, bd.y, 0.95, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // ---------- 7. RAIN / STORM STREAKS ----------
      if (v.isRain) {
        const activeCount = v.isStorm || v.isNightRain ? 64 : 52;
        const speedMult = v.isStorm ? 1.28 : v.isNightRain ? 1.12 : 1.0;
        const slant = 0.16 + Math.min(0.28, windFactor * 0.12); // tilts right-to-left like clay_rain/storm
        ctx.save();
        ctx.lineCap = "round";
        for (let i = 0; i < activeCount; i++) {
          const d = rainDrops[i];
          const dy = d.speed * speedMult * dt;
          d.x -= dy * slant;
          d.y += dy;
          if (d.y > ANCHORS.waterY + 0.04) {
            // Spawn lake ripple or cute splash crown on impact
            if (Math.random() < 0.28 && ripples.length < 12) {
              const ru = Math.max(0.04, Math.min(0.96, d.x));
              const rv = ANCHORS.shimmerMinY + Math.random() * 0.23;
              ripples.push({
                u: ru,
                v: rv,
                rx: 0.008,
                maxRx: 0.04 + Math.random() * 0.032,
                growSpeed: 0.07 + Math.random() * 0.025,
                alpha: 0.72,
                isDuck: false,
              });
              if (Math.random() < 0.45 && crowns.length < 6) {
                crowns.push({
                  u: ru,
                  v: rv,
                  age: 0,
                  life: 0.28,
                  size: 3.4 + Math.random() * 1.8,
                });
              }
            }
            d.x = Math.random() * 1.22;
            d.y = -0.05 - Math.random() * 0.08;
          }
          const x1 = ax(d.x);
          const y1 = ay(d.y);
          const x2 = ax(d.x - d.len * slant);
          const y2 = ay(d.y + d.len);
          ctx.strokeStyle =
            v.isStorm || v.isNightRain
              ? `rgba(204, 232, 255, ${0.28 + d.depth * 0.34})`
              : `rgba(240, 249, 255, ${0.26 + d.depth * 0.32})`;
          ctx.lineWidth = 0.75 + d.depth * 0.65;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // ---------- 8. SNOWFLAKES (DEPTH + FOREGROUND BOKEH) ----------
      if (v.isSnow) {
        for (const f of snowFlakes) {
          f.y += f.vy * dt;
          f.x += (Math.sin(elapsed * f.freq + f.phase) * f.sway + (windFactor - 0.5) * 0.014) * dt;
          if (f.y > 1.05) {
            f.y = -0.04;
            f.x = Math.random();
          }
          if (f.x > 1.04) f.x = -0.04;
          if (f.x < -0.04) f.x = 1.04;

          const fx = ax(f.x);
          const fy = ay(f.y);
          if (f.bokeh) {
            const bg = ctx.createRadialGradient(fx, fy, 0.4, fx, fy, f.r);
            bg.addColorStop(0, "rgba(255, 255, 255, 0.78)");
            bg.addColorStop(0.55, "rgba(245, 250, 255, 0.32)");
            bg.addColorStop(1, "rgba(255, 255, 255, 0)");
            ctx.fillStyle = bg;
            ctx.beginPath();
            ctx.arc(fx, fy, f.r, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = `rgba(255, 255, 255, ${0.58 + (f.r / 3) * 0.36})`;
            ctx.beginPath();
            ctx.arc(fx, fy, f.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // ---------- 9. WINDY: FALLING LEAVES & WHITE WIND ARCS ----------
      if (v.leaves) {
        // Soft curved white wind-line arcs sweeping right-to-left
        ctx.save();
        ctx.lineCap = "round";
        for (const wa of windArcs) {
          wa.u -= wa.speed * (0.85 + windFactor * 0.25) * dt;
          if (wa.u < -wa.len - 0.12) {
            wa.u = 1.12 + Math.random() * 0.2;
            wa.v = 0.24 + Math.random() * 0.36;
          }
          const x0 = ax(wa.u);
          const y0 = ay(wa.v);
          const wPx = wa.len * drawW;
          const aPx = wa.amp * drawH;
          const grad = ctx.createLinearGradient(x0, y0, x0 + wPx, y0);
          grad.addColorStop(0, "rgba(255, 255, 255, 0)");
          grad.addColorStop(0.35, `rgba(255, 255, 255, ${wa.alpha})`);
          grad.addColorStop(0.75, `rgba(255, 255, 255, ${wa.alpha * 0.7})`);
          grad.addColorStop(1, "rgba(255, 255, 255, 0)");
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.bezierCurveTo(
            x0 + wPx * 0.3,
            y0 - aPx,
            x0 + wPx * 0.65,
            y0 + aPx,
            x0 + wPx,
            y0 - aPx * 0.2
          );
          ctx.stroke();
        }
        ctx.restore();

        // Falling clay-colored autumn leaves along sinusoidal paths (right-to-left)
        for (const lf of leaves) {
          lf.u -= lf.speed * (0.8 + windFactor * 0.25) * dt;
          lf.v = lf.baseV + Math.sin(elapsed * lf.freq + lf.phase) * lf.amp + (1 - lf.u) * 0.08;
          lf.rot += lf.vRot * dt;
          if (lf.u < -0.08) {
            lf.u = 1.08 + Math.random() * 0.16;
            lf.baseV = 0.16 + Math.random() * 0.44;
          }
          const lx = ax(lf.u);
          const ly = ay(lf.v);
          const flipY = 0.52 + 0.48 * Math.cos(elapsed * 3.1 + lf.phase);
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(lf.rot);
          ctx.scale(lf.scale, lf.scale * flipY);
          // Soft drop shadow for clay depth
          ctx.fillStyle = "rgba(91, 70, 54, 0.18)";
          ctx.beginPath();
          ctx.moveTo(-6, 1.5);
          ctx.quadraticCurveTo(0, -3.5, 6, 1.5);
          ctx.quadraticCurveTo(0, 5.5, -6, 1.5);
          ctx.fill();
          // Leaf body
          ctx.fillStyle = lf.color;
          ctx.beginPath();
          ctx.moveTo(-6.2, 0);
          ctx.quadraticCurveTo(0, -4.4, 6.2, 0);
          ctx.quadraticCurveTo(0, 4.4, -6.2, 0);
          ctx.closePath();
          ctx.fill();
          // Tiny stem & center vein
          ctx.strokeStyle = lf.vein;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(-5.2, 0);
          ctx.lineTo(7.4, 0.4);
          ctx.stroke();
          ctx.restore();
        }
      }

      // ---------- 10. FOG BANDS ----------
      if (v.fog) {
        for (const fb of fogBands) {
          fb.offset += fb.speed * dt;
          if (fb.offset > 1.45) fb.offset = -0.45;
          const cx = ax(fb.offset);
          const cy = ay(fb.v + Math.sin(elapsed * 0.45 + fb.phase) * 0.012);
          const rx = drawW * fb.widthFrac * 0.5;
          const ry = drawH * fb.heightFrac * 0.5;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(1, ry / Math.max(1, rx));
          const mg = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
          mg.addColorStop(0, `rgba(255, 253, 248, ${fb.alpha})`);
          mg.addColorStop(0.55, `rgba(244, 248, 252, ${fb.alpha * 0.6})`);
          mg.addColorStop(1, "rgba(244, 248, 252, 0)");
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // ---------- 11. FULL-SCREEN STORM FLASH (PURPLE-WHITE) ----------
      if (stormFlashBoost > 0.01) {
        ctx.fillStyle = `rgba(237, 224, 255, ${stormFlashBoost * 0.32})`;
        ctx.fillRect(0, 0, viewW, viewH);
      }

      rafId = requestAnimationFrame(frame);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        running = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        running = true;
        lastTime = performance.now();
        if (!rafId) rafId = requestAnimationFrame(frame);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (running) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }

    return () => {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ro?.disconnect();
    };
  }, [pos.collapsed]);

  // Drag to reposition Weather Widget
  const handleHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
    onDragLockChange(true);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const effH = pos.collapsed ? 36 : height;
      const nx = Math.max(
        10,
        Math.min(
          window.innerWidth - width - 10,
          snap(dragRef.current.ox + ev.clientX - dragRef.current.sx, snapToGrid)
        )
      );
      const ny = Math.max(
        10,
        Math.min(
          window.innerHeight - effH - 10,
          snap(dragRef.current.oy + ev.clientY - dragRef.current.sy, snapToGrid)
        )
      );
      onChangePos({ ...pos, x: nx, y: ny });
    };

    const onUp = () => {
      setDragging(false);
      onDragLockChange(false);
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Aspect-locked resize so the 720x618 clay diorama never stretches or crops
  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pos.collapsed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onDragLockChange(true);
    resizeRef.current = { sx: e.clientX, sy: e.clientY, ow: width };

    const onMove = (ev: PointerEvent) => {
      if (!resizeRef.current) return;
      const bounds = getWidgetBounds("weather", window.innerWidth, window.innerHeight);
      const dw = ev.clientX - resizeRef.current.sx;
      const dh = ev.clientY - resizeRef.current.sy;
      const deltaW = Math.abs(dw) >= Math.abs(dh * WEATHER_ASPECT) ? dw : dh * WEATHER_ASPECT;
      const maxWByVp = Math.min(
        bounds.maxW,
        window.innerWidth - pos.x - 12,
        Math.floor((window.innerHeight - pos.y - 12) * WEATHER_ASPECT)
      );
      const safeMaxW = Math.max(bounds.minW, maxWByVp);
      const rawW = snapToGrid
        ? Math.round((resizeRef.current.ow + deltaW) / 8) * 8
        : Math.round(resizeRef.current.ow + deltaW);
      const nw = Math.max(bounds.minW, Math.min(safeMaxW, rawW));
      const nh = Math.round(nw / WEATHER_ASPECT);
      onChangePos({ ...pos, width: nw, height: nh });
    };

    const onUp = () => {
      onDragLockChange(false);
      resizeRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const openCityEditor = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pos.collapsed) {
      onChangePos({ ...pos, collapsed: false });
    }
    setCityDraft(weather?.city ?? "");
    setEditingCity(true);
  };

  const submitCity = (cityValue: string) => {
    setEditingCity(false);
    setPreviewIdx(0);
    onChangeCity(cityValue.trim());
  };

  const displayTemp = weather ? `${Math.round(weather.temperature)}°` : "--°";
  const displayLabel = isPreviewing
    ? `${activePreset.label}预览`
    : weather?.label ?? (loading ? "定位中..." : "等待刷新");
  const displayCity = weather?.city ?? (loading ? "IP定位中" : "天气盒子");
  const cardHeight = pos.collapsed ? 36 : height;
  const isTightWeather = width < 276;

  return (
    <section
      data-hit-region="true"
      data-panel-id={WEATHER_WIDGET_ID}
      className={`fence-box weather-widget weather-fullbleed ${compact || isTightWeather ? "compact" : ""} ${
        pos.collapsed ? "collapsed" : ""
      } ${dragging ? "dragging" : ""} ${repelled ? "repelled" : ""}`}
      style={{
        left: pos.x,
        top: pos.y,
        width,
        height: cardHeight,
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {/* Stacked Clay/Felt Background Stage + Locked Canvas Dynamic FX */}
      {!pos.collapsed && (
        <div ref={stageRef} className="weather-ken-burns">
          {bgPair.prev && (
            <img
              className="weather-bg-img"
              src={CLAY_BG_MAP[bgPair.prev]}
              alt=""
              draggable={false}
              style={{ opacity: 1, zIndex: 0 }}
            />
          )}
          <img
            className="weather-bg-img weather-bg-front"
            src={CLAY_BG_MAP[bgPair.curr]}
            alt=""
            draggable={false}
            style={{
              opacity: bgPair.showCurr ? 1 : 0,
              zIndex: 1,
            }}
          />
          <canvas ref={canvasRef} className="weather-full-canvas" />
        </div>
      )}

      {/* Subtle atmospheric contrast scrims (keeps bright clay colors fresh) */}
      {!pos.collapsed && (
        <>
          <div className="weather-top-scrim" />
          <div className="weather-bottom-scrim" />
        </>
      )}

      {/* Floating Clay / Cream Glass Header */}
      <div
        className={`fence-header ${pos.collapsed ? "" : "weather-floating-header"}`}
        onPointerDown={handleHeaderDrag}
        onDoubleClick={() => onChangePos({ ...pos, collapsed: !pos.collapsed })}
      >
        <div className="fence-title-group">
          <CloudSun size={14} color={pos.collapsed ? "#e88a3a" : "#f59e42"} className="weather-head-icon" />
          <button
            className="weather-city-btn"
            onClick={openCityEditor}
            title="点击切换城市（支持 IP 自动定位）"
          >
            <MapPin size={11} style={{ opacity: 0.85 }} />
            <span>{displayCity}</span>
          </button>
          {pos.collapsed && (
            <span className="fence-count weather-collapsed-stat">
              {getMiniIcon(activeScene, activeIsDay)} {displayTemp}
            </span>
          )}
          {isPreviewing && !pos.collapsed && (
            <button
              className="weather-preview-pill"
              onClick={(e) => {
                e.stopPropagation();
                setPreviewIdx(0);
              }}
              title="点击切回当前 IP 实时天气"
            >
              {activePreset.label}
            </button>
          )}
        </div>

        <div className="fence-actions weather-head-actions">
          <button
            className="mini-btn weather-glass-btn"
            onClick={() => setPreviewIdx((idx) => (idx + 1) % PREVIEW_PRESETS.length)}
            title="切换黏土微景观场景预览（晴/夜/雨/雷暴/雪/风/雾）"
          >
            <Sparkles size={12} color={isPreviewing ? "#d97706" : undefined} />
          </button>
          <button
            className="mini-btn weather-glass-btn"
            onClick={() => {
              setPreviewIdx(0);
              onRefresh();
            }}
            title="按当前 IP 刷新实时天气"
          >
            <RefreshCw size={12} className={loading ? "spin-anim" : ""} />
          </button>
          <button
            className="mini-btn weather-glass-btn"
            onClick={() => {
              setEditingCity(false);
              onChangePos({ ...pos, collapsed: !pos.collapsed });
            }}
            title={pos.collapsed ? "展开天气微景观" : "折叠天气盒子"}
          >
            {pos.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {/* Floating Clay HUD + Cream Frosted Bottom Dock */}
      {!pos.collapsed && (
        <div className="weather-overlay-layout">
          <div className="weather-hud-row">
            <div>
              <div className="weather-temp-hero">{displayTemp}</div>
              <div className="weather-cond-sub">
                <span>{displayLabel}</span>
                {weather && !isPreviewing && (
                  <span className="weather-feels-tag">
                    · 体感 {Math.round(weather.apparentTemperature)}°
                  </span>
                )}
              </div>
            </div>

            {weather && (
              <div className="weather-hilo-glass">
                <span className="weather-hilo-up">↑ {Math.round(weather.tempMax)}°</span>
                <span className="weather-hilo-down">↓ {Math.round(weather.tempMin)}°</span>
              </div>
            )}
          </div>

          {error && !weather && <div className="weather-error-badge">{error}</div>}

          <div className="weather-dock-footer">
            <div className="weather-metrics">
              <span title="相对湿度">
                <Droplets size={11} color="#5a9bd4" />
                {weather ? `${weather.humidity}%` : "--"}
              </span>
              <span title="风速">
                <Wind size={11} color="#7c9684" />
                {weather ? `${Math.round(weather.windSpeed)}km/h` : "--"}
              </span>
            </div>

            <div className="weather-mini-days">
              {(weather?.daily?.slice(1, 3) ?? []).map((d, i) => (
                <span key={d.date || i} className="weather-day-pill" title={d.label}>
                  {getForecastDayLabel(i + 1)} {getMiniIcon(d.scene)} {Math.round(d.tempMin)}°/
                  {Math.round(d.tempMax)}°
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Warm Cream Inline City Switcher Popover */}
      {!pos.collapsed && editingCity && (
        <div
          className="weather-city-popover"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="city-pop-head">
            <span>切换天气城市</span>
            <button
              className="mini-btn city-pop-close"
              onClick={() => setEditingCity(false)}
              title="关闭"
            >
              <X size={13} />
            </button>
          </div>

          <div className="city-pop-input-row">
            <input
              ref={cityInputRef}
              className="fluent-input city-pop-input"
              value={cityDraft}
              placeholder="输入城市名，如 南京 / Tokyo"
              onChange={(e) => setCityDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitCity(cityDraft);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditingCity(false);
                }
              }}
            />
            <button
              className="city-pop-confirm"
              onClick={() => submitCity(cityDraft)}
            >
              确定
            </button>
          </div>

          <div className="city-quick-grid">
            {QUICK_CITIES.map((c) => (
              <button
                key={c}
                className="city-chip-btn"
                onClick={() => submitCity(c)}
              >
                {c}
              </button>
            ))}
          </div>

          <button className="city-auto-btn" onClick={() => submitCity("")}>
            <LocateFixed size={12} />
            恢复电脑 IP 自动定位
          </button>
        </div>
      )}

      {!pos.collapsed && !editingCity && (
        <div
          className="resize-handle weather-resize-handle"
          onPointerDown={handleResizeStart}
          title="等比缩放天气微景观（宽度 248 ~ 440px，防拉伸失真）"
        />
      )}
    </section>
  );
};
