import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Palette,
  Scissors,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import bunnyShredderImg from "../assets/shredder/bunny_shredder.png";
import type {
  OsFileDragPayload,
  RecycleBinInfo,
  ShredderSkin,
  ShredVisualTrigger,
  WidgetBoxLayout,
} from "../types";
import {
  drawIllustratedNote,
  drawSparkleStar,
  PaperBin3D,
  playBunnyFoley,
} from "../utils/bunnyShredderEngine";
import {
  BUNNY_SHREDDER_ASPECT,
  formatBytes,
  getWidgetBounds,
  isBunnySkin,
  snap,
} from "../utils/categorize";
import { SHREDDER_WIDGET_ID } from "../utils/repulsion";
import { playEmptySound, playShredSound } from "../utils/shredSound";

export const SHREDDER_SKIN_META: Record<
  ShredderSkin,
  { label: string; short: string; accent: string }
> = {
  bunny_blue: { label: "晴空小兔", short: "晴空兔", accent: "#42a7ea" },
  bunny_sakura: { label: "樱花粉兔", short: "樱花兔", accent: "#f472b6" },
  fluent_dark: { label: "Fluent 极简", short: "极简", accent: "#60cdff" },
  cyber_neon: { label: "赛博霓虹", short: "赛博", accent: "#e879f9" },
};

const SKIN_CYCLE: ShredderSkin[] = [
  "bunny_blue",
  "bunny_sakura",
  "fluent_dark",
  "cyber_neon",
];

interface ShredderWidgetProps {
  pos: WidgetBoxLayout;
  width: number;
  height: number;
  compact: boolean;
  snapToGrid: boolean;
  skin: ShredderSkin;
  repelled?: boolean;
  soundEnabled: boolean;
  recycleInfo: RecycleBinInfo;
  osDrag: OsFileDragPayload | null;
  pointerHover: boolean;
  shredTrigger: ShredVisualTrigger | null;
  onChangePos: (next: WidgetBoxLayout) => void;
  onChangeSkin: (skin: ShredderSkin) => void;
  onDragLockChange: (locked: boolean) => void;
  onToggleSound: () => void;
  onShredExternalPaths: (paths: string[]) => Promise<boolean>;
  onEmptyRecycleBin: () => Promise<boolean>;
  onOpenRecycleBin: () => void;
}

/** A curved, physically shaded paper ribbon for Fluent / Cyber optical-glass skins */
interface PaperRibbon {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  length: number;
  curl: number;
  angle: number;
  vAngle: number;
  flutterPhase: number;
  flutterFreq: number;
  color: string;
  shadeColor: string;
  inkColor: string;
  alpha: number;
  depth: number;
  state: "extruding" | "falling" | "settled" | "sucking";
  extrudeProgress: number;
  extrudeSpeed: number;
  delayFrames: number;
  suckDelay: number;
}

interface DustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  color: string;
}

interface FeedingCard {
  id: number;
  name: string;
  ext: string;
  iconDataUrl: string | null;
}

interface BunnyShredJob {
  name: string;
  tint: string;
  kind: number;
  age: number;
  startedBin: boolean;
}

const COLS = 44;

interface PaletteSet {
  base: string;
  shade: string;
  ink: string;
}

function getPaperPalettes(ext: string, cyber: boolean): PaletteSet[] {
  if (cyber) {
    return [
      { base: "#67e8f9", shade: "#0891b2", ink: "rgba(255, 255, 255, 0.45)" },
      { base: "#f0abfc", shade: "#c026d3", ink: "rgba(255, 255, 255, 0.42)" },
      { base: "#c4b5fd", shade: "#7c3aed", ink: "rgba(255, 255, 255, 0.36)" },
      { base: "#a5f3fc", shade: "#06b6d4", ink: "rgba(15, 23, 42, 0.3)" },
      { base: "#f5d0fe", shade: "#a21caf", ink: "rgba(15, 23, 42, 0.25)" },
    ];
  }
  const e = ext.toLowerCase();
  const neutral: PaletteSet[] = [
    { base: "#f8fafc", shade: "#cbd5e1", ink: "rgba(51, 65, 85, 0.22)" },
    { base: "#f1f5f9", shade: "#94a3b8", ink: "rgba(30, 41, 59, 0.20)" },
    { base: "#e2e8f0", shade: "#94a3b8", ink: "rgba(30, 41, 59, 0.18)" },
  ];
  if (e === "pdf") {
    return [
      ...neutral,
      { base: "#fef2f2", shade: "#fca5a5", ink: "rgba(185, 28, 28, 0.28)" },
      { base: "#fee2e2", shade: "#f87171", ink: "rgba(153, 27, 27, 0.24)" },
    ];
  }
  if (e === "xls" || e === "xlsx" || e === "csv") {
    return [
      ...neutral,
      { base: "#f0fdf4", shade: "#86efac", ink: "rgba(21, 128, 61, 0.26)" },
      { base: "#dcfce7", shade: "#4ade80", ink: "rgba(22, 101, 52, 0.24)" },
    ];
  }
  if (e === "doc" || e === "docx" || e === "txt" || e === "md") {
    return [
      ...neutral,
      { base: "#eff6ff", shade: "#93c5fd", ink: "rgba(29, 78, 216, 0.26)" },
      { base: "#dbeafe", shade: "#60a5fa", ink: "rgba(30, 64, 175, 0.24)" },
    ];
  }
  if (e === "zip" || e === "7z" || e === "rar") {
    return [
      ...neutral,
      { base: "#f5f3ff", shade: "#c4b5fd", ink: "rgba(109, 40, 217, 0.26)" },
    ];
  }
  if (e === "folder") {
    return [
      ...neutral,
      { base: "#fffbeb", shade: "#fcd34d", ink: "rgba(180, 83, 9, 0.26)" },
      { base: "#fef3c7", shade: "#fbbf24", ink: "rgba(146, 64, 14, 0.22)" },
    ];
  }
  return [
    ...neutral,
    { base: "#f0f9ff", shade: "#7dd3fc", ink: "rgba(3, 105, 161, 0.24)" },
  ];
}

function pickBunnyTintAndKind(ext: string, sakura: boolean): { tint: string; kind: number } {
  const e = ext.toLowerCase();
  if (["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp"].includes(e)) {
    return { tint: sakura ? "#f472b6" : "#44cbb6", kind: 2 };
  }
  if (["doc", "docx", "txt", "md", "log", "json"].includes(e)) {
    return { tint: sakura ? "#fb7185" : "#559bfa", kind: 1 };
  }
  if (e === "pdf") {
    return { tint: "#ff8c88", kind: 0 };
  }
  if (["xls", "xlsx", "csv"].includes(e)) {
    return { tint: sakura ? "#f9a8d4" : "#34d399", kind: 0 };
  }
  if (["zip", "rar", "7z"].includes(e)) {
    return { tint: "#a78bfa", kind: 1 };
  }
  return { tint: sakura ? "#f472b6" : "#559bfa", kind: 0 };
}

function relaxHeightfield(heights: Float32Array, iterations = 3) {
  const maxStep = 2.6;
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 1; i < COLS - 1; i++) {
      const diffL = heights[i] - heights[i - 1];
      if (diffL > maxStep) {
        const move = (diffL - maxStep) * 0.42;
        heights[i] -= move;
        heights[i - 1] += move;
      }
      const diffR = heights[i] - heights[i + 1];
      if (diffR > maxStep) {
        const move = (diffR - maxStep) * 0.42;
        heights[i] -= move;
        heights[i + 1] += move;
      }
    }
    heights[0] = Math.min(heights[0], heights[1] + 1.5);
    heights[COLS - 1] = Math.min(heights[COLS - 1], heights[COLS - 2] + 1.5);
  }
}

