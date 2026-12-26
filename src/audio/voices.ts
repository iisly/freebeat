import { clamp, stepDurationSec } from '../music/timing';
import { ALL_TRACKS, type ProjectState, type TrackId } from '../state/types';
import {
  createNoiseBuffer,
  createOptionalPanner,
  createReverbImpulse,
  createZeroGain,
  disconnectNodes,
  filterNormToFreq,
  filterNormToQ,
  getSoftClipCurve,
  safeRampToZero,
} from './safety';

export const MASTER_NOMINAL_GAIN = 0.85;

export interface MasterGraph {
  trackInputs: Record<TrackId, GainNode>;
  masterGain: GainNode;
  updateMixer: (state: ProjectState, now: number) => void;
  updateFx: (state: ProjectState, now: number) => void;
  dispose: () => void;
}

const DELAY_SENDS: Partial<Record<TrackId, number>> = {
  snare: 0.14,
  clap: 0.24,
  hat: 0.16,
  rim: 0.24,
  tom: 0.14,
  synth: 0.62,
};

const REVERB_SENDS: Partial<Record<TrackId, number>> = {
  snare: 0.22,
  clap: 0.34,
  hat: 0.14,
  rim: 0.26,
  tom: 0.28,
  synth: 0.65,
};

const TRACK_PAN: Record<TrackId, number> = {
  kick: 0,
  snare: 0,
  hat: 0.16,
  clap: 0.12,
  rim: -0.18,
  tom: -0.12,
  bass: 0,
  synth: 0,
};

