// Procedural Web Audio sound effects for the Desktop Shredder (zero external assets)

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/** Plays a crisp, tactile mechanical paper-shredding whir + crisp paper tear (~1.1s) */
export function playShredSound(): void {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const duration = 1.05;

  // 1. Filtered noise burst simulating paper tearing through metal blades
  const bufferSize = Math.floor(ctx.sampleRate * duration);
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    // Amplitude modulation at ~24Hz gives rhythmic blade-chop texture
    const t = i / ctx.sampleRate;
    const chop = 0.55 + 0.45 * Math.sin(2 * Math.PI * 26 * t);
    output[i] = (Math.random() * 2 - 1) * chop;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.setValueAtTime(1650, now);
  bandpass.frequency.linearRampToValueAtTime(2400, now + 0.45);
  bandpass.frequency.exponentialRampToValueAtTime(950, now + duration);
  bandpass.Q.value = 1.4;

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.001, now);
  noiseGain.gain.linearRampToValueAtTime(0.11, now + 0.08);
  noiseGain.gain.setValueAtTime(0.095, now + 0.72);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  noise.connect(bandpass);
  bandpass.connect(noiseGain);
  noiseGain.connect(ctx.destination);

  // 2. Subtle low motor hum (115Hz -> 92Hz wind-down)
  const osc = ctx.createOscillator();
  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(118, now);
  osc.frequency.linearRampToValueAtTime(132, now + 0.15);
  osc.frequency.exponentialRampToValueAtTime(76, now + duration);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 260;

  const motorGain = ctx.createGain();
  motorGain.gain.setValueAtTime(0.001, now);
  motorGain.gain.linearRampToValueAtTime(0.055, now + 0.07);
  motorGain.gain.setValueAtTime(0.048, now + 0.75);
  motorGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  osc.connect(lowpass);
  lowpass.connect(motorGain);
  motorGain.connect(ctx.destination);

  noise.start(now);
  noise.stop(now + duration);
  osc.start(now);
  osc.stop(now + duration);
}

/** Plays a sleek pneumatic whoosh + sparkling chime when emptying shredded confetti */
export function playEmptySound(): void {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const duration = 0.72;

  // 1. Air-suction whoosh
  const bufLen = Math.floor(ctx.sampleRate * duration);
  const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufLen; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const src = ctx.createBufferSource();
  src.buffer = buf;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(380, now);
  filter.frequency.exponentialRampToValueAtTime(2200, now + 0.36);
  filter.frequency.exponentialRampToValueAtTime(500, now + duration);
  filter.Q.value = 2.2;

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.1, now + 0.2);
  g.gain.exponentialRampToValueAtTime(0.001, now + duration);

  src.connect(filter);
  filter.connect(g);
  g.connect(ctx.destination);
  src.start(now);
  src.stop(now + duration);

  // 2. Clean Fluent completion chime (two soft sine tones)
  [587.33, 880].forEach((freq, idx) => {
    const tone = ctx.createOscillator();
    tone.type = "sine";
    tone.frequency.value = freq;
    const tg = ctx.createGain();
    const start = now + 0.42 + idx * 0.08;
    tg.gain.setValueAtTime(0.001, start);
    tg.gain.linearRampToValueAtTime(0.055, start + 0.02);
    tg.gain.exponentialRampToValueAtTime(0.0008, start + 0.34);
    tone.connect(tg);
    tg.connect(ctx.destination);
    tone.start(start);
    tone.stop(start + 0.36);
  });
}
