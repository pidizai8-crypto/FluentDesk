// 3D Twisted-Ribbon PaperBin physics + 6-band Cavity Foley synthesizer
// Adapted for FluentDesk Bunny Shredder skins (bunny_blue / bunny_sakura)

interface RibbonPose {
  x: number;
  y: number;
  L: number;
  rot: number;
  curl: number;
  twist: number;
}

interface RibbonPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  sign: number;
  shade: number;
}

interface Strip3D {
  x: number;
  t: number;
  feed: number;
  length: number;
  width: number;
  dest: number;
  bottom: number;
  angle: number;
  flight: number;
  direction: number;
  wobble: number;
  roll: number;
  phase: number;
  tint: [number, number, number];
  curve: number;
  curl: number;
  ink: boolean;
  twist: number;
  lean: number;
  atRest?: RibbonPose;
  heldPose?: RibbonPose;
  lag?: number;
  mesh?: RibbonPoint[] | null;
  rotation?: number;
}

export class PaperBin3D {
  w: number;
  h: number;
  seed: number;
  feedWidth: number;
  rng: number = 42;
  time: number = 0;
  layers: number = 0;
  items: Strip3D[] = [];
  dump: number | null = null;
  cache: HTMLCanvasElement | null = null;
  cached: number = 0;
  front: HTMLCanvasElement | null = null;
  frontFrom: number = -1;

  constructor(w: number, h: number, seed = 846) {
    this.w = w;
    this.h = h;
    this.seed = seed;
    this.feedWidth = 0.48;
    this.reset();
  }

  reset() {
    this.rng = this.seed;
    this.time = 0;
    this.layers = 0;
    this.items = [];
    this.dump = null;
    this.cache = null;
    this.cached = 0;
    this.front = null;
    this.frontFrom = -1;
  }