export function createMasterGraph(ctx: BaseAudioContext, initialState: ProjectState): MasterGraph {
  const startNow = ctx.currentTime;

  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.value = filterNormToFreq(initialState.fx.filter);
  masterFilter.Q.value = filterNormToQ(initialState.fx.filter);

  // Small-speaker excursion protection: 55Hz high-pass
  const masterHpf = ctx.createBiquadFilter();
  masterHpf.type = 'highpass';
  masterHpf.frequency.value = 55;
  masterHpf.Q.value = 0.707;

  // Subtle analog bus glue after HPF so sub-55Hz rumble never distorts
  const masterGlue = ctx.createWaveShaper();
  masterGlue.curve = getSoftClipCurve(1.35);
  masterGlue.oversample = '2x';

  // Soft peak limiter to prevent clipping
  const masterLimiter = ctx.createDynamicsCompressor();
  masterLimiter.threshold.value = -3;
  masterLimiter.knee.value = 6;
  masterLimiter.ratio.value = 12;
  masterLimiter.attack.value = 0.003;
  masterLimiter.release.value = 0.12;

  const masterGain = createZeroGain(ctx);

  masterFilter.connect(masterHpf);
  masterHpf.connect(masterGlue);
  masterGlue.connect(masterLimiter);
  masterLimiter.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Shared Stereo Ping-Pong Delay send bus (tempo-synced dotted 8th)
  const delaySendGain = createZeroGain(ctx);
  delaySendGain.gain.setValueAtTime(1.0, startNow);

  const initialDelayTime = clamp(stepDurationSec(initialState.bpm) * 3, 0.05, 1.5);
  const delayL = ctx.createDelay(2.0);
  delayL.delayTime.setValueAtTime(initialDelayTime, startNow);

  const delayFilterL = ctx.createBiquadFilter();
  delayFilterL.type = 'lowpass';
  delayFilterL.frequency.setValueAtTime(2900, startNow);
  delayFilterL.Q.value = 0.7;

  const delayHpf = ctx.createBiquadFilter();
  delayHpf.type = 'highpass';
  delayHpf.frequency.setValueAtTime(240, startNow);
  delayHpf.Q.value = 0.7;

  const delayR = ctx.createDelay(2.0);
  delayR.delayTime.setValueAtTime(initialDelayTime, startNow);

  const delayFilterR = ctx.createBiquadFilter();
  delayFilterR.type = 'lowpass';
  delayFilterR.frequency.setValueAtTime(2500, startNow);
  delayFilterR.Q.value = 0.7;

  const delayFeedback = createZeroGain(ctx);
  delayFeedback.gain.setValueAtTime(0.34, startNow);

  const delayWet = createZeroGain(ctx);
  delayWet.gain.setValueAtTime(clamp(initialState.fx.delay, 0, 1) * 0.42, startNow);

  const delayPanL = createOptionalPanner(ctx, -0.65);
  const delayPanR = createOptionalPanner(ctx, 0.65);

  delaySendGain.connect(delayL);
  delayL.connect(delayFilterL);
  delayFilterL.connect(delayHpf);
  delayHpf.connect(delayR);
  delayR.connect(delayFilterR);
  delayFilterR.connect(delayFeedback);
  delayFeedback.connect(delayL);

  if (delayPanL) {
    delayFilterL.connect(delayPanL);
    delayPanL.connect(delayWet);
  } else {
    delayFilterL.connect(delayWet);
  }
  if (delayPanR) {
    delayFilterR.connect(delayPanR);
    delayPanR.connect(delayWet);
  } else {
    delayFilterR.connect(delayWet);
  }
  delayWet.connect(masterFilter);

  // Shared Reverb send bus (high-passed return keeps low end tight)
  const reverbSendGain = createZeroGain(ctx);
  reverbSendGain.gain.setValueAtTime(1.0, startNow);

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulse(ctx);

  const reverbHpf = ctx.createBiquadFilter();
  reverbHpf.type = 'highpass';
  reverbHpf.frequency.setValueAtTime(240, startNow);
  reverbHpf.Q.value = 0.7;

  const reverbWet = createZeroGain(ctx);
  reverbWet.gain.setValueAtTime(clamp(initialState.fx.reverb, 0, 1) * 0.44, startNow);

  reverbSendGain.connect(convolver);
  convolver.connect(reverbHpf);
  reverbHpf.connect(reverbWet);
  reverbWet.connect(masterFilter);

  // Per-track input gains, subtle stereo panning & fixed send scalers
  const trackInputs = {} as Record<TrackId, GainNode>;
  const auxNodes: AudioNode[] = [
    masterFilter,
    masterHpf,
    masterGlue,
    masterLimiter,
    masterGain,
    delaySendGain,
    delayL,
    delayFilterL,
    delayHpf,
    delayR,
    delayFilterR,
    delayFeedback,
    delayWet,
    reverbSendGain,
    convolver,
    reverbHpf,
    reverbWet,
  ];
  if (delayPanL) auxNodes.push(delayPanL);
  if (delayPanR) auxNodes.push(delayPanR);

  for (const id of ALL_TRACKS) {
    const chGain = createZeroGain(ctx);
    const ch = initialState.mixer[id];
    const target = ch.muted ? 0 : clamp(ch.volume, 0, 1);
    chGain.gain.setValueAtTime(target, startNow);

    const pan = TRACK_PAN[id];
    const panner = pan !== 0 ? createOptionalPanner(ctx, pan) : null;
    if (panner) {
      chGain.connect(panner);
      panner.connect(masterFilter);
      auxNodes.push(panner);
    } else {
      chGain.connect(masterFilter);
    }

    trackInputs[id] = chGain;
    auxNodes.push(chGain);

    const dSendAmt = DELAY_SENDS[id];
    if (dSendAmt && dSendAmt > 0) {
      const s = createZeroGain(ctx);
      s.gain.setValueAtTime(dSendAmt, startNow);
      chGain.connect(s);
      s.connect(delaySendGain);
      auxNodes.push(s);
    }

    const rSendAmt = REVERB_SENDS[id];
    if (rSendAmt && rSendAmt > 0) {
      const s = createZeroGain(ctx);
      s.gain.setValueAtTime(rSendAmt, startNow);
      chGain.connect(s);
      s.connect(reverbSendGain);
      auxNodes.push(s);
    }
  }

  const updateMixer = (state: ProjectState, now: number): void => {
    for (const id of ALL_TRACKS) {
      const ch = state.mixer[id];
      const target = ch.muted ? 0 : clamp(ch.volume, 0, 1);
      trackInputs[id].gain.setTargetAtTime(target, now, 0.015);
    }
  };

  const updateFx = (state: ProjectState, now: number): void => {
    masterFilter.frequency.setTargetAtTime(filterNormToFreq(state.fx.filter), now, 0.02);
    masterFilter.Q.setTargetAtTime(filterNormToQ(state.fx.filter), now, 0.02);
    const nextDelayTime = clamp(stepDurationSec(state.bpm) * 3, 0.05, 1.5);
    delayL.delayTime.setTargetAtTime(nextDelayTime, now, 0.05);
    delayR.delayTime.setTargetAtTime(nextDelayTime, now, 0.05);
    delayWet.gain.setTargetAtTime(clamp(state.fx.delay, 0, 1) * 0.42, now, 0.02);
    reverbWet.gain.setTargetAtTime(clamp(state.fx.reverb, 0, 1) * 0.44, now, 0.02);
  };

  const dispose = (): void => {
    const now = ctx.currentTime;
    safeRampToZero(masterGain.gain, now, 0.015);
    disconnectNodes(auxNodes);
  };

  return {
    trackInputs,
    masterGain,
    updateMixer,
    updateFx,
    dispose,
  };
}

