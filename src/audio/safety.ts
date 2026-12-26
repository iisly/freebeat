const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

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

/** Cached stereo algorithmic reverb impulse response per AudioContext */
export function createReverbImpulse(
  ctx: BaseAudioContext,
  durationSec = 1.35,
  decay = 2.6,
): AudioBuffer {
  const cached = impulseCache.get(ctx);
  if (cached) return cached;

  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  let seedL = 0x24681357;
  let seedR = 0x9e3779b9;

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = ch === 0 ? seedL : seedR;
    let lp = 0;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      const env = Math.pow(1 - i / length, decay);
      // Gentle low-pass damping so the tail sounds warm on small speakers
      lp = lp * 0.58 + white * 0.42;
      data[i] = lp * env;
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
