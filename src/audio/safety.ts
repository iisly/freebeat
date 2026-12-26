const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const clipCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

/**
 * ALWAYS use this helper instead of raw ctx.createGain().
 * Immediately zeroes gain.value to prevent default 1.0 speaker pops.
 */
export function createZeroGain(ctx: BaseAudioContext): GainNode {
  const g = ctx.createGain();
  g.gain.value = 0;
  return g;
}

/**
 * Smoothly cancels scheduled automation and ramps an AudioParam to target
 * without clicks or discontinuities.
 */
export function safeRampToValue(
  param: AudioParam,
  target: number,
  now: number,
  fadeSec = 0.012,
): void {
  const start = Math.max(0, now);
  const maybeHold = param as AudioParam & {
    cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
  };
  if (typeof maybeHold.cancelAndHoldAtTime === 'function') {
    maybeHold.cancelAndHoldAtTime(start);
  } else {
    param.cancelScheduledValues(start);
    param.setValueAtTime(param.value, start);
  }
  param.linearRampToValueAtTime(target, start + Math.max(0.002, fadeSec));
}

/**
 * Smoothly cancels scheduled automation and ramps an AudioParam to exact 0
 * without clicks or discontinuities.
 */
export function safeRampToZero(param: AudioParam, now: number, fadeSec = 0.015): void {
  safeRampToValue(param, 0, now, fadeSec);
}

/** Maps normalized 0..1 knob position logarithmically to 120Hz..18000Hz */
export function filterNormToFreq(norm: number): number {
  const clamped = Math.max(0, Math.min(1, norm));
  const minFreq = 120;
  const maxFreq = 18000;
  return minFreq * Math.pow(maxFreq / minFreq, clamped);
}

/** Musical resonant Q curve: clean when fully open, resonant in mid-sweep */
export function filterNormToQ(norm: number): number {
  const c = Math.max(0, Math.min(1, norm));
  return 0.75 + Math.sin(c * Math.PI) * 1.95;
}

/** Cached unity-normalized tanh soft-clipping curve (zero per-note allocations) */
export function getSoftClipCurve(drive = 1.6): Float32Array<ArrayBuffer> {
  const key = Math.round(Math.max(0.1, drive) * 100);
  const cached = clipCurveCache.get(key);
  if (cached) return cached;

  const size = 1024;
  const curve = new Float32Array(new ArrayBuffer(size * 4));
  const normDrive = key / 100;
  const denom = Math.tanh(normDrive);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * normDrive) / denom;
  }
  clipCurveCache.set(key, curve);
  return curve;
}

/** Creates a StereoPannerNode when supported by the current AudioContext */
export function createOptionalPanner(
  ctx: BaseAudioContext,
  pan: number,
): StereoPannerNode | null {
  if (typeof ctx.createStereoPanner !== 'function') return null;
  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, pan));
  return panner;
}

/** Cached white-noise buffer per AudioContext */
export function createNoiseBuffer(ctx: BaseAudioContext, durationSec = 1.0): AudioBuffer {
  const cached = noiseCache.get(ctx);
  if (cached) return cached;

  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic PRNG for clean consistent renders across live & WAV export
  let seed = 0x13572468;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  noiseCache.set(ctx, buffer);
  return buffer;
}

/**
 * Cached stereo algorithmic reverb impulse response per AudioContext.
 * Features 16ms pre-delay, subtle stereo early reflections, and
 * time-varying low-pass damping for a natural studio plate/hall tail.
 */
export function createReverbImpulse(
  ctx: BaseAudioContext,
  durationSec = 1.55,
  decay = 2.5,
): AudioBuffer {
  const cached = impulseCache.get(ctx);
  if (cached) return cached;

  const sr = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sr * durationSec));
  const preDelaySamples = Math.min(length - 1, Math.floor(sr * 0.016));
  const buffer = ctx.createBuffer(2, length, sr);
  let seedL = 0x24681357;
  let seedR = 0x9e3779b9;

  const earlyReflections: ReadonlyArray<{ ms: number; ampL: number; ampR: number }> = [
    { ms: 19, ampL: 0.22, ampR: -0.08 },
    { ms: 28, ampL: -0.09, ampR: 0.18 },
    { ms: 39, ampL: 0.14, ampR: 0.09 },
    { ms: 50, ampL: -0.07, ampR: -0.11 },
  ];

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = ch === 0 ? seedL : seedR;
    let lp = 0;
    const tailLen = Math.max(1, length - preDelaySamples);

    for (let i = preDelaySamples; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      const t = (i - preDelaySamples) / tailLen;
      const env = Math.pow(1 - t, decay);
      // Time-varying LP damping: highs decay faster than mids
      const coeff = 0.35 + t * 0.51;
      lp = lp * coeff + white * (1 - coeff);
      data[i] = lp * env;
    }

    for (let r = 0; r < earlyReflections.length; r++) {
      const ref = earlyReflections[r];
      const idx = Math.floor(sr * (ref.ms / 1000));
      if (idx >= preDelaySamples && idx < length) {
        data[idx] += ch === 0 ? ref.ampL : ref.ampR;
      }
    }

    if (ch === 0) seedL = seed;
    else seedR = seed;
  }

  impulseCache.set(ctx, buffer);
  return buffer;
}

/** Safely disconnects a list of AudioNodes after a one-shot source finishes */
export function disconnectNodes(nodes: readonly AudioNode[]): void {
  for (let i = 0; i < nodes.length; i++) {
    try {
      nodes[i].disconnect();
    } catch {
      // Already disconnected or context closed; never force-mutate further
    }
  }
}