/** 1. Kick drum: punchy soft-clipped sine sweep + beater burst + transient click */
export function triggerKick(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const osc = ctx.createOscillator();
  const bodyGain = createZeroGain(ctx);
  const shaper = ctx.createWaveShaper();
  shaper.curve = getSoftClipCurve(accent ? 2.4 : 2.0);
  const bodyLpf = ctx.createBiquadFilter();
  bodyLpf.type = 'lowpass';
  bodyLpf.frequency.setValueAtTime(2800, time);
  bodyLpf.Q.value = 0.7;

  const clickOsc = ctx.createOscillator();
  const clickGain = createZeroGain(ctx);

  const beater = ctx.createBufferSource();
  beater.buffer = createNoiseBuffer(ctx);
  const beaterBpf = ctx.createBiquadFilter();
  beaterBpf.type = 'bandpass';
  beaterBpf.frequency.setValueAtTime(2300, time);
  beaterBpf.Q.value = 1.3;
  const beaterGain = createZeroGain(ctx);

  const peak = accent ? 0.94 : 0.78;
  const endTime = time + 0.36;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(accent ? 190 : 168, time);
  osc.frequency.exponentialRampToValueAtTime(56, time + 0.028);
  osc.frequency.exponentialRampToValueAtTime(44, time + 0.28);

  bodyGain.gain.setValueAtTime(0, time);
  bodyGain.gain.linearRampToValueAtTime(peak, time + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.31);
  bodyGain.gain.linearRampToValueAtTime(0, time + 0.34);

  clickOsc.type = 'triangle';
  clickOsc.frequency.setValueAtTime(1200, time);
  clickOsc.frequency.exponentialRampToValueAtTime(190, time + 0.018);

  clickGain.gain.setValueAtTime(0, time);
  clickGain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.16, time + 0.0015);
  clickGain.gain.linearRampToValueAtTime(0, time + 0.02);

  beaterGain.gain.setValueAtTime(0, time);
  beaterGain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.16, time + 0.0015);
  beaterGain.gain.linearRampToValueAtTime(0, time + 0.014);

  osc.connect(bodyGain);
  bodyGain.connect(shaper);
  shaper.connect(bodyLpf);
  bodyLpf.connect(dest);

  clickOsc.connect(clickGain);
  clickGain.connect(dest);

  beater.connect(beaterBpf);
  beaterBpf.connect(beaterGain);
  beaterGain.connect(dest);

  osc.onended = () => {
    disconnectNodes([osc, bodyGain, shaper, bodyLpf, clickOsc, clickGain, beater, beaterBpf, beaterGain]);
  };

  osc.start(time);
  osc.stop(endTime);
  clickOsc.start(time);
  clickOsc.stop(time + 0.026);
  beater.start(time);
  beater.stop(time + 0.02);
}