  rand(): number {
    this.rng = (Math.imul(1664525, this.rng) + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  /** Pre-populates a settled pile proportional to real Windows Recycle Bin items */
  seedSettledLayers(layerCount: number, paletteMode: "blue" | "sakura" = "blue") {
    this.reset();
    const n = Math.min(5, Math.max(0, layerCount));
    const accents =
      paletteMode === "sakura"
        ? ["#f472b6", "#fb7185", "#f9a8d4", "#fda4af", "#c084fc"]
        : ["#559bfa", "#ff8c88", "#44cbb6", "#60a5fa", "#a78bfa"];
    for (let i = 0; i < n; i++) {
      this.start(accents[i % accents.length], paletteMode);
      this.time += 2.6;
    }
    // Fast-forward all seeded ribbons to settled pose
    for (const p of this.items) {
      p.atRest = this.pose(p, 5.0);
    }
  }

  clear() {
    if (this.dump !== null) return;
    this.dump = this.time;
    this.items = this.items.filter((p) => this.time > p.t);
    for (const p of this.items) {
      p.heldPose = this.pose(p, this.time - p.t);
      p.lag =
        this.rand() * 0.11 +
        Math.min(0.14, Math.max(0, 1 - p.heldPose.y / this.h) * 0.14);
    }
  }

  start(color = "#4f9bdb", paletteMode: "blue" | "sakura" = "blue") {
    if (this.dump !== null) this.reset();
    this.frontFrom = -1;
    const r = () => this.rand();
    const w = this.w;
    const h = this.h;
    const count = 17;

    const hexMatch = /^#[\da-f]{6}$/i.test(color) ? color.slice(1).match(/../g) : null;
    const hue: [number, number, number] = hexMatch
      ? [parseInt(hexMatch[0], 16), parseInt(hexMatch[1], 16), parseInt(hexMatch[2], 16)]
      : [79, 155, 219];

    const ivory: [number, number, number] = [255, 249, 236];
    const paper: [number, number, number] =
      paletteMode === "sakura" ? [255, 246, 250] : [245, 251, 255];
    const cloud: [number, number, number] =
      paletteMode === "sakura" ? [254, 229, 239] : [232, 244, 252];

    const colors: Array<[number, number, number]> =
      paletteMode === "sakura"
        ? [
            paper,
            paper,
            paper,
            ivory,
            ivory,
            cloud,
            cloud,
            [252, 189, 206],
            [253, 224, 152],
            [225, 198, 250],
            [255, 174, 192],
            [
              Math.floor(hue[0] * 0.55 + 114),
              Math.floor(hue[1] * 0.55 + 105),
              Math.floor(hue[2] * 0.55 + 110),
            ],
          ]
        : [
            paper,
            paper,
            paper,
            paper,
            ivory,
            ivory,
            cloud,
            cloud,
            [248, 190, 184],
            [252, 219, 129],
            [202, 186, 248],
            [145, 223, 212],
            [154, 211, 255],
            [
              Math.floor(hue[0] * 0.6 + 102),
              Math.floor(hue[1] * 0.6 + 102),
              Math.floor(hue[2] * 0.6 + 102),
            ],
            [
              Math.floor(hue[0] * 0.36 + 163),
              Math.floor(hue[1] * 0.36 + 163),
              Math.floor(hue[2] * 0.36 + 163),
            ],
          ];

    const layer = Math.min(this.layers++, 5);
    const cuts = new Array(count).fill(0);
    const step = (w * this.feedWidth) / count;
    const span = Math.min(w * 0.217, h * 0.443);

    for (let row = 0; row < 3; row++) {
      const packet: Strip3D[] = [];
      for (let i = 0; i < count; i++) {
        const lane = (i + 0.5) / count - 0.5;
        const x = w * 0.5 + lane * w * this.feedWidth;
        const gap = r() * 0.029;
        const t = this.time + cuts[i] + gap;
        const end = (row + 1) * 0.362 + (r() - 0.5) * (row === 2 ? 0.09 : 0.21);
        const feed = Math.max(0.176, end - cuts[i] - gap);
        cuts[i] += feed + gap;
        const length = (span * feed) / 0.34;
        const width = Math.min(0.071 * h, step * 0.95) * (0.86 + 0.12 * r());
        const dest =
          Math.max(0.05, Math.min(0.95, 0.5 + lane * 1.03 + (r() - 0.5) * 0.121)) * w;
        const rift = 0.12 * Math.sin((dest / w) * Math.PI * 2 + layer * 2.5);
        const rise = layer + (row + 0.2 + r() * 0.65) / 3 + rift + 0.52 * (r() - 0.5) - 0.12;
        const bottom = h - Math.max(0.015, Math.min(0.9, rise * 0.152)) * h;
        const angle = (r() - 0.5) * (0.57 + (r() < 0.17 ? 0.64 : 0));
        const speed = (0.57 + 0.93 * r()) * h;
        const dy = Math.max(0, bottom - length * 0.5);
        const flight = Math.max(
          0.17,
          (Math.sqrt(speed * speed + 2 * 3.1 * h * dy) - speed) / (3.1 * h)
        );
        const direction = r() > 0.5 ? 1 : -1;

        const p: Strip3D = {
          x,
          t,
          feed,
          length,
          width,
          dest,
          bottom,
          angle,
          flight,
          direction,
          wobble: (r() - 0.5) * w * 0.092,
          roll: 2.5 + r() * 4.4,
          phase: r() * 6.283,
          tint: colors[Math.floor(r() * colors.length)],
          curve: (r() - 0.5) * 0.4,
          curl: r() < 0.28 ? 2.6 + r() * 1.7 : 0.65 + r() * 1.5,
          ink: r() < 0.46,
          twist: (r() - 0.5) * 0.88,
          lean: (r() - 0.5) * 0.21,
        };
        packet.splice(Math.floor(r() * (packet.length + 1)), 0, p);
      }
      this.items.push(...packet);
    }

    // Cap total cached items so memory stays crisp
    if (this.items.length > 340) {
      this.items = this.items.slice(-340);
      this.cache = null;
      this.cached = 0;
      this.frontFrom = -1;
    }
  }

  update(dt: number) {
    this.time += Math.max(0, dt);
    if (this.dump !== null && this.time - this.dump > 0.72) {
      this.reset();
    }
  }

  pose(p: Strip3D, age: number): RibbonPose {
    if (p.heldPose && this.dump !== null) {
      const f = Math.max(0, (this.time - this.dump - (p.lag ?? 0)) / 0.45);
      const s = p.heldPose;
      return {
        ...s,
        x: s.x + (this.w * 0.5 - s.x) * Math.min(1, f * 0.34),
        y: s.y + this.h * 1.5 * f * f,
        rot: s.rot + f * f * p.direction * 1.6,
      };
    }
    if (p.atRest) return p.atRest;
    const f = Math.min(1, age / p.feed);
    const L = p.length * f;
    const a = Math.max(0, age - p.feed);
    const q = Math.min(1, a / p.flight);
    const bounce = Math.max(0, a - p.flight);
    const squash = Math.exp(-bounce * 10);
    const drift = q * q * (3 - 2 * q);
    const turn = 1 - Math.pow(1 - q, 1.55);
    const rot =
      Math.PI / 2 +
      p.lean * f * (1 - q) -
      turn * (p.direction * (Math.PI / 2) - p.angle) +
      Math.sin(bounce * 21) * squash * 0.18 * p.direction;
    const lift = Math.abs(Math.sin(bounce * 17)) * squash * this.h * 0.092;
    const y = L * 0.5 + (p.bottom - L * 0.5) * (0.59 * q + 0.41 * q * q) - lift - p.width * 0.23 * (1 - turn);
    const x =
      p.x +
      (p.dest - p.x) * drift +
      Math.sin(q * Math.PI) * p.wobble -
      p.lean * f * L * 0.5 * (1 - drift);
    const pose: RibbonPose = {
      x,
      y,
      L,
      rot,
      curl: 0.17 + 0.27 * f + 0.56 * turn,
      twist: p.twist * f + p.roll * turn + 0.12 * Math.sin(bounce * 18) * squash,
    };
    if (bounce > 0.42) {
      p.atRest = pose;
      p.mesh = null;
    }
    return pose;
  }

  private createSheet(): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    const W = Math.ceil(1.5 * this.w);
    const H = Math.ceil(1.5 * this.h);
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    if (g) g.scale(W / this.w, H / this.h);
    return c;
  }

  draw(ctx: CanvasRenderingContext2D) {
    const n = this.items.length;
    if (!n) return;

    if (this.dump !== null) {
      if (this.cache && this.cached) {
        const f = (this.time - this.dump) / 0.46;
        const y = f * f * this.h * 1.45;
        if (y < this.h) ctx.drawImage(this.cache, 0, y, this.w, this.h);
      }
      this.render(ctx, this.cached, n);
      return;
    }

    if (!this.cache && this.time - this.items[0].t > 0.5) {
      this.cache = this.createSheet();
    }

    if (this.cache) {
      let k = this.cached;
      while (k < n - 17 && this.items[k].atRest) k++;
      if (k > this.cached) {
        const cg = this.cache.getContext("2d");
        if (cg) this.render(cg, this.cached, k);
        this.cached = k;
      }
      if (this.cached) ctx.drawImage(this.cache, 0, 0, this.w, this.h);

      if (k === n - 17 && this.items.slice(k).every((p) => p.atRest)) {
        if (this.frontFrom !== k) {
          if (!this.front) this.front = this.createSheet();
          const fg = this.front?.getContext("2d");
          if (fg) {
            fg.clearRect(0, 0, this.w, this.h);
            this.render(fg, k, n);
            this.frontFrom = k;
          }
        }
        if (this.front) {
          ctx.drawImage(this.front, 0, 0, this.w, this.h);
          return;
        }
      }
    }

    this.render(ctx, this.cached, n);
  }

  private render(ctx: CanvasRenderingContext2D, from: number, to: number) {
    if (from >= to) return;
    ctx.save();
    ctx.lineJoin = "round";
    for (let i = from; i < to; i++) {
      const p = this.items[i];
      const age = this.time - p.t;
      if (age <= 0) continue;
      const s = this.pose(p, age);
      if (s.y > this.h + s.L || s.L < 0.7) continue;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      p.rotation = s.rot;
      if (!p.mesh || !p.atRest) p.mesh = this.shape(p, s);
      this.paint(ctx, p, p.mesh);
      ctx.restore();
    }
    ctx.restore();
  }

  private shape(p: Strip3D, s: RibbonPose): RibbonPoint[] {
    const pts: RibbonPoint[] = [];
    const n = 20;
    const ripple = 1.15 + p.curl * 0.205;
    let x = 0;
    let y = 0;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const turn =
        s.curl *
        (p.curve * 3.5 * (2 * u - 1) +
          (0.24 + p.curl * 0.115) * Math.sin(u * 6.283 * ripple + p.phase));
      if (i > 0) {
        x += (s.L / n) * Math.cos(turn);
        y += (s.L / n) * Math.sin(turn);
      }
      const pitch =
        s.twist + p.curl * (u - 0.5) * s.curl + 0.42 * s.curl * Math.sin(u * 6.283 + p.phase);
      const front = Math.cos(pitch);
      const sign = front > 0 ? 1 : -1;
      const half = p.width * 0.5 * (0.085 + 0.915 * Math.abs(front));
      const vx = -Math.sin(turn) * half;
      const vy = Math.cos(turn) * half;
      const shade =
        (front > 0 ? 0.955 : 0.885) +
        0.072 * Math.sin(pitch + 0.45) +
        turn * 0.164 +
        0.036 * Math.cos(u * 8 + p.phase);
      pts.push({ x, y, vx, vy, sign, shade });
    }
    for (const pt of pts) {
      pt.x -= x * 0.5;
      pt.y -= y * 0.5;
    }
    return pts;
  }