function sampleSurfaceY(heights: Float32Array, x: number, binW: number, floorY: number): number {
  const colW = binW / COLS;
  const clampedX = Math.max(0, Math.min(binW - 0.01, x));
  const f = clampedX / colW;
  const idx = Math.min(COLS - 2, Math.max(0, Math.floor(f)));
  const t = f - idx;
  const h = heights[idx] * (1 - t) + heights[idx + 1] * t;
  return floorY - h;
}

function sampleSlopeAngle(heights: Float32Array, x: number, binW: number, floorY: number): number {
  const colW = binW / COLS;
  const idx = Math.min(COLS - 2, Math.max(1, Math.floor(x / colW)));
  const yL = floorY - heights[idx - 1];
  const yR = floorY - heights[idx + 1];
  return Math.atan2(yR - yL, colW * 2);
}

function buildGroundedPile(
  itemCount: number,
  binW: number,
  binH: number,
  cyber: boolean
): {
  heights: Float32Array;
  ribbons: PaperRibbon[];
} {
  const heights = new Float32Array(COLS);
  if (itemCount <= 0) return { heights, ribbons: [] };

  const floorY = binH - 3;
  const maxPile = binH * 0.72;
  const targetPeak = Math.min(maxPile, 16 + Math.log2(itemCount + 1) * 10.5);
  const ribbons: PaperRibbon[] = [];
  const mixedPalettes: PaletteSet[] = cyber
    ? getPaperPalettes("cyber", true)
    : [
        ...getPaperPalettes("doc", false),
        ...getPaperPalettes("pdf", false),
        ...getPaperPalettes("folder", false),
        ...getPaperPalettes("xls", false),
      ];

  const peakCenter = COLS * (0.48 + (Math.random() - 0.5) * 0.06);
  const spread = COLS * 0.34;
  for (let i = 0; i < COLS; i++) {
    const d = (i - peakCenter) / spread;
    const bell = Math.exp(-0.5 * d * d);
    const edgeFloor = targetPeak * 0.24;
    const ripple = Math.sin(i * 0.55) * 1.4 + Math.cos(i * 0.9) * 1.0;
    heights[i] = Math.max(
      4,
      Math.min(maxPile, edgeFloor + (targetPeak - edgeFloor) * bell + ripple)
    );
  }
  relaxHeightfield(heights, 5);

  const totalRibbons = Math.min(135, Math.max(26, Math.round(targetPeak * 2.1)));
  for (let i = 0; i < totalRibbons; i++) {
    const layerRatio = i / totalRibbons;
    const margin = 12;
    const x = margin + Math.random() * Math.max(20, binW - margin * 2);
    const surfaceY = sampleSurfaceY(heights, x, binW, floorY);
    const localHeight = floorY - surfaceY;

    const y =
      layerRatio > 0.72
        ? surfaceY + 1 + Math.random() * 5
        : floorY - 2 - Math.random() * Math.max(4, localHeight - 2);

    const slope = sampleSlopeAngle(heights, x, binW, floorY);
    const restAngle = slope + (Math.random() - 0.5) * 0.52;
    const pal = mixedPalettes[i % mixedPalettes.length];

    ribbons.push({
      x,
      y: Math.min(floorY - 2, Math.max(surfaceY, y)),
      vx: 0,
      vy: 0,
      width: 3.1 + Math.random() * 1.6,
      length: 18 + Math.random() * 14,
      curl: (Math.random() - 0.5) * 7.5,
      angle: restAngle,
      vAngle: 0,
      flutterPhase: Math.random() * Math.PI * 2,
      flutterFreq: 0.08,
      color: pal.base,
      shadeColor: pal.shade,
      inkColor: pal.ink,
      alpha: 0.82 + layerRatio * 0.16,
      depth: 0.35 + layerRatio * 0.65,
      state: "settled",
      extrudeProgress: 1,
      extrudeSpeed: 0,
      delayFrames: 0,
      suckDelay: 0,
    });
  }

  return { heights, ribbons };
}

function drawPaperRibbon(ctx: CanvasRenderingContext2D, r: PaperRibbon, cyber: boolean) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, r.alpha);

  if (r.state === "extruding") {
    const curLen = Math.max(2, r.length * 1.35 * r.extrudeProgress);
    const sway = Math.sin(r.flutterPhase) * 1.8 * r.extrudeProgress;
    ctx.translate(r.x, 0);

    ctx.lineCap = "round";
    ctx.lineWidth = r.width;
    ctx.strokeStyle = r.color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(r.curl * 0.45 + sway, curLen * 0.55, sway * 1.2, curLen);
    ctx.stroke();

    ctx.lineWidth = 0.8;
    ctx.strokeStyle = r.shadeColor;
    ctx.beginPath();
    ctx.moveTo(r.width * 0.38, 0);
    ctx.quadraticCurveTo(
      r.curl * 0.45 + sway + r.width * 0.38,
      curLen * 0.55,
      sway * 1.2 + r.width * 0.38,
      curLen
    );
    ctx.stroke();

    ctx.restore();
    return;
  }

  ctx.translate(r.x, r.y);
  ctx.rotate(r.angle);

  const halfL = r.length * 0.5;
  const ctrlY = r.curl;

  ctx.save();
  ctx.translate(0.5, 1.5);
  ctx.strokeStyle = cyber
    ? `rgba(8, 12, 28, ${0.28 + r.depth * 0.18})`
    : `rgba(4, 8, 16, ${0.18 + r.depth * 0.16})`;
  ctx.lineWidth = r.width + 0.6;
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.moveTo(-halfL, 0);
  ctx.quadraticCurveTo(0, ctrlY, halfL, 0);
  ctx.stroke();
  ctx.restore();

  const grad = ctx.createLinearGradient(-halfL, -2, halfL, 2);
  if (r.depth < 0.6) {
    grad.addColorStop(0, r.shadeColor);
    grad.addColorStop(0.5, r.color);
    grad.addColorStop(1, r.shadeColor);
  } else {
    grad.addColorStop(0, r.color);
    grad.addColorStop(0.45, cyber ? "#f5f3ff" : "#ffffff");
    grad.addColorStop(1, r.shadeColor);
  }

  ctx.strokeStyle = grad;
  ctx.lineWidth = r.width;
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.moveTo(-halfL, 0);
  ctx.quadraticCurveTo(0, ctrlY, halfL, 0);
  ctx.stroke();

  ctx.strokeStyle = r.inkColor;
  ctx.lineWidth = Math.max(1, r.width * 0.35);
  ctx.setLineDash([3.2, 2.8]);
  ctx.beginPath();
  ctx.moveTo(-halfL + 2.5, 0);
  ctx.quadraticCurveTo(0, ctrlY, halfL - 2.5, 0);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.restore();
}