/** 2. Snare drum: dual-harmonic shell + bright high-shelved wire snap */
export function triggerSnare(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.setValueAtTime(1250, time);
  hpf.Q.value = 0.7;

  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.setValueAtTime(4500, time);
  shelf.gain.setValueAtTime(5, time);

  const noiseGain = createZeroGain(ctx);
  const shellOsc = ctx.createOscillator();
  const shellGain = createZeroGain(ctx);
  const overtoneOsc = ctx.createOscillator();
  const overtoneGain = createZeroGain(ctx);

  const noisePeak = accent ? 0.78 : 0.58;
  const endTime = time + 0.22;

  noiseGain.gain.setValueAtTime(0, time);
  noiseGain.gain.linearRampToValueAtTime(noisePeak, time + 0.002);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.185);
  noiseGain.gain.linearRampToValueAtTime(0, time + 0.205);

  shellOsc.type = 'sine';
  shellOsc.frequency.setValueAtTime(245, time);
  shellOsc.frequency.exponentialRampToValueAtTime(136, time + 0.06);

  shellGain.gain.setValueAtTime(0, time);
  shellGain.gain.linearRampToValueAtTime(accent ? 0.52 : 0.4, time + 0.002);
  shellGain.gain.exponentialRampToValueAtTime(0.001, time + 0.115);
  shellGain.gain.linearRampToValueAtTime(0, time + 0.13);

  overtoneOsc.type = 'triangle';
  overtoneOsc.frequency.setValueAtTime(365, time);
  overtoneOsc.frequency.exponentialRampToValueAtTime(280, time + 0.03);

  overtoneGain.gain.setValueAtTime(0, time);
  overtoneGain.gain.linearRampToValueAtTime(accent ? 0.16 : 0.11, time + 0.002);
  overtoneGain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
  overtoneGain.gain.linearRampToValueAtTime(0, time + 0.05);

  noise.connect(hpf);
  hpf.connect(shelf);
  shelf.connect(noiseGain);
  noiseGain.connect(dest);

  shellOsc.connect(shellGain);
  shellGain.connect(dest);

  overtoneOsc.connect(overtoneGain);
  overtoneGain.connect(dest);

  noise.onended = () => {
    disconnectNodes([
      noise,
      hpf,
      shelf,
      noiseGain,
      shellOsc,
      shellGain,
      overtoneOsc,
      overtoneGain,
    ]);
  };

  noise.start(time);
  noise.stop(endTime);
  shellOsc.start(time);
  shellOsc.stop(time + 0.14);
  overtoneOsc.start(time);
  overtoneOsc.stop(time + 0.06);
}

const lastOpenHat = new WeakMap<BaseAudioContext, { gain: GainNode; endTime: number }>();
const HAT_METAL_FREQS = [312, 467, 631, 887] as const;

/** 3. Hi-hat: metallic inharmonic partials + air noise with smooth open-hat choke */
export function triggerHat(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  open: boolean,
): void {
  // Smoothly choke previous ringing open hat without duplicate stop() calls
  const prevOpen = lastOpenHat.get(ctx);
  if (prevOpen && prevOpen.endTime > time) {
    safeRampToZero(prevOpen.gain.gain, time, 0.008);
    lastOpenHat.delete(ctx);
  }

  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);
  const noiseMix = createZeroGain(ctx);
  noiseMix.gain.setValueAtTime(0.75, time);

  const metalMix = createZeroGain(ctx);
  metalMix.gain.setValueAtTime(0.18, time);

  const metalOscs: OscillatorNode[] = [];
  for (let i = 0; i < HAT_METAL_FREQS.length; i++) {
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(HAT_METAL_FREQS[i], time);
    osc.connect(metalMix);
    metalOscs.push(osc);
  }

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.setValueAtTime(open ? 6500 : 7800, time);
  hpf.Q.value = 0.7;

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(open ? 9200 : 10600, time);
  bpf.Q.value = 0.75;

  const gain = createZeroGain(ctx);
  const decay = open ? 0.27 : 0.048;
  const endTime = time + decay + 0.03;

  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(open ? 0.44 : 0.34, time + 0.0018);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
  gain.gain.linearRampToValueAtTime(0, time + decay + 0.015);

  if (open) {
    lastOpenHat.set(ctx, { gain, endTime });
  }

  noise.connect(noiseMix);
  noiseMix.connect(hpf);
  metalMix.connect(hpf);
  hpf.connect(bpf);
  bpf.connect(gain);
  gain.connect(dest);

  noise.onended = () => {
    if (lastOpenHat.get(ctx)?.gain === gain) {
      lastOpenHat.delete(ctx);
    }
    disconnectNodes([noise, noiseMix, metalMix, ...metalOscs, hpf, bpf, gain]);
  };

  for (let i = 0; i < metalOscs.length; i++) {
    metalOscs[i].start(time);
    metalOscs[i].stop(endTime);
  }
  noise.start(time);
  noise.stop(endTime);
}