  private paint(ctx: CanvasRenderingContext2D, p: Strip3D, pts: RibbonPoint[]) {
    const n = pts.length - 1;
    const trace = (i: number, j: number) => {
      ctx.beginPath();
      for (let k = i; k <= j; k++) {
        const a = pts[k];
        if (k === i) ctx.moveTo(a.x + a.vx, a.y + a.vy);
        else ctx.lineTo(a.x + a.vx, a.y + a.vy);
      }
      for (let k = j; k >= i; k--) {
        const a = pts[k];
        ctx.lineTo(a.x - a.vx, a.y - a.vy);
      }
      ctx.closePath();
    };

    const shade = (v: number) => {
      const c = p.tint;
      const z = Math.max(0, 1 - v);
      return `rgb(${Math.min(255, Math.floor(c[0] * v))},${Math.min(
        255,
        Math.floor(c[1] * v + 23 * z)
      )},${Math.min(255, Math.floor(c[2] * v + 57 * z))})`;
    };

    const offset = p.width * 0.133;
    const rot = p.rotation ?? 0;
    ctx.save();
    ctx.translate(offset * Math.sin(rot), offset * Math.cos(rot));
    trace(0, n);
    ctx.fillStyle = "rgba(15,59,106,.22)";
    ctx.fill();
    ctx.strokeStyle = "rgba(15,59,106,.12)";
    ctx.lineWidth = p.width * 0.19;
    ctx.stroke();
    ctx.restore();

    trace(0, n);
    const grad = ctx.createLinearGradient(pts[0].x, 0, pts[n].x, 0);
    for (let k = 0; k <= n; k += 4) grad.addColorStop(k / n, shade(pts[k].shade));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = Math.max(0.4, p.width * 0.055);
    ctx.strokeStyle = "rgba(255,255,255,.32)";
    ctx.stroke();

    if (p.ink) {
      ctx.strokeStyle = "rgba(48,91,138,.28)";
      ctx.lineWidth = p.width * 0.105;
      ctx.beginPath();
      for (let k = 4; k < n - 3; k += 4) {
        const a = pts[k];
        if (a.sign < 0) continue;
        ctx.moveTo(a.x - a.vx * 0.83, a.y - a.vy * 0.83);
        ctx.lineTo(a.x + a.vx * 0.82, a.y + a.vy * 0.82);
      }
      ctx.stroke();
    }
  }
}

