import { useLayoutEffect, useRef } from "react";
import { layoutRect } from "./panelDrag";

type Plate = {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
};

// WebView2 can leave rectangular seams when overlapping backdrop filters read
// from a transparent desktop surface. Sample only the wallpaper instead. The
// foreground (text, icons and controls) never goes through this low-res buffer.
export function useWallpaperGlass(source: string | null, blur: number) {
  const sync = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!source) return;
    const media = document.querySelector<HTMLImageElement | HTMLVideoElement>(".custom-wallpaper-media");
    if (!media) return;
    const video = media instanceof HTMLVideoElement ? media : null;
    const image = media instanceof HTMLImageElement ? media : null;
    const cache = document.createElement("canvas");
    const ctx = cache.getContext("2d");
    if (!ctx) return;

    let plates: Plate[] = [];
    let valid = false;
    let frame = 0;
    let lastFrame = -Infinity;
    let scale = 1;

    function paint({ canvas, x, y, width, height }: Plate) {
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const dest = canvas.getContext("2d");
      if (!dest) return;
      dest.globalCompositeOperation = "copy";
      dest.drawImage(cache, x * scale, y * scale, width * scale, height * scale, 0, 0, w, h);
    }

    function refresh() {
      const w = image?.naturalWidth ?? video?.videoWidth ?? 0;
      const h = image?.naturalHeight ?? video?.videoHeight ?? 0;
      if (!media || !ctx || !w || !h || !plates.length || (video && video.readyState < 2)) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (!vw || !vh) return;
      // Limit both the blur radius in pixels and texture memory on 4K displays.
      scale = Math.min(0.25, 640 / Math.max(vw, vh));
      const cw = Math.ceil(vw * scale);
      const ch = Math.ceil(vh * scale);
      if (cache.width !== cw) cache.width = cw;
      if (cache.height !== ch) cache.height = ch;
      const cover = Math.max(vw / w, vh / h);
      const sw = vw / cover;
      const sh = vh / cover;
      ctx.globalCompositeOperation = "copy";
      ctx.filter = "blur(" + (blur * scale) + "px) saturate(135%)";
      ctx.drawImage(media, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, cw, ch);
      valid = true;
      plates.forEach(paint);
    }

    const nextFrame = (time: number) => {
      frame = 0;
      if (!video || document.hidden || !plates.length) return;
      // Video playback itself stays at source rate. Only its blurred tint is sampled.
      if (time - lastFrame >= 100) {
        refresh();
        lastFrame = time;
      }
      frame = video.requestVideoFrameCallback(nextFrame);
    };

    const syncPlates = () => {
      const old = plates;
      plates = Array.from(document.querySelectorAll<HTMLCanvasElement>(".panel-glass"), canvas => {
        const r = layoutRect(canvas);
        return { canvas, x: r.left, y: r.top, width: r.width, height: r.height };
      }).filter(p => p.width > 0 && p.height > 0);
      if (document.hidden || !plates.length) return;
      if (!valid) refresh();
      else for (const p of plates) {
        if (!old.some(o => o.canvas === p.canvas && o.x === p.x && o.y === p.y &&
          o.width === p.width && o.height === p.height)) paint(p);
      }
      if (video && !frame && typeof video.requestVideoFrameCallback === "function") {
        frame = video.requestVideoFrameCallback(nextFrame);
      }
    };
    const resize = () => {
      valid = false;
      syncPlates();
    };
    sync.current = syncPlates;
    syncPlates();
    media.addEventListener("load", refresh);
    media.addEventListener("loadeddata", refresh);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", syncPlates);
    return () => {
      sync.current = null;
      if (frame) video?.cancelVideoFrameCallback(frame);
      media.removeEventListener("load", refresh);
      media.removeEventListener("loadeddata", refresh);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", syncPlates);
    };
  }, [source, blur]);
  return sync;
}