/** 4. Clap: 4-burst flam through resonant bandpass + crisp high-end air */
export function triggerClap(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(accent ? 1480 : 1320, time);
  bpf.Q.value = 1.45;

  const airHpf = ctx.createBiquadFilter();
  airHpf.type = 'highpass';
  airHpf.frequency.setValueAtTime(3200, time);
  airHpf.Q.value = 0.7;
  const airMix = createZeroGain(ctx);
  airMix.gain.setValueAtTime(0.22, time);

  const gain = createZeroGain(ctx);
  const peak = accent ? 0.7 : 0.54;
  const endTime = time + 0.28;

  gain.gain.setValueAtTime(0, time);
  // 4-burst flam: 0ms, 10ms, 21ms, 32ms
  gain.gain.linearRampToValueAtTime(peak * 0.65, time + 0.002);
  gain.gain.linearRampToValueAtTime(peak * 0.14, time + 0.009);
  gain.gain.linearRampToValueAtTime(peak * 0.75, time + 0.012);
  gain.gain.linearRampToValueAtTime(peak * 0.16, time + 0.019);
  gain.gain.linearRampToValueAtTime(peak * 0.85, time + 0.023);
  gain.gain.linearRampToValueAtTime(peak * 0.18, time + 0.03);
  gain.gain.linearRampToValueAtTime(peak, time + 0.034);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.23);
  gain.gain.linearRampToValueAtTime(0, time + 0.255);

  noise.connect(bpf);
  bpf.connect(gain);
  noise.connect(airHpf);
  airHpf.connect(airMix);
  airMix.connect(gain);
  gain.connect(dest);

  noise.onended = () => {
    disconnectNodes([noise, bpf, airHpf, airMix, gain]);
  };

  noise.start(time);
  noise.stop(endTime);
}