// ==================== 6-BAND CAVITY & PAPER RESONANCE FOLEY ====================
let foleyCtx: AudioContext | null = null;
const foleyCache: Partial<Record<"feed" | "clear", AudioBuffer>> = {};

function synthBunnyFoley(kind: "feed" | "clear", rate = 44100): Float32Array {
  const feed = kind === "feed";
  const tau = 2 * Math.PI;
  const out = new Float32Array(Math.round(rate * (feed ? 2.15 : 0.72)));
  let seed = feed ? 0xa4c2759d : 0x71b650fe;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const noise = () => random() * 2 - 1;
  const rise = (t: number) => {
    const c = Math.max(0, Math.min(t, 1));
    return c * c * (3 - 2 * c);
  };
  const env = (t: number, a: number, b: number, c: number, d: number) =>
    rise((t - a) / (b - a)) * rise((d - t) / (d - c));

  const band = (f: number, q: number) => {
    const w = tau * Math.min(f / rate, 0.42);
    const alpha = Math.sin(w) / (2 * q);
    const a = (2 * Math.cos(w)) / (1 + alpha);
    const b = (alpha - 1) / (1 + alpha);
    const c = alpha / (1 + alpha);
    const gain = Math.sqrt(1 / c);
    let u = 0,
      v = 0,
      x1 = 0,
      x2 = 0;
    return (x: number) => {
      const y = c * (x - x2) + a * u + b * v;
      x2 = x1;
      x1 = x;
      v = u;
      u = y;
      return y * gain;
    };
  };

  const body = band(228, 0.96);
  const air = band(490, 1.05);
  const nip = band(931, 1.4);
  const fiber = band(2040, 1.25);
  const edge = band(3870, 1.4);
  const grit = band(5760, 1.1);

  const grain = (at: number, duration: number, level: number, fc: number, q = 1.8) => {
    const filter = band(fc, q);
    const n = Math.round(at * rate);
    const last = Math.min(out.length - n, Math.ceil(duration * rate));
    for (let j = 0; j < last; j++) {
      const f = j / (duration * rate);
      out[n + j] += level * filter(noise()) * rise(f * 16) * (1 - f) ** 3;
    }
  };

  const latch = (at: number, level: number) => {
    grain(at, 0.061, level, 288, 3.4);
    grain(at, 0.029, level * 0.78, 796, 3.9);
    grain(at + 0.009, 0.024, level * 0.52, 1650, 2.9);
  };

  let spin = 0;
  let blade = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const x = noise();
    const z = noise();
    const shell = 0.73 * body(x) + 0.38 * air(x);
    const grip = nip(z);
    const sheet = 0.62 * fiber(z) + 0.37 * edge(z) + 0.18 * grit(z);
    const flutter = 0.78 + 0.14 * Math.sin(54 * t) + 0.08 * Math.sin(86 * t + 2);
    if (feed) {
      const drop = env(t, 0, 0.08, 0.126, 0.23) + 1.44 * env(t, 0.15, 0.3, 0.33, 0.439);
      const motor = env(t, 0.41, 0.52, 1.56, 1.68);
      const velocity = 0.61 + 0.39 * env(t, 0.4, 0.55, 1.55, 1.7) + 0.009 * Math.sin(29 * t);
      spin += (tau * 93 * velocity) / rate;
      blade += (tau * 26.6 * (velocity + 0.029 * Math.sin(17 * t))) / rate;
      const cut = (0.5 + 0.5 * Math.cos(blade)) ** 3;
      const gear = 0.2 * Math.sin(spin) + 0.12 * Math.sin(2 * spin + 0.7) + 0.04 * Math.sin(5 * spin);
      const scraps = env(t, 0.64, 0.9, 1.58, 2.04);
      out[i] += drop * flutter * (0.28 * sheet + 0.16 * grip + 0.08 * shell);
      out[i] += motor * (gear + (0.46 + 0.13 * cut) * shell + (0.19 + 0.27 * cut) * grip + (0.16 + 0.24 * cut) * sheet);
      out[i] += scraps * (0.15 * sheet + 0.072 * grip) * flutter;
    } else {
      const gust = env(t, 0, 0.19, 0.245, 0.57);
      const roll = env(t, 0.055, 0.22, 0.295, 0.483);
      out[i] += gust * (0.51 * shell + 0.12 * sheet * flutter) + roll * (0.27 * grip + 0.11 * sheet);
    }
  }

  if (feed) {
    for (let j = 0; j < 20; j++) {
      grain(0.03 + 0.33 * random(), 0.038 + 0.045 * random(), 0.1 + 0.22 * random(), 950 + random() * 2850);
    }
    for (let t = 0.66; t < 1.98; t += 0.014 + 0.034 * random()) {
      const fade = env(t, 0.65, 0.8, 1.75, 2.02);
      grain(t, 0.05 + 0.044 * random(), (0.15 + 0.4 * random()) * fade, 660 + random() * 2290, 2.2);
    }
    latch(0.4, 0.54);
    latch(1.62, 0.49);
  } else {
    for (let i = 0; i < 28; i++) {
      grain(0.03 + 0.4 * random(), 0.046 + 0.04 * random(), 0.13 + 0.26 * random(), 780 + random() * 2500);
    }
    latch(0.549, 0.6);
    latch(0.607, 0.86);
    grain(0.61, 0.097, 0.29, 197, 3.1);
  }

  let sum = 0;
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    sum += out[i] * out[i];
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const gain = Math.min(0.69 / (peak || 1), (feed ? 0.085 : 0.077) / Math.sqrt(sum / out.length || 1));
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