// ==================== BUNNY STAGE GEOMETRY CONSTANTS ====================
const BUNNY_STAGE_W = 760;
const BUNNY_STAGE_H = 740;
const BUNNY_MS = 640;
const BUNNY_MX = (BUNNY_STAGE_W - BUNNY_MS) / 2; // 60
const BUNNY_MY = 82;
const BUNNY_SF = BUNNY_MS / 1254;
const BUNNY_LIP = BUNNY_MY + 537 * BUNNY_SF;
const BUNNY_BIN_W = 1083 * BUNNY_SF;
const BUNNY_BIN_H = 418 * BUNNY_SF;
const BUNNY_BX = BUNNY_STAGE_W / 2 - BUNNY_BIN_W / 2;
const BUNNY_BY = BUNNY_MY + 689 * BUNNY_SF;

export const ShredderWidget: React.FC<ShredderWidgetProps> = ({
  pos,
  width,
  height,
  compact,
  snapToGrid,
  skin,
  repelled,
  soundEnabled,
  recycleInfo,
  osDrag,
  pointerHover,
  shredTrigger,
  onChangePos,
  onChangeSkin,
  onDragLockChange,
  onToggleSound,
  onShredExternalPaths,
  onEmptyRecycleBin,
  onOpenRecycleBin,
}) => {
  const bunnyMode = isBunnySkin(skin);
  const sakuraMode = skin === "bunny_sakura";
  const cyberMode = skin === "cyber_neon";

  const cardRef = useRef<HTMLElement>(null);
  const fluentCanvasRef = useRef<HTMLCanvasElement>(null);
  const fluentBinWrapRef = useRef<HTMLDivElement>(null);
  const bunnyCanvasRef = useRef<HTMLCanvasElement>(null);
  const bunnyStageRef = useRef<HTMLDivElement>(null);
  const bunnyImgRef = useRef<HTMLImageElement | null>(null);
  const bunnyBinRef = useRef<PaperBin3D | null>(null);
  const bunnyJobRef = useRef<BunnyShredJob | null>(null);
  const bunnySparkleRef = useRef<number>(0);

  const binDimRef = useRef<{ w: number; h: number }>({ w: 266, h: 128 });
  const heightsRef = useRef<Float32Array>(new Float32Array(COLS));
  const ribbonsRef = useRef<PaperRibbon[]>([]);
  const dustRef = useRef<DustMote[]>([]);
  const phaseRef = useRef<"idle" | "shredding" | "emptying">("idle");
  const lastOsDropHandledRef = useRef<string>("");
  const lastSyncedCountRef = useRef<number>(-1);
  const lastSyncedSkinRef = useRef<ShredderSkin>(skin);
  const windAccelRef = useRef<number>(0);
  const armedRef = useRef<boolean>(false);

  const [dragging, setDragging] = useState(false);
  const [hoverDrop, setHoverDrop] = useState(false);
  const [phase, setPhase] = useState<"idle" | "shredding" | "emptying">("idle");
  const [feedingCard, setFeedingCard] = useState<FeedingCard | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [bunnyImgReady, setBunnyImgReady] = useState(false);
  const [bunnyHasPaper, setBunnyHasPaper] = useState(false);

  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; lastX: number } | null>(
    null
  );
  const resizeRef = useRef<{ sx: number; sy: number; ow: number; oh: number } | null>(null);
  const confirmTimerRef = useRef<number | null>(null);

  const isArmed = hoverDrop || pointerHover;
  armedRef.current = isArmed;

  const updatePhase = useCallback((next: "idle" | "shredding" | "emptying") => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  // Preload Bunny PNG once
  useEffect(() => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      bunnyImgRef.current = img;
      setBunnyImgReady(true);
    };
    img.src = bunnyShredderImg;
  }, []);

  // Ensure PaperBin3D instance exists for bunny mode
  const getBunnyBin = useCallback(() => {
    if (!bunnyBinRef.current) {
      bunnyBinRef.current = new PaperBin3D(BUNNY_BIN_W, BUNNY_BIN_H, 846);
    }
    return bunnyBinRef.current;
  }, []);

  // Sync baseline paper pile with real Windows Recycle Bin count & skin palette
  useEffect(() => {
    if (phaseRef.current !== "idle") return;
    const skinChanged = lastSyncedSkinRef.current !== skin;
    lastSyncedSkinRef.current = skin;

    if (bunnyMode) {
      const bin = getBunnyBin();
      if (recycleInfo.itemCount === 0) {
        if (bin.items.length > 0 || lastSyncedCountRef.current !== 0) {
          bin.reset();
          setBunnyHasPaper(false);
          lastSyncedCountRef.current = 0;
        }
      } else if (skinChanged || lastSyncedCountRef.current <= 0 || bin.items.length === 0) {
        const layers = Math.min(5, Math.max(1, Math.ceil(Math.log2(recycleInfo.itemCount + 1))));
        bin.seedSettledLayers(layers, sakuraMode ? "sakura" : "blue");
        setBunnyHasPaper(true);
        lastSyncedCountRef.current = recycleInfo.itemCount;
      }
      return;
    }

    // Fluent / Cyber heightfield sync
    const { w, h } = binDimRef.current;
    if (recycleInfo.itemCount === 0) {
      heightsRef.current = new Float32Array(COLS);
      ribbonsRef.current = [];
      lastSyncedCountRef.current = 0;
    } else if (skinChanged || lastSyncedCountRef.current <= 0 || ribbonsRef.current.length === 0) {
      const built = buildGroundedPile(recycleInfo.itemCount, w, h, cyberMode);
      heightsRef.current = built.heights;
      ribbonsRef.current = built.ribbons;
      lastSyncedCountRef.current = recycleInfo.itemCount;
    }
  }, [recycleInfo.itemCount, skin, bunnyMode, sakuraMode, cyberMode, getBunnyBin]);

  // Spawn Fluent / Cyber parallel ribbons
  const spawnShredWave = useCallback(
    (ext: string, count = 16) => {
      const { w: binW } = binDimRef.current;
      const palettes = getPaperPalettes(ext, cyberMode);
      const slotLeft = Math.max(20, binW * 0.11);
      const slotSpan = Math.max(60, binW - slotLeft * 2);

      const newRibbons: PaperRibbon[] = [];
      for (let i = 0; i < count; i++) {
        const slotFrac = (i + 0.5) / count;
        const x = slotLeft + slotFrac * slotSpan + (Math.random() - 0.5) * 4;
        const pal = palettes[i % palettes.length];
        newRibbons.push({
          x,
          y: 0,
          vx: (Math.random() - 0.5) * 0.45,
          vy: 0.65 + Math.random() * 0.45,
          width: 3.1 + Math.random() * 1.2,
          length: 20 + Math.random() * 12,
          curl: (Math.random() - 0.5) * 7.5,
          angle: Math.PI / 2 + (Math.random() - 0.5) * 0.25,
          vAngle: (Math.random() - 0.5) * 0.08,
          flutterPhase: Math.random() * Math.PI * 2,
          flutterFreq: 0.11 + Math.random() * 0.07,
          color: pal.base,
          shadeColor: pal.shade,
          inkColor: pal.ink,
          alpha: 0.96,
          depth: 0.78 + Math.random() * 0.22,
          state: "extruding",
          extrudeProgress: 0,
          extrudeSpeed: 0.042 + Math.random() * 0.022,
          delayFrames: Math.floor(Math.random() * 12),
          suckDelay: 0,
        });
      }

      for (let j = 0; j < 10; j++) {
        dustRef.current.push({
          x: slotLeft + Math.random() * slotSpan,
          y: 4 + Math.random() * 10,
          vx: (Math.random() - 0.5) * 0.6,
          vy: 0.25 + Math.random() * 0.45,
          r: 0.8 + Math.random() * 1.1,
          alpha: 0.55 + Math.random() * 0.3,
          color: cyberMode ? "#f0abfc" : "#e0f2fe",
        });
      }

      ribbonsRef.current = [...ribbonsRef.current, ...newRibbons].slice(-165);
    },
    [cyberMode]
  );

  // ==================== BUNNY 3D SHREDDER 60FPS CANVAS ENGINE ====================
  useEffect(() => {
    if (pos.collapsed || !bunnyMode) return;
    const canvas = bunnyCanvasRef.current;
    const stage = bunnyStageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const bin = getBunnyBin();
    let cssW = 260;
    let cssH = 250;

    const syncSize = () => {
      const r = stage.getBoundingClientRect();
      cssW = Math.max(120, Math.round(r.width));
      cssH = Math.max(120, Math.round(r.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncSize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSize) : null;
    ro?.observe(stage);

    let rafId = 0;
    let last = performance.now();
    let elapsed = 0;
    let running = !document.hidden;

    const frame = (now: number) => {
      if (!running) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      elapsed += dt;

      bin.update(dt);
      const job = bunnyJobRef.current;
      let isCutting = false;
      let hopY = 0;
      let vibX = 0;
      let vibY = 0;

      if (job) {
        job.age += dt;
        // Start spawning 3D strips once the note enters the lip
        if (job.age >= 0.38 && !job.startedBin) {
          job.startedBin = true;
          bin.start(job.tint, sakuraMode ? "sakura" : "blue");
          setBunnyHasPaper(true);
        }
        if (job.age >= 0.36 && job.age <= 1.62) {
          isCutting = true;
          vibX = Math.sin(elapsed * 92) * 2.6 + Math.cos(elapsed * 58) * 1.4;
          vibY = Math.cos(elapsed * 78) * 1.7;
        }
        if (job.age > 1.62 && job.age <= 2.15) {
          const hp = (job.age - 1.62) / 0.53;
          hopY = -Math.sin(hp * Math.PI) * 10;
          if (bunnySparkleRef.current <= 0 && hp < 0.15) {
            bunnySparkleRef.current = 0.72;
          }
        }
        if (job.age >= 2.2) {
          bunnyJobRef.current = null;
          if (phaseRef.current === "shredding") updatePhase("idle");
        }
      }

      if (bunnySparkleRef.current > 0) {
        bunnySparkleRef.current = Math.max(0, bunnySparkleRef.current - dt);
      }

      ctx.clearRect(0, 0, cssW, cssH);

      // Fit virtual 760x740 bunny stage smoothly into any resized container
      const scale = Math.min(cssW / BUNNY_STAGE_W, cssH / BUNNY_STAGE_H);
      const offX = (cssW - BUNNY_STAGE_W * scale) * 0.5;
      const offY = (cssH - BUNNY_STAGE_H * scale) * 0.5;

      ctx.save();
      ctx.translate(offX, offY);
      ctx.scale(scale, scale);

      // Soft ambient floor shadow beneath bunny
      const shGrad = ctx.createRadialGradient(
        BUNNY_STAGE_W * 0.5,
        BUNNY_MY + BUNNY_MS - 26,
        30,
        BUNNY_STAGE_W * 0.5,
        BUNNY_MY + BUNNY_MS - 26,
        290
      );
      shGrad.addColorStop(
        0,
        sakuraMode ? "rgba(190, 82, 134, 0.24)" : "rgba(38, 108, 178, 0.24)"
      );
      shGrad.addColorStop(1, "rgba(38, 108, 178, 0)");
      ctx.fillStyle = shGrad;
      ctx.beginPath();
      ctx.ellipse(BUNNY_STAGE_W * 0.5, BUNNY_MY + BUNNY_MS - 26, 278, 26, 0, 0, Math.PI * 2);
      ctx.fill();

      // Apply subtle tremor / hop to the machine & bin together
      ctx.save();
      ctx.translate(vibX, vibY + hopY);

      // 1. Backlit interior bin shadow behind the 3D ribbons
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(BUNNY_BX + 8, BUNNY_BY + 4, BUNNY_BIN_W - 16, BUNNY_BIN_H - 12, 34);
      const bgBin = ctx.createLinearGradient(0, BUNNY_BY, 0, BUNNY_BY + BUNNY_BIN_H);
      if (sakuraMode) {
        bgBin.addColorStop(0, "rgba(255, 228, 240, 0.72)");
        bgBin.addColorStop(1, "rgba(251, 207, 232, 0.55)");
      } else {
        bgBin.addColorStop(0, "rgba(219, 240, 255, 0.75)");
        bgBin.addColorStop(1, "rgba(186, 226, 253, 0.55)");
      }
      ctx.fillStyle = bgBin;
      ctx.fill();
      ctx.restore();

      // 2. Render 3D Twisted Ribbons clipped cleanly inside the transparent bunny paper bin!
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(BUNNY_BX + 6, BUNNY_BY + 2, BUNNY_BIN_W - 12, BUNNY_BIN_H - 8, 36);
      ctx.clip();
      ctx.translate(BUNNY_BX, BUNNY_BY);
      bin.draw(ctx);
      ctx.restore();

      // 3. Draw the kawaii 3D Bunny Machine PNG on top (transparent bin window reveals ribbons inside!)
      const img = bunnyImgRef.current;
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        if (sakuraMode) {
          ctx.filter = "hue-rotate(138deg) saturate(1.12) brightness(1.03)";
        }
        ctx.drawImage(img, BUNNY_MX, BUNNY_MY, BUNNY_MS, BUNNY_MS);
        ctx.restore();
      }

      // 4. Feed-slot glow & animated laser/blade teeth when armed or cutting
      const slotX = BUNNY_MX + 172 * BUNNY_SF;
      const slotY = BUNNY_MY + 507 * BUNNY_SF;
      const slotW = 910 * BUNNY_SF;
      const slotH = 51 * BUNNY_SF;
      const armed = armedRef.current;

      if (isCutting || armed) {
        const pulse = 0.55 + 0.45 * Math.sin(elapsed * (isCutting ? 24 : 7));
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(slotX + 12, slotY + 10, slotW - 24, slotH - 18, 12);
        const glowColor = isCutting
          ? sakuraMode
            ? `rgba(255, 114, 182, ${0.55 + pulse * 0.35})`
            : `rgba(56, 232, 255, ${0.55 + pulse * 0.35})`
          : sakuraMode
          ? `rgba(251, 146, 60, ${0.42 + pulse * 0.3})`
          : `rgba(251, 191, 36, ${0.42 + pulse * 0.3})`;
        ctx.fillStyle = glowColor;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 18;
        ctx.fill();

        if (isCutting) {
          // Animated horizontal cutter teeth glints
          ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
          ctx.lineWidth = 3;
          ctx.setLineDash([12, 16]);
          ctx.lineDashOffset = -elapsed * 180;
          ctx.beginPath();
          ctx.moveTo(slotX + 24, slotY + slotH * 0.52);
          ctx.lineTo(slotX + slotW - 24, slotY + slotH * 0.52);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }

      // 5. Cheek Status LED glow on right side of bunny chassis
      const ledX = BUNNY_MX + 1103 * BUNNY_SF;
      const ledY = BUNNY_MY + 402 * BUNNY_SF;
      const ledColor =
        phaseRef.current === "shredding"
          ? sakuraMode
            ? "#fb7185"
            : "#22d3ee"
          : phaseRef.current === "emptying"
          ? "#38bdf8"
          : armed
          ? "#fbbf24"
          : "#34d399";
      const ledPulse = 0.65 + 0.35 * Math.sin(elapsed * (isCutting ? 18 : 3.5));
      ctx.save();
      const lg = ctx.createRadialGradient(ledX, ledY, 1, ledX, ledY, 19);
      lg.addColorStop(0, ledColor);
      lg.addColorStop(0.5, `${ledColor}66`);
      lg.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = ledPulse;
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(ledX, ledY, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 6. Descending Illustrated Paper Note clipped cleanly ABOVE the feed slot lip!
      if (job && job.age < 1.66) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, -120, BUNNY_STAGE_W, BUNNY_LIP + 120);
        ctx.clip();

        let noteY = BUNNY_LIP;
        let rot = 0;
        let scaleNote = 0.92;
        if (job.age < 0.38) {
          // Drop smoothly from above into the feed slot lip
          const p = job.age / 0.38;
          const ease = 1 - Math.pow(1 - p, 3);
          noteY = BUNNY_LIP - 210 * (1 - ease);
          rot = (1 - ease) * -0.14;
          scaleNote = 0.96 - 0.04 * ease;
        } else {
          // Steadily pull downward through the cutter slot with subtle flutter
          const f = Math.min(1, (job.age - 0.38) / 1.24);
          noteY = BUNNY_LIP + f * 298;
          rot = Math.sin(elapsed * 42) * 0.015;
          scaleNote = 0.92;
        }

        drawIllustratedNote(
          ctx,
          BUNNY_STAGE_W * 0.5,
          noteY,
          rot,
          job.kind,
          job.tint,
          job.name,
          scaleNote
        );
        ctx.restore();
      }

      // 7. Celebration sparkle stars popping around bunny ears after shred completes!
      if (bunnySparkleRef.current > 0) {
        const sp = 1 - bunnySparkleRef.current / 0.72;
        const alpha = sp < 0.25 ? sp / 0.25 : Math.max(0, 1 - (sp - 0.25) / 0.75);
        const stars = [
          { x: 185, y: 120 - sp * 34, r: 24 * (0.6 + 0.5 * Math.sin(sp * Math.PI)), c: sakuraMode ? "#fb7185" : "#ffd166" },
          { x: 575, y: 112 - sp * 38, r: 22 * (0.6 + 0.5 * Math.sin(sp * Math.PI)), c: sakuraMode ? "#f472b6" : "#67e8f9" },
          { x: 240, y: 66 - sp * 28, r: 15 * (0.7 + 0.4 * Math.sin(sp * Math.PI)), c: "#fff5b8" },
          { x: 522, y: 62 - sp * 30, r: 16 * (0.7 + 0.4 * Math.sin(sp * Math.PI)), c: sakuraMode ? "#fbcfe8" : "#bae6fd" },
        ];
        ctx.save();
        ctx.globalAlpha = alpha;
        for (const s of stars) {
          drawSparkleStar(ctx, s.x, s.y, s.r, s.c);
        }
        ctx.restore();
      }

      ctx.restore(); // end machine tremor/hop
      ctx.restore(); // end virtual stage fit

      rafId = requestAnimationFrame(frame);
    };

    const onVis = () => {
      if (document.hidden) {
        running = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        running = true;
        last = performance.now();
        if (!rafId) rafId = requestAnimationFrame(frame);
      }
    };

    document.addEventListener("visibilitychange", onVis);
    if (running) {
      last = performance.now();
      rafId = requestAnimationFrame(frame);
    }

    return () => {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
      ro?.disconnect();
    };
  }, [pos.collapsed, bunnyMode, sakuraMode, bunnyImgReady, getBunnyBin, updatePhase]);

  // ==================== FLUENT / CYBER HEIGHTFIELD 60FPS CANVAS ENGINE ====================
  useEffect(() => {
    if (pos.collapsed || bunnyMode) return;
    const canvas = fluentCanvasRef.current;
    const wrap = fluentBinWrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const syncBinSize = () => {
      const r = wrap.getBoundingClientRect();
      const nw = Math.max(160, Math.round(r.width));
      const nh = Math.max(82, Math.round(r.height));
      const prev = binDimRef.current;
      const sx = prev.w > 0 ? nw / prev.w : 1;
      const sy = prev.h > 0 ? nh / prev.h : 1;

      if (Math.abs(nw - prev.w) > 1 || Math.abs(nh - prev.h) > 1) {
        // Rescale existing settled ribbons & heightfield smoothly so resizing never leaves floating strips!
        for (let i = 0; i < COLS; i++) {
          heightsRef.current[i] = Math.min(nh * 0.72, heightsRef.current[i] * sy);
        }
        for (const rb of ribbonsRef.current) {
          rb.x *= sx;
          rb.y *= sy;
        }
        binDimRef.current = { w: nw, h: nh };
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(nw * dpr);
      canvas.height = Math.round(nh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncBinSize();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncBinSize) : null;
    ro?.observe(wrap);

    let rafId = 0;
    let tick = 0;

    const renderFrame = () => {
      tick++;
      const { w: binW, h: binH } = binDimRef.current;
      const floorY = binH - 3;
      const colW = binW / COLS;
      const maxPile = binH * 0.72;

      ctx.clearRect(0, 0, binW, binH);

      const curPhase = phaseRef.current;
      const heights = heightsRef.current;
      const ribbons = ribbonsRef.current;

      windAccelRef.current *= 0.86;

      // Subtle cyber neon grid lines inside bin
      if (cyberMode) {
        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.10)";
        ctx.lineWidth = 1;
        for (let gx = 24; gx < binW; gx += 24) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, binH);
          ctx.stroke();
        }
        for (let gy = 24; gy < binH; gy += 24) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(binW, gy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 1. Top shadow under cutter slot
      const topShadow = ctx.createLinearGradient(0, 0, 0, 18);
      topShadow.addColorStop(0, "rgba(0, 0, 0, 0.44)");
      topShadow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = topShadow;
      ctx.fillRect(0, 0, binW, 18);

      // 2. Cutting glow beam
      if (curPhase === "shredding") {
        const pulse = 0.28 + 0.22 * Math.sin(tick * 0.35);
        const beam = ctx.createLinearGradient(0, 0, 0, 28);
        beam.addColorStop(
          0,
          cyberMode ? `rgba(232, 121, 249, ${pulse + 0.14})` : `rgba(96, 205, 255, ${pulse})`
        );
        beam.addColorStop(1, "rgba(96, 205, 255, 0)");
        ctx.fillStyle = beam;
        ctx.fillRect(18, 0, binW - 36, 28);
      }

      // 3. Swirling aerodynamic vortex during empty
      if (curPhase === "emptying") {
        for (let i = 0; i < COLS; i++) {
          heights[i] = Math.max(0, heights[i] * 0.92 - 0.35);
        }

        const cx = binW / 2;
        const cy = binH * 0.56;
        const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.min(binW, binH) * 0.55);
        glow.addColorStop(0, cyberMode ? "rgba(232, 121, 249, 0.38)" : "rgba(96, 205, 255, 0.32)");
        glow.addColorStop(0.55, cyberMode ? "rgba(34, 211, 238, 0.14)" : "rgba(56, 189, 248, 0.10)");
        glow.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.min(binW, binH) * 0.55, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tick * 0.16);
        ctx.strokeStyle = cyberMode ? "rgba(240, 171, 252, 0.35)" : "rgba(186, 230, 253, 0.24)";
        ctx.lineWidth = 1.25;
        for (let ring = 0; ring < 3; ring++) {
          const rad = 18 + ring * 16;
          ctx.beginPath();
          ctx.arc(0, 0, rad, ring * 2.1, ring * 2.1 + 1.5);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Packed paper bed backdrop
      let maxH = 0;
      for (let i = 0; i < COLS; i++) {
        if (heights[i] > maxH) maxH = heights[i];
      }
      if (maxH > 1.5) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, binH);
        ctx.lineTo(0, floorY - heights[0] * 0.85);
        for (let i = 0; i < COLS; i++) {
          const px = (i + 0.5) * colW;
          const py = floorY - heights[i] * 0.88;
          ctx.lineTo(px, py);
        }
        ctx.lineTo(binW, floorY - heights[COLS - 1] * 0.85);
        ctx.lineTo(binW, binH);
        ctx.closePath();

        const bedGrad = ctx.createLinearGradient(0, floorY - maxH, 0, binH);
        if (cyberMode) {
          bedGrad.addColorStop(0, "rgba(103, 232, 249, 0.28)");
          bedGrad.addColorStop(0.5, "rgba(168, 85, 247, 0.34)");
          bedGrad.addColorStop(1, "rgba(15, 23, 42, 0.72)");
        } else {
          bedGrad.addColorStop(0, "rgba(226, 232, 240, 0.34)");
          bedGrad.addColorStop(0.45, "rgba(148, 163, 184, 0.42)");
          bedGrad.addColorStop(1, "rgba(51, 65, 85, 0.58)");
        }
        ctx.fillStyle = bedGrad;
        ctx.fill();
        ctx.restore();
      }

      // 5. Physics update & render
      let heightDirty = false;
      for (let i = ribbons.length - 1; i >= 0; i--) {
        const r = ribbons[i];

        if (r.state === "sucking") {
          if (r.suckDelay > 0) {
            r.suckDelay--;
          } else {
            const cx = binW / 2;
            const cy = binH * 0.56;
            const dx = cx - r.x;
            const dy = cy - r.y;
            const dist = Math.hypot(dx, dy) + 1;
            const swirl = 2.4;
            const pull = 2.0;
            r.vx = r.vx * 0.84 + (dx / dist) * pull - (dy / dist) * swirl;
            r.vy = r.vy * 0.84 + (dy / dist) * pull + (dx / dist) * swirl;
            r.x += r.vx;
            r.y += r.vy;
            r.angle += 0.24;
            r.alpha -= 0.026;

            if (r.alpha <= 0.02 || dist < 9) {
              ribbons.splice(i, 1);
              continue;
            }
          }
        } else if (r.state === "extruding") {
          if (r.delayFrames > 0) {
            r.delayFrames--;
            continue;
          }
          r.flutterPhase += 0.22;
          r.extrudeProgress += r.extrudeSpeed;
          if (r.extrudeProgress >= 1) {
            r.state = "falling";
            r.y = r.length * 0.65;
            r.vy = 0.85 + Math.random() * 0.4;
            r.vx = (Math.random() - 0.5) * 0.55;
            r.angle = Math.PI * 0.5 + (Math.random() - 0.5) * 0.35;
          }
        } else if (r.state === "falling") {
          r.flutterPhase += r.flutterFreq;
          const flatFactor = Math.abs(Math.cos(r.angle));
          const gravity = 0.068;
          const terminalVy = 2.15 - flatFactor * 0.95;
          r.vy = Math.min(terminalVy, r.vy + gravity);
          r.vy *= 0.97;

          const flutterLift = Math.sin(r.flutterPhase) * (0.55 + flatFactor * 0.45);
          r.vx = r.vx * 0.95 + flutterLift * 0.14 + windAccelRef.current * 0.25;
          r.x += r.vx;
          r.y += r.vy;

          const targetGlideAngle = Math.sin(r.flutterPhase) * 0.48;
          r.vAngle = r.vAngle * 0.92 + (targetGlideAngle - r.angle) * 0.045;
          r.angle += r.vAngle;

          const wallPad = 11;
          if (r.x < wallPad) {
            r.x = wallPad;
            r.vx = Math.abs(r.vx) * 0.45;
          } else if (r.x > binW - wallPad) {
            r.x = binW - wallPad;
            r.vx = -Math.abs(r.vx) * 0.45;
          }

          const surfaceY = sampleSurfaceY(heights, r.x, binW, floorY);
          if (r.y >= surfaceY - 1) {
            r.y = surfaceY;
            r.state = "settled";
            r.vx = 0;
            r.vy = 0;
            r.vAngle = 0;

            const slope = sampleSlopeAngle(heights, r.x, binW, floorY);
            r.angle = slope + (Math.random() - 0.5) * 0.34;

            const col = Math.min(COLS - 1, Math.max(0, Math.floor(r.x / colW)));
            const deposit = 0.95;
            heights[col] = Math.min(maxPile, heights[col] + deposit);
            if (col > 0) heights[col - 1] = Math.min(maxPile, heights[col - 1] + deposit * 0.45);
            if (col < COLS - 1) heights[col + 1] = Math.min(maxPile, heights[col + 1] + deposit * 0.45);
            heightDirty = true;
          }
        }

        drawPaperRibbon(ctx, r, cyberMode);
      }

      if (heightDirty) {
        relaxHeightfield(heights, 2);
      }

      // 6. Dust motes
      const dust = dustRef.current;
      for (let i = dust.length - 1; i >= 0; i--) {
        const d = dust[i];
        d.x += d.vx + Math.sin(tick * 0.07 + i) * 0.18 + windAccelRef.current * 0.18;
        d.y += d.vy;
        d.alpha -= 0.008;
        if (d.alpha <= 0.02 || d.y > binH) {
          dust.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = d.alpha;
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [pos.collapsed, bunnyMode, cyberMode]);

  // Trigger visual shred sequence helper (skin-aware!)
  const fireShredVisual = useCallback(
    (card: { id: number; name: string; ext: string; iconDataUrl: string | null }) => {
      setConfirmEmpty(false);
      updatePhase("shredding");

      if (bunnyMode) {
        const { tint, kind } = pickBunnyTintAndKind(card.ext, sakuraMode);
        bunnyJobRef.current = {
          name: card.name,
          tint,
          kind,
          age: 0,
          startedBin: false,
        };
        if (soundEnabled) playBunnyFoley("feed");
        const t = window.setTimeout(() => {
          if (phaseRef.current === "shredding") updatePhase("idle");
        }, 2250);
        return [t];
      }

      setFeedingCard(card);
      if (soundEnabled) playShredSound();

      spawnShredWave(card.ext, 14);
      const t1 = window.setTimeout(() => spawnShredWave(card.ext, 10), 340);
      const t2 = window.setTimeout(() => {
        setFeedingCard(null);
        updatePhase("idle");
      }, 1200);
      return [t1, t2];
    },
    [bunnyMode, sakuraMode, soundEnabled, spawnShredWave, updatePhase]
  );

  // Trigger when App drops an icon via Pointer Drag or Context Menu
  useEffect(() => {
    if (!shredTrigger) return;
    const timers = fireShredVisual(shredTrigger);
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [shredTrigger, fireShredVisual]);

  // Handle External OS File Drag-and-Drop (from Windows Explorer onto Shredder!)
  useEffect(() => {
    if (!osDrag || pos.collapsed) {
      setHoverDrop(false);
      return;
    }

    if (osDrag.kind === "leave") {
      setHoverDrop(false);
      return;
    }

    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;

    const dpr = window.devicePixelRatio || 1;
    const cssX = osDrag.x / dpr;
    const cssY = osDrag.y / dpr;
    const inside =
      cssX >= rect.left - 10 &&
      cssX <= rect.right + 10 &&
      cssY >= rect.top - 10 &&
      cssY <= rect.bottom + 10;

    if (osDrag.kind === "enter" || osDrag.kind === "over") {
      setHoverDrop(inside);
    } else if (osDrag.kind === "drop") {
      setHoverDrop(false);
      if (inside && osDrag.paths.length > 0) {
        const dropKey = `${osDrag.paths.join("|")}@${Math.round(osDrag.x)},${Math.round(osDrag.y)}`;
        if (lastOsDropHandledRef.current === dropKey) return;
        lastOsDropHandledRef.current = dropKey;
        window.setTimeout(() => {
          if (lastOsDropHandledRef.current === dropKey) lastOsDropHandledRef.current = "";
        }, 600);

        const firstPath = osDrag.paths[0];
        const baseName = firstPath.split(/[\\/]/).pop() || "文件";
        const ext = baseName.includes(".") ? baseName.split(".").pop() || "file" : "folder";
        const label =
          osDrag.paths.length > 1 ? `${baseName} 等 ${osDrag.paths.length} 项` : baseName;

        fireShredVisual({ id: Date.now(), name: label, ext, iconDataUrl: null });
        onShredExternalPaths(osDrag.paths);
      }
    }
  }, [osDrag, pos.collapsed, fireShredVisual, onShredExternalPaths]);

  // Drag to reposition Shredder Widget
  const handleHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
    onDragLockChange(true);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, lastX: e.clientX };

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const stepDx = ev.clientX - dragRef.current.lastX;
      dragRef.current.lastX = ev.clientX;
      windAccelRef.current = Math.max(-2.5, Math.min(2.5, -stepDx * 0.12));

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

  // Skin-aware bounded resize (aspect-locked for Bunny skins; free bounded resize for Fluent/Cyber)
  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pos.collapsed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onDragLockChange(true);
    resizeRef.current = { sx: e.clientX, sy: e.clientY, ow: width, oh: height };

    const onMove = (ev: PointerEvent) => {
      if (!resizeRef.current) return;
      const bounds = getWidgetBounds("shredder", window.innerWidth, window.innerHeight, skin);
      const dw = ev.clientX - resizeRef.current.sx;
      const dh = ev.clientY - resizeRef.current.sy;

      if (bounds.aspectRatio) {
        const deltaW =
          Math.abs(dw) >= Math.abs(dh * BUNNY_SHREDDER_ASPECT)
            ? dw
            : dh * BUNNY_SHREDDER_ASPECT;
        const maxWByVp = Math.min(
          bounds.maxW,
          window.innerWidth - pos.x - 12,
          Math.floor((window.innerHeight - pos.y - 12) * BUNNY_SHREDDER_ASPECT)
        );
        const safeMaxW = Math.max(bounds.minW, maxWByVp);
        const rawW = snapToGrid
          ? Math.round((resizeRef.current.ow + deltaW) / 8) * 8
          : Math.round(resizeRef.current.ow + deltaW);
        const nw = Math.max(bounds.minW, Math.min(safeMaxW, rawW));
        const nh = Math.round(nw / BUNNY_SHREDDER_ASPECT);
        onChangePos({ ...pos, width: nw, height: nh });
      } else {
        const maxW = Math.max(bounds.minW, Math.min(bounds.maxW, window.innerWidth - pos.x - 12));
        const maxH = Math.max(bounds.minH, Math.min(bounds.maxH, window.innerHeight - pos.y - 12));
        const nw = Math.max(
          bounds.minW,
          Math.min(maxW, snap(resizeRef.current.ow + dw, snapToGrid))
        );
        const nh = Math.max(
          bounds.minH,
          Math.min(maxH, snap(resizeRef.current.oh + dh, snapToGrid))
        );
        onChangePos({ ...pos, width: nw, height: nh });
      }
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

  // Click "清理碎纸屑" -> Arm 2-step confirmation -> Empty Recycle Bin
  const handleEmptyClick = async () => {
    if (phase !== "idle") return;
    const hasVisualPaper = bunnyMode ? bunnyHasPaper : ribbonsRef.current.length > 0;
    if (recycleInfo.itemCount === 0 && !hasVisualPaper) return;

    if (!confirmEmpty) {
      setConfirmEmpty(true);
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => setConfirmEmpty(false), 3600);
      return;
    }

    setConfirmEmpty(false);
    if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);

    updatePhase("emptying");

    if (bunnyMode) {
      getBunnyBin().clear();
      if (soundEnabled) playBunnyFoley("clear");
      await onEmptyRecycleBin();
      window.setTimeout(() => {
        setBunnyHasPaper(false);
        lastSyncedCountRef.current = 0;
        updatePhase("idle");
      }, 760);
      return;
    }

    const { w: binW, h: binH } = binDimRef.current;
    for (const r of ribbonsRef.current) {
      r.state = "sucking";
      const depthOrder = Math.max(0, (r.y - 25) / binH);
      r.suckDelay = Math.floor(depthOrder * 16 + Math.random() * 6);
    }

    for (let i = 0; i < 24; i++) {
      dustRef.current.push({
        x: binW / 2 + (Math.random() - 0.5) * 110,
        y: binH * 0.72 + (Math.random() - 0.5) * 32,
        vx: (Math.random() - 0.5) * 1.4,
        vy: -0.9 - Math.random() * 1.2,
        r: 1.0 + Math.random() * 1.5,
        alpha: 0.9,
        color: cyberMode ? (i % 2 === 0 ? "#e879f9" : "#22d3ee") : i % 2 === 0 ? "#7dd3fc" : "#ffffff",
      });
    }

    if (soundEnabled) playEmptySound();
    await onEmptyRecycleBin();

    window.setTimeout(() => {
      heightsRef.current = new Float32Array(COLS);
      ribbonsRef.current = [];
      lastSyncedCountRef.current = 0;
      updatePhase("idle");
    }, 1050);
  };

  const handleCycleSkin = (e: React.MouseEvent) => {
    e.stopPropagation();
    const idx = SKIN_CYCLE.indexOf(skin);
    const nextSkin = SKIN_CYCLE[(idx + 1) % SKIN_CYCLE.length];
    onChangeSkin(nextSkin);
  };

  const hasTrash =
    recycleInfo.itemCount > 0 || (bunnyMode ? bunnyHasPaper : ribbonsRef.current.length > 0);
  const statusLedClass =
    phase === "shredding"
      ? "led-shredding"
      : phase === "emptying"
      ? "led-emptying"
      : isArmed
      ? "led-armed"
      : hasTrash
      ? "led-ready"
      : "led-idle";

  const skinMeta = SHREDDER_SKIN_META[skin];
  const cardClass = `fence-box shredder-widget skin-${skin} ${
    bunnyMode ? "skin-bunny-base" : ""
  } ${compact ? "compact" : ""} ${pos.collapsed ? "collapsed" : ""} ${
    dragging ? "dragging" : ""
  } ${isArmed ? "shredder-armed" : ""} ${
    !bunnyMode && phase === "shredding" ? "shredder-vibrating" : ""
  } ${repelled ? "repelled" : ""}`;

  return (
    <section
      ref={cardRef}
      data-hit-region="true"
      data-panel-id={SHREDDER_WIDGET_ID}
      data-shredder-dropzone="true"
      className={cardClass}
      style={{
        left: pos.x,
        top: pos.y,
        width,
        height: pos.collapsed ? 36 : height,
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div
        className="fence-header shredder-header"
        onPointerDown={handleHeaderDrag}
        onDoubleClick={() => onChangePos({ ...pos, collapsed: !pos.collapsed })}
      >
        <div className="fence-title-group">
          <Scissors size={14} color={skinMeta.accent} />
          <span className="fence-title">{bunnyMode ? "小兔碎纸机" : "桌面碎纸机"}</span>
          <span className={`shredder-led ${statusLedClass}`} />
          {recycleInfo.itemCount > 0 && (
            <span className="fence-count">{recycleInfo.itemCount}</span>
          )}
        </div>

        <div className="fence-actions">
          <button
            className="mini-btn shredder-skin-btn"
            onClick={handleCycleSkin}
            title={`切换碎纸机皮肤（当前：${skinMeta.label}）`}
          >
            <Palette size={12} color={skinMeta.accent} />
          </button>
          <button
            className="mini-btn"
            onClick={onToggleSound}
            title={soundEnabled ? "关闭碎纸机音效" : "开启碎纸机音效"}
          >
            {soundEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
          </button>
          <button
            className="mini-btn"
            onClick={onOpenRecycleBin}
            title="打开 Windows 系统回收站（可还原文件）"
          >
            <ExternalLink size={12} />
          </button>
          <button
            className="mini-btn"
            onClick={() => onChangePos({ ...pos, collapsed: !pos.collapsed })}
            title={pos.collapsed ? "展开碎纸机" : "折叠碎纸机"}
          >
            {pos.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {/* ==================== BUNNY 3D SKINS (晴空小兔 / 樱花粉兔) ==================== */}
      {!pos.collapsed && bunnyMode && (
        <div className="bunny-shredder-body">
          <div ref={bunnyStageRef} className="bunny-stage-wrap">
            <canvas ref={bunnyCanvasRef} className="bunny-stage-canvas" />

            <div className={`bunny-status-pill ${isArmed ? "armed" : ""} ${phase}`}>
              {phase === "shredding"
                ? "✂️ 咔嚓咔嚓粉碎中..."
                : phase === "emptying"
                ? "✨ 正在清空碎纸仓..."
                : isArmed
                ? "✦ 松开喂给小兔粉碎"
                : "拖入桌面文件给小兔粉碎"}
            </div>
          </div>

          <div className="shredder-footer bunny-footer">
            <div className="shredder-stats">
              <span className="stats-main">
                {recycleInfo.itemCount > 0 ? `${recycleInfo.itemCount} 项碎纸` : "集纸仓为空"}
              </span>
              <span className="stats-sub">
                {recycleInfo.sizeBytes > 0 ? formatBytes(recycleInfo.sizeBytes) : "0 B"}
              </span>
            </div>

            <button
              className={`shredder-clean-btn bunny-clean-btn ${confirmEmpty ? "confirm" : ""}`}
              disabled={!hasTrash || phase !== "idle"}
              onClick={handleEmptyClick}
              title="清理全部碎纸屑并清空 Windows 回收站"
            >
              <Trash2 size={12} />
              {phase === "emptying"
                ? "清理中..."
                : confirmEmpty
                ? "确认清空？"
                : "清理碎纸屑"}
            </button>
          </div>
        </div>
      )}

      {/* ==================== FLUENT / CYBER OPTICAL-GLASS SKINS ==================== */}
      {!pos.collapsed && !bunnyMode && (
        <div className="shredder-body">
          {/* Upper Mechanical Shredder Head & Feed Slot */}
          <div className="shredder-head">
            <div className="shredder-slot-label">
              {phase === "shredding" ? (
                <span style={{ color: cyberMode ? "#f0abfc" : "#60cdff" }}>
                  ⚡ 正在高速粉碎并移入回收站...
                </span>
              ) : phase === "emptying" ? (
                <span style={{ color: cyberMode ? "#22d3ee" : "#38bdf8" }}>
                  🌀 气流清仓中，正在清空回收站...
                </span>
              ) : isArmed ? (
                <span style={{ color: "#fbbf24" }}>✦ 松开鼠标，立即吸入粉碎</span>
              ) : (
                <span>将桌面图标或文件拖入此处粉碎</span>
              )}
            </div>

            {feedingCard && (
              <div key={feedingCard.id} className="feeding-paper-stage">
                <div className="feeding-paper-card">
                  {feedingCard.iconDataUrl ? (
                    <img src={feedingCard.iconDataUrl} alt="" className="feeding-paper-icon" />
                  ) : (
                    <span className="feeding-paper-ext">
                      {feedingCard.ext.slice(0, 3).toUpperCase()}
                    </span>
                  )}
                  <span className="feeding-paper-name">{feedingCard.name}</span>
                </div>
              </div>
            )}

            <div
              className={`shredder-slot ${isArmed ? "armed" : ""} ${
                phase === "shredding" ? "active" : ""
              }`}
            >
              <div className="slot-teeth-track" />
              <div className="slot-laser-line" />
            </div>
          </div>

          {/* Fluid Transparent Confetti Bin */}
          <div ref={fluentBinWrapRef} className="shredder-bin-window">
            <canvas ref={fluentCanvasRef} className="shredder-canvas" />
            <div className="bin-glass-sheen" />
            <div className="bin-gauge-marks">
              <span>75%</span>
              <span>50%</span>
              <span>25%</span>
            </div>

            {!hasTrash && phase === "idle" && (
              <div className="bin-empty-overlay">
                <Sparkles size={15} style={{ opacity: 0.45 }} />
                <span>集纸仓洁净如新</span>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="shredder-footer">
            <div className="shredder-stats">
              <span className="stats-main">
                {recycleInfo.itemCount > 0 ? `${recycleInfo.itemCount} 项碎纸` : "回收站为空"}
              </span>
              <span className="stats-sub">
                {recycleInfo.sizeBytes > 0 ? formatBytes(recycleInfo.sizeBytes) : "0 B"}
              </span>
            </div>

            <button
              className={`shredder-clean-btn ${confirmEmpty ? "confirm" : ""}`}
              disabled={!hasTrash || phase !== "idle"}
              onClick={handleEmptyClick}
              title="清理全部碎纸屑并清空 Windows 回收站"
            >
              <Trash2 size={13} />
              {phase === "emptying"
                ? "清理中..."
                : confirmEmpty
                ? "确认清空回收站？"
                : "清理碎纸屑"}
            </button>
          </div>
        </div>
      )}

      {!pos.collapsed && (
        <div
          className={`resize-handle ${bunnyMode ? "bunny-resize-handle" : ""}`}
          onPointerDown={handleResizeStart}
          title={
            bunnyMode
              ? "等比缩放小兔碎纸机（宽度 236 ~ 390px，防失真）"
              : "拖动调整碎纸机大小（范围 248×236 ~ 410×380）"
          }
        />
      )}
    </section>
  );
};