/** 5. Rimshot (normal: woody rimshot, accent: resonant woodblock/perc ping) */
export function triggerRim(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  if (accent) {
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const bpf = ctx.createBiquadFilter();
    const gain = createZeroGain(ctx);

    const knock = ctx.createBufferSource();
    knock.buffer = createNoiseBuffer(ctx);
    const knockBpf = ctx.createBiquadFilter();
    knockBpf.type = 'bandpass';
    knockBpf.frequency.setValueAtTime(2400, time);
    knockBpf.Q.value = 1.8;
    const knockGain = createZeroGain(ctx);
    const endTime = time + 0.12;

    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(810, time);
    oscA.frequency.exponentialRampToValueAtTime(760, time + 0.01);

    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(1215, time);
    oscB.frequency.exponentialRampToValueAtTime(1140, time + 0.01);

    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(1650, time);
    bpf.Q.value = 1.5;

    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.54, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.085);
    gain.gain.linearRampToValueAtTime(0, time + 0.1);

    knockGain.gain.setValueAtTime(0, time);
    knockGain.gain.linearRampToValueAtTime(0.24, time + 0.0012);
    knockGain.gain.linearRampToValueAtTime(0, time + 0.01);

    oscA.connect(bpf);
    oscB.connect(bpf);
    bpf.connect(gain);
    gain.connect(dest);

    knock.connect(knockBpf);
    knockBpf.connect(knockGain);
    knockGain.connect(dest);

    oscA.onended = () => {
      disconnectNodes([oscA, oscB, bpf, gain, knock, knockBpf, knockGain]);
    };

    oscA.start(time);
    oscA.stop(endTime);
    oscB.start(time);
    oscB.stop(endTime);
    knock.start(time);
    knock.stop(time + 0.018);
    return;
  }

  const body = ctx.createOscillator();
  const bodyGain = createZeroGain(ctx);
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);
  const bpf = ctx.createBiquadFilter();
  const noiseGain = createZeroGain(ctx);
  const endTime = time + 0.07;

  body.type = 'triangle';
  body.frequency.setValueAtTime(510, time);
  body.frequency.exponentialRampToValueAtTime(340, time + 0.026);

  bodyGain.gain.setValueAtTime(0, time);
  bodyGain.gain.linearRampToValueAtTime(0.54, time + 0.002);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.042);
  bodyGain.gain.linearRampToValueAtTime(0, time + 0.055);

  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(1850, time);
  bpf.Q.value = 2.8;

  noiseGain.gain.setValueAtTime(0, time);
  noiseGain.gain.linearRampToValueAtTime(0.42, time + 0.0015);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.022);
  noiseGain.gain.linearRampToValueAtTime(0, time + 0.032);

  body.connect(bodyGain);
  bodyGain.connect(dest);
  noise.connect(bpf);
  bpf.connect(noiseGain);
  noiseGain.connect(dest);

  body.onended = () => {
    disconnectNodes([body, bodyGain, noise, bpf, noiseGain]);
  };

  body.start(time);
  body.stop(endTime);
  noise.start(time);
  noise.stop(time + 0.042);
}

/** 6. Tom: fundamental sine + drumhead overtone + stick skin-hit */
export function triggerTom(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const osc = ctx.createOscillator();
  const gain = createZeroGain(ctx);
  const overtone = ctx.createOscillator();
  const overtoneGain = createZeroGain(ctx);

  const skin = ctx.createBufferSource();
  skin.buffer = createNoiseBuffer(ctx);
  const skinBpf = ctx.createBiquadFilter();
  skinBpf.type = 'bandpass';
  skinBpf.frequency.setValueAtTime(950, time);
  skinBpf.Q.value = 1.2;
  const skinGain = createZeroGain(ctx);

  const startFreq = accent ? 265 : 178;
  const endFreq = accent ? 138 : 88;
  const decay = accent ? 0.18 : 0.22;
  const endTime = time + decay + 0.04;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(startFreq, time);
  osc.frequency.exponentialRampToValueAtTime(endFreq, time + (accent ? 0.12 : 0.14));

  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.72 : 0.8, time + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
  gain.gain.linearRampToValueAtTime(0, time + decay + 0.02);

  overtone.type = 'triangle';
  overtone.frequency.setValueAtTime(startFreq * 1.48, time);
  overtone.frequency.exponentialRampToValueAtTime(endFreq * 1.48, time + 0.048);

  overtoneGain.gain.setValueAtTime(0, time);
  overtoneGain.gain.linearRampToValueAtTime(0.24, time + 0.002);
  overtoneGain.gain.exponentialRampToValueAtTime(0.001, time + 0.048);
  overtoneGain.gain.linearRampToValueAtTime(0, time + 0.058);

  skinGain.gain.setValueAtTime(0, time);
  skinGain.gain.linearRampToValueAtTime(0.16, time + 0.0015);
  skinGain.gain.linearRampToValueAtTime(0, time + 0.018);

  osc.connect(gain);
  gain.connect(dest);
  overtone.connect(overtoneGain);
  overtoneGain.connect(dest);
  skin.connect(skinBpf);
  skinBpf.connect(skinGain);
  skinGain.connect(dest);

  osc.onended = () => {
    disconnectNodes([osc, gain, overtone, overtoneGain, skin, skinBpf, skinGain]);
  };

  osc.start(time);
  osc.stop(endTime);
  overtone.start(time);
  overtone.stop(time + 0.068);
  skin.start(time);
  skin.stop(time + 0.026);
}