export function playBunnyFoley(kind: "feed" | "clear"): void {
  try {
    if (!foleyCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      foleyCtx = new Ctx();
    }
    if (foleyCtx.state === "suspended") {
      foleyCtx.resume().catch(() => {});
    }
    if (!foleyCache[kind]) {
      const pcm = synthBunnyFoley(kind, 44100);
      const buf = foleyCtx.createBuffer(1, pcm.length, 44100);
      buf.getChannelData(0).set(pcm);
      foleyCache[kind] = buf;
    }
    const src = foleyCtx.createBufferSource();
    src.buffer = foleyCache[kind]!;
    src.connect(foleyCtx.destination);
    src.start(0);
  } catch {
    // ignore audio unavailability
  }
}

/** Draws the illustrated paper sheet (with dog-ear corner & file name) descending into the bunny lip */
export function drawIllustratedNote(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  kind: number,
  tint: string,
  name: string,
  scale: number
) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(scale, scale);
  const w = 252;
  const h = 293;
  g.translate(-w / 2, -h);
  g.lineJoin = "round";

  g.shadowColor = "rgba(32,60,99,.28)";
  g.shadowOffsetX = 3;
  g.shadowOffsetY = 12;
  g.shadowBlur = 18;

  g.beginPath();
  g.moveTo(9, 0);
  g.lineTo(w - 44, 0);
  g.lineTo(w, 44);
  g.lineTo(w, h - 6);
  g.quadraticCurveTo(w, h, w - 6, h);
  g.lineTo(6, h);
  g.quadraticCurveTo(0, h, 0, h - 6);
  g.lineTo(0, 9);
  g.quadraticCurveTo(0, 0, 9, 0);
  g.closePath();

  const pg = g.createLinearGradient(0, 0, w, 25);
  pg.addColorStop(0, "#e4eefc");
  pg.addColorStop(0.25, "#ffffff");
  pg.addColorStop(0.55, "#fffcf5");
  pg.addColorStop(0.8, "#fdfeff");
  pg.addColorStop(1, "#e8effa");
  g.fillStyle = pg;
  g.fill();
  g.shadowColor = "transparent";
  g.shadowBlur = 0;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 0;
  g.strokeStyle = "#d4e2f6";
  g.lineWidth = 1.5;
  g.stroke();

  // Dog-ear fold
  g.save();
  g.shadowColor = "rgba(22,57,115,.2)";
  g.shadowBlur = 5;
  g.shadowOffsetY = 3;
  g.beginPath();
  g.moveTo(w - 44, 0.4);
  g.lineTo(w, 44);
  g.lineTo(w - 36, 44);
  g.quadraticCurveTo(w - 44, 44, w - 44, 35);
  g.closePath();
  const fg = g.createLinearGradient(0, 0, 0, 44);
  fg.addColorStop(0, "#d1e5ff");
  fg.addColorStop(1, "#f9fcff");
  g.fillStyle = fg;
  g.fill();
  g.restore();

  const roundRect = (rx: number, ry: number, rw: number, rh: number, rr: number, fill: string) => {
    g.beginPath();
    g.roundRect(rx, ry, rw, rh, rr);
    g.fillStyle = fill;
    g.fill();
  };

  if (kind === 1) {
    roundRect(21, 30, 50, 49, 13, tint);
    roundRect(86, 39, 98, 12, 5, "#7b96b6");
    roundRect(86, 61, 62, 8, 4, "#c5d8e8");
    for (let i = 0; i < 4; i++) {
      const yy = 106 + i * 38;
      g.beginPath();
      g.roundRect(24, yy, 19, 19, 5);
      g.strokeStyle = tint;
      g.lineWidth = 3.5;
      g.stroke();
      roundRect(61, yy + 3, 142 - ((i * 35) % 73), 11, 5, "#afc4dc");
    }
  } else if (kind === 2) {
    g.save();
    g.beginPath();
    g.roundRect(22, 30, 202, 119, 13);
    g.fillStyle = "#91dbfb";
    g.fill();
    g.clip();
    g.beginPath();
    g.arc(77, 71, 23, 0, Math.PI * 2);
    g.fillStyle = "#ffe18f";
    g.fill();
    g.beginPath();
    g.ellipse(206, 161, 106, 82, 0, 0, Math.PI * 2);
    g.fillStyle = "#69c7be";
    g.fill();
    g.beginPath();
    g.ellipse(59, 163, 97, 62, 0, 0, Math.PI * 2);
    g.fillStyle = "#42a89e";
    g.fill();
    g.restore();
    for (let i = 0; i < 3; i++) roundRect(24, 177 + 26 * i, 178 - i * 36, 10, 5, "#b6cce0");
  } else {
    roundRect(22, 25, 54, 53, 14, tint);
    roundRect(93, 33, 88, 14, 6, "#6c88b6");
    roundRect(93, 58, 55, 9, 5, "#bdd2eb");
    for (let i = 0; i < 4; i++) {
      roundRect(23, 106 + 26 * i, [204, 174, 196, 102][i], 11, 5, "#afc9e4");
    }
    roundRect(23, 222, 42, 32, 7, "#83d8c5");
    roundRect(74, 206, 42, 48, 7, "#ffbd8b");
    roundRect(125, 225, 42, 29, 7, "#bac7fe");
    roundRect(176, 211, 42, 43, 7, tint);
  }

  if (name) {
    roundRect(16, 88, 219, 53, 8, "#f6faff");
    g.save();
    g.textBaseline = "middle";
    g.textAlign = "center";
    g.font = '600 22px "Segoe UI Variable","Microsoft YaHei UI",sans-serif';
    g.fillStyle = "#2b5784";
    g.fillText(name, 125, 113, 200);
    g.restore();
  }

  g.restore();
}

export function drawSparkleStar(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
) {
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(0, -r);
  g.quadraticCurveTo(0.13 * r, -0.14 * r, 0.9 * r, 0);
  g.quadraticCurveTo(0.13 * r, 0.14 * r, 0, r);
  g.quadraticCurveTo(-0.13 * r, 0.14 * r, -0.9 * r, 0);
  g.quadraticCurveTo(-0.13 * r, -0.14 * r, 0, -r);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.restore();
}