const lastBassVoice = new WeakMap<BaseAudioContext, { amp: GainNode; endTime: number }>();

/** 7. Monophonic synth bass: true mono choke, warm soft-clipped saw + triangle sub */
export function triggerBass(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  freq: number,
  accent: boolean,
  stepDur: number,
  tieSteps = 1,
  gateSecOverride?: number,
): void {
  // True monophonic choke: smoothly silence any overlapping previous bass voice
  const prev = lastBassVoice.get(ctx);
  if (prev && prev.endTime > time) {
    safeRampToZero(prev.amp.gain, Math.max(0, time - 0.003), 0.006);
    lastBassVoice.delete(ctx);
  }

  const saw = ctx.createOscillator();
  const sub = ctx.createOscillator();
  const subMix = createZeroGain(ctx);
  const shaper = ctx.createWaveShaper();
  shaper.curve = getSoftClipCurve(accent ? 2.0 : 1.55);
  const filter = ctx.createBiquadFilter();
  const amp = createZeroGain(ctx);

  saw.type = 'sawtooth';
  saw.frequency.setValueAtTime(freq, time);
  saw.detune.setValueAtTime(3, time);
  // Fundamental triangle reinforcement (stays above 55Hz HPF for phone speakers)
  sub.type = 'triangle';
  sub.frequency.setValueAtTime(freq, time);

  subMix.gain.setValueAtTime(0.55, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 4.4 : 2.2;
  const peakCutoff = accent ? Math.min(2600, freq * 14) : Math.min(1250, freq * 7.2);
  const baseCutoff = Math.max(120, freq * 2.1);

  let endTime: number;
  if (tieSteps > 1) {
    const gateSec = gateSecOverride ?? tieSteps * stepDur;
    const attackSec = 0.008;
    const decayEnd = time + Math.min(0.1, gateSec * 0.35);
    const releaseStart = time + Math.max(attackSec + 0.02, gateSec - 0.015);
    const releaseEnd = releaseStart + 0.06;
    endTime = releaseEnd + 0.025;

    const peak = accent ? 0.52 : 0.42;
    const sustain = peak * 0.78;
    const sustainCutoff = Math.max(160, freq * 2.9);

    filter.frequency.setValueAtTime(baseCutoff, time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + 0.008);
    filter.frequency.exponentialRampToValueAtTime(sustainCutoff, time + Math.min(0.14, gateSec * 0.6));

    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + attackSec);
    amp.gain.linearRampToValueAtTime(sustain, decayEnd);
    amp.gain.setValueAtTime(sustain, releaseStart);
    amp.gain.linearRampToValueAtTime(0, releaseEnd);
  } else {
    const noteLen = Math.max(0.11, Math.min(0.45, stepDur * (accent ? 1.5 : 1.15)));
    endTime = time + noteLen + 0.04;

    filter.frequency.setValueAtTime(baseCutoff, time);
    filter.frequency.linearRampToValueAtTime(peakCutoff, time + 0.008);
    filter.frequency.exponentialRampToValueAtTime(baseCutoff, time + noteLen);

    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(accent ? 0.54 : 0.42, time + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.001, time + noteLen);
    amp.gain.linearRampToValueAtTime(0, time + noteLen + 0.02);
  }

  lastBassVoice.set(ctx, { amp, endTime });

  saw.connect(shaper);
  sub.connect(subMix);
  subMix.connect(shaper);
  shaper.connect(filter);
  filter.connect(amp);
  amp.connect(dest);

  saw.onended = () => {
    if (lastBassVoice.get(ctx)?.amp === amp) {
      lastBassVoice.delete(ctx);
    }
    disconnectNodes([saw, sub, subMix, shaper, filter, amp]);
  };

  saw.start(time);
  saw.stop(endTime);
  sub.start(time);
  sub.stop(endTime);
}

const CHORD_PANS = [0, -0.32, 0.32] as const;

/** 8. Stereo Juno synth: 3-voice stereo supersaw lead or lush detuned poly chords */
export function triggerSynth(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  freqs: number[],
  isChord: boolean,
  stepDur: number,
  tieSteps = 1,
  gateSecOverride?: number,
): void {
  if (freqs.length === 0) return;

  const filter = ctx.createBiquadFilter();
  const amp = createZeroGain(ctx);
  const peak = isChord ? 0.125 * Math.min(freqs.length, 3) : 0.2;

  filter.type = 'lowpass';
  filter.Q.value = isChord ? 1.15 : 2.0;

  let endTime: number;
  if (tieSteps > 1) {
    const gateSec = gateSecOverride ?? tieSteps * stepDur;
    const attackSec = 0.014;
    const decayEnd = time + Math.min(0.12, gateSec * 0.35);
    const releaseStart = time + Math.max(attackSec + 0.02, gateSec - 0.015);
    const releaseEnd = releaseStart + 0.095;
    endTime = releaseEnd + 0.03;

    const sustain = peak * 0.8;
    filter.frequency.setValueAtTime(isChord ? 2600 : 3600, time);
    filter.frequency.exponentialRampToValueAtTime(
      isChord ? 1350 : 1850,
      time + Math.min(0.18, gateSec * 0.55),
    );

    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + attackSec);
    amp.gain.linearRampToValueAtTime(sustain, decayEnd);
    amp.gain.setValueAtTime(sustain, releaseStart);
    amp.gain.linearRampToValueAtTime(0, releaseEnd);
  } else {
    const noteLen = Math.max(0.14, Math.min(0.65, stepDur * (isChord ? 2.1 : 1.4)));
    endTime = time + noteLen + 0.05;

    filter.frequency.setValueAtTime(isChord ? 2500 : 3400, time);
    filter.frequency.exponentialRampToValueAtTime(isChord ? 1000 : 1250, time + noteLen);

    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.001, time + noteLen);
    amp.gain.linearRampToValueAtTime(0, time + noteLen + 0.03);
  }

  filter.connect(amp);
  amp.connect(dest);

  const oscs: OscillatorNode[] = [];
  const cleanupNodes: AudioNode[] = [];

  if (isChord) {
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      const panner = createOptionalPanner(ctx, CHORD_PANS[i % CHORD_PANS.length]);
      const voiceDest: AudioNode = panner ?? filter;
      if (panner) {
        panner.connect(filter);
        cleanupNodes.push(panner);
      }

      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(f, time);
      saw.detune.setValueAtTime(-7, time);
      saw.connect(voiceDest);

      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      tri.frequency.setValueAtTime(f, time);
      tri.detune.setValueAtTime(7, time);
      tri.connect(voiceDest);

      oscs.push(saw, tri);
    }
  } else {
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];

      const sawL = ctx.createOscillator();
      sawL.type = 'sawtooth';
      sawL.frequency.setValueAtTime(f, time);
      sawL.detune.setValueAtTime(-10, time);
      const panL = createOptionalPanner(ctx, -0.42);
      if (panL) {
        sawL.connect(panL);
        panL.connect(filter);
        cleanupNodes.push(panL);
      } else {
        sawL.connect(filter);
      }

      const sawR = ctx.createOscillator();
      sawR.type = 'sawtooth';
      sawR.frequency.setValueAtTime(f, time);
      sawR.detune.setValueAtTime(10, time);
      const panR = createOptionalPanner(ctx, 0.42);
      if (panR) {
        sawR.connect(panR);
        panR.connect(filter);
        cleanupNodes.push(panR);
      } else {
        sawR.connect(filter);
      }

      const center = ctx.createOscillator();
      center.type = 'triangle';
      center.frequency.setValueAtTime(f, time);
      const centerMix = createZeroGain(ctx);
      centerMix.gain.setValueAtTime(0.75, time);
      center.connect(centerMix);
      centerMix.connect(filter);
      cleanupNodes.push(centerMix);

      oscs.push(sawL, sawR, center);
    }
  }

  const primary = oscs[0];
  primary.onended = () => {
    disconnectNodes([...oscs, ...cleanupNodes, filter, amp]);
  };

  for (let i = 0; i < oscs.length; i++) {
    oscs[i].start(time);
    oscs[i].stop(endTime);
  }
}
