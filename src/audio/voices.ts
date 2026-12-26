import { clamp, stepDurationSec } from '../music/timing';
import { ALL_TRACKS, type ProjectState, type TrackId } from '../state/types';
import {
  createNoiseBuffer,
  createReverbImpulse,
  createZeroGain,
  disconnectNodes,
  filterNormToFreq,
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
  hat: 0.18,
  rim: 0.22,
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

export function createMasterGraph(ctx: BaseAudioContext, initialState: ProjectState): MasterGraph {
  const startNow = ctx.currentTime;

  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.value = filterNormToFreq(initialState.fx.filter);
  masterFilter.Q.value = 1.4;

  // Small-speaker excursion protection: 55Hz high-pass
  const masterHpf = ctx.createBiquadFilter();
  masterHpf.type = 'highpass';
  masterHpf.frequency.value = 55;
  masterHpf.Q.value = 0.707;

  // Soft peak limiter to prevent clipping
  const masterLimiter = ctx.createDynamicsCompressor();
  masterLimiter.threshold.value = -3;
  masterLimiter.knee.value = 6;
  masterLimiter.ratio.value = 12;
  masterLimiter.attack.value = 0.003;
  masterLimiter.release.value = 0.12;

  const masterGain = createZeroGain(ctx);

  masterFilter.connect(masterHpf);
  masterHpf.connect(masterLimiter);
  masterLimiter.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Shared Delay send bus (tempo-synced dotted 8th)
  const delaySendGain = createZeroGain(ctx);
  delaySendGain.gain.setValueAtTime(1.0, startNow);

  const delayNode = ctx.createDelay(2.0);
  const initialDelayTime = clamp(stepDurationSec(initialState.bpm) * 3, 0.05, 1.5);
  delayNode.delayTime.setValueAtTime(initialDelayTime, startNow);

  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'lowpass';
  delayFilter.frequency.setValueAtTime(2600, startNow);
  delayFilter.Q.value = 0.7;

  const delayFeedback = createZeroGain(ctx);
  delayFeedback.gain.setValueAtTime(0.36, startNow);

  const delayWet = createZeroGain(ctx);
  delayWet.gain.setValueAtTime(clamp(initialState.fx.delay, 0, 1) * 0.42, startNow);

  delaySendGain.connect(delayNode);
  delayNode.connect(delayFilter);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayFilter.connect(delayWet);
  delayWet.connect(masterFilter);

  // Shared Reverb send bus
  const reverbSendGain = createZeroGain(ctx);
  reverbSendGain.gain.setValueAtTime(1.0, startNow);

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulse(ctx);

  const reverbWet = createZeroGain(ctx);
  reverbWet.gain.setValueAtTime(clamp(initialState.fx.reverb, 0, 1) * 0.45, startNow);

  reverbSendGain.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(masterFilter);

  // Per-track input gains & fixed send scalers
  const trackInputs = {} as Record<TrackId, GainNode>;
  const auxNodes: AudioNode[] = [
    masterFilter,
    masterHpf,
    masterLimiter,
    masterGain,
    delaySendGain,
    delayNode,
    delayFilter,
    delayFeedback,
    delayWet,
    reverbSendGain,
    convolver,
    reverbWet,
  ];

  for (const id of ALL_TRACKS) {
    const chGain = createZeroGain(ctx);
    const ch = initialState.mixer[id];
    const target = ch.muted ? 0 : clamp(ch.volume, 0, 1);
    chGain.gain.setValueAtTime(target, startNow);
    chGain.connect(masterFilter);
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
    const nextDelayTime = clamp(stepDurationSec(state.bpm) * 3, 0.05, 1.5);
    delayNode.delayTime.setTargetAtTime(nextDelayTime, now, 0.05);
    delayWet.gain.setTargetAtTime(clamp(state.fx.delay, 0, 1) * 0.42, now, 0.02);
    reverbWet.gain.setTargetAtTime(clamp(state.fx.reverb, 0, 1) * 0.45, now, 0.02);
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

/** 1. Kick drum: punchy sine pitch-sweep + subtle transient click */
export function triggerKick(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const osc = ctx.createOscillator();
  const bodyGain = createZeroGain(ctx);
  const clickOsc = ctx.createOscillator();
  const clickGain = createZeroGain(ctx);

  const peak = accent ? 1.05 : 0.85;
  const endTime = time + 0.36;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(accent ? 175 : 155, time);
  osc.frequency.exponentialRampToValueAtTime(48, time + 0.085);
  osc.frequency.exponentialRampToValueAtTime(38, time + 0.3);

  bodyGain.gain.setValueAtTime(0, time);
  bodyGain.gain.linearRampToValueAtTime(peak, time + 0.004);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.32);
  bodyGain.gain.linearRampToValueAtTime(0, time + 0.34);

  clickOsc.type = 'triangle';
  clickOsc.frequency.setValueAtTime(1400, time);
  clickOsc.frequency.exponentialRampToValueAtTime(180, time + 0.018);

  clickGain.gain.setValueAtTime(0, time);
  clickGain.gain.linearRampToValueAtTime(accent ? 0.28 : 0.18, time + 0.002);
  clickGain.gain.linearRampToValueAtTime(0, time + 0.022);

  osc.connect(bodyGain);
  bodyGain.connect(dest);
  clickOsc.connect(clickGain);
  clickGain.connect(dest);

  osc.onended = () => {
    disconnectNodes([osc, bodyGain, clickOsc, clickGain]);
  };

  osc.start(time);
  osc.stop(endTime);
  clickOsc.start(time);
  clickOsc.stop(time + 0.03);
}

/** 2. Snare drum: bandpass noise snap + tuned triangle body */
export function triggerSnare(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(accent ? 2200 : 1850, time);
  filter.Q.value = 0.85;

  const noiseGain = createZeroGain(ctx);
  const bodyOsc = ctx.createOscillator();
  const bodyGain = createZeroGain(ctx);

  const noisePeak = accent ? 0.82 : 0.62;
  const endTime = time + 0.22;

  noiseGain.gain.setValueAtTime(0, time);
  noiseGain.gain.linearRampToValueAtTime(noisePeak, time + 0.003);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
  noiseGain.gain.linearRampToValueAtTime(0, time + 0.2);

  bodyOsc.type = 'triangle';
  bodyOsc.frequency.setValueAtTime(215, time);
  bodyOsc.frequency.exponentialRampToValueAtTime(118, time + 0.075);

  bodyGain.gain.setValueAtTime(0, time);
  bodyGain.gain.linearRampToValueAtTime(accent ? 0.45 : 0.34, time + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
  bodyGain.gain.linearRampToValueAtTime(0, time + 0.125);

  noise.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(dest);
  bodyOsc.connect(bodyGain);
  bodyGain.connect(dest);

  noise.onended = () => {
    disconnectNodes([noise, filter, noiseGain, bodyOsc, bodyGain]);
  };

  noise.start(time);
  noise.stop(endTime);
  bodyOsc.start(time);
  bodyOsc.stop(time + 0.14);
}

const lastOpenHat = new WeakMap<BaseAudioContext, { gain: GainNode; endTime: number }>();

/** 3. Hi-hat: crisp high-passed noise with closed/open decay and realistic open-hat choke */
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

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.setValueAtTime(open ? 6800 : 8200, time);
  hpf.Q.value = 0.7;

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(open ? 9400 : 10800, time);
  bpf.Q.value = 0.6;

  const gain = createZeroGain(ctx);
  const decay = open ? 0.24 : 0.055;
  const endTime = time + decay + 0.03;

  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(open ? 0.48 : 0.36, time + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
  gain.gain.linearRampToValueAtTime(0, time + decay + 0.015);

  if (open) {
    lastOpenHat.set(ctx, { gain, endTime });
  }

  noise.connect(hpf);
  hpf.connect(bpf);
  bpf.connect(gain);
  gain.connect(dest);

  noise.onended = () => {
    if (lastOpenHat.get(ctx)?.gain === gain) {
      lastOpenHat.delete(ctx);
    }
    disconnectNodes([noise, hpf, bpf, gain]);
  };

  noise.start(time);
  noise.stop(endTime);
}

/** 4. Clap: classic 3-burst filtered noise envelope */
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
  bpf.frequency.setValueAtTime(accent ? 1500 : 1280, time);
  bpf.Q.value = 1.25;

  const gain = createZeroGain(ctx);
  const peak = accent ? 0.72 : 0.54;
  const endTime = time + 0.26;

  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(peak * 0.75, time + 0.003);
  gain.gain.linearRampToValueAtTime(peak * 0.12, time + 0.012);
  gain.gain.linearRampToValueAtTime(peak * 0.85, time + 0.017);
  gain.gain.linearRampToValueAtTime(peak * 0.15, time + 0.026);
  gain.gain.linearRampToValueAtTime(peak, time + 0.032);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
  gain.gain.linearRampToValueAtTime(0, time + 0.24);

  noise.connect(bpf);
  bpf.connect(gain);
  gain.connect(dest);

  noise.onended = () => {
    disconnectNodes([noise, bpf, gain]);
  };

  noise.start(time);
  noise.stop(endTime);
}

/** 5. Rimshot (normal: woody rimshot, accent: perc/woodblock ping) */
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
    const endTime = time + 0.12;

    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(840, time);
    oscB.type = 'sine';
    oscB.frequency.setValueAtTime(1260, time);

    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(1600, time);
    bpf.Q.value = 1.4;

    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.55, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.085);
    gain.gain.linearRampToValueAtTime(0, time + 0.1);

    oscA.connect(bpf);
    oscB.connect(bpf);
    bpf.connect(gain);
    gain.connect(dest);

    oscA.onended = () => {
      disconnectNodes([oscA, oscB, bpf, gain]);
    };

    oscA.start(time);
    oscA.stop(endTime);
    oscB.start(time);
    oscB.stop(endTime);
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
  body.frequency.setValueAtTime(460, time);
  body.frequency.exponentialRampToValueAtTime(310, time + 0.032);

  bodyGain.gain.setValueAtTime(0, time);
  bodyGain.gain.linearRampToValueAtTime(0.52, time + 0.002);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.042);
  bodyGain.gain.linearRampToValueAtTime(0, time + 0.055);

  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(1750, time);
  bpf.Q.value = 2.2;

  noiseGain.gain.setValueAtTime(0, time);
  noiseGain.gain.linearRampToValueAtTime(0.36, time + 0.0015);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.025);
  noiseGain.gain.linearRampToValueAtTime(0, time + 0.035);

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
  noise.stop(time + 0.045);
}

/** 6. Tom (normal: low-mid tom, accent: high tom for fills) */
export function triggerTom(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  accent: boolean,
): void {
  const osc = ctx.createOscillator();
  const gain = createZeroGain(ctx);
  const click = ctx.createOscillator();
  const clickGain = createZeroGain(ctx);

  const startFreq = accent ? 275 : 185;
  const endFreq = accent ? 140 : 92;
  const decay = accent ? 0.18 : 0.22;
  const endTime = time + decay + 0.04;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(startFreq, time);
  osc.frequency.exponentialRampToValueAtTime(endFreq, time + (accent ? 0.12 : 0.14));

  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(accent ? 0.72 : 0.8, time + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
  gain.gain.linearRampToValueAtTime(0, time + decay + 0.02);

  click.type = 'triangle';
  click.frequency.setValueAtTime(accent ? 980 : 720, time);
  click.frequency.exponentialRampToValueAtTime(220, time + 0.016);

  clickGain.gain.setValueAtTime(0, time);
  clickGain.gain.linearRampToValueAtTime(0.18, time + 0.002);
  clickGain.gain.linearRampToValueAtTime(0, time + 0.02);

  osc.connect(gain);
  gain.connect(dest);
  click.connect(clickGain);
  clickGain.connect(dest);

  osc.onended = () => {
    disconnectNodes([osc, gain, click, clickGain]);
  };

  osc.start(time);
  osc.stop(endTime);
  click.start(time);
  click.stop(time + 0.028);
}

/** 7. Monophonic synth bass: fundamental triangle + filtered saw pluck / legato sustain */
export function triggerBass(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  freq: number,
  accent: boolean,
  stepDur: number,
  tieSteps = 1,
): void {
  const saw = ctx.createOscillator();
  const sub = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const amp = createZeroGain(ctx);
  const subMix = createZeroGain(ctx);

  saw.type = 'sawtooth';
  saw.frequency.setValueAtTime(freq, time);
  // Fundamental triangle reinforcement (stays above 55Hz HPF for phone speakers)
  sub.type = 'triangle';
  sub.frequency.setValueAtTime(freq, time);

  subMix.gain.setValueAtTime(0.45, time);

  filter.type = 'lowpass';
  filter.Q.value = accent ? 5.2 : 2.6;
  const peakCutoff = accent ? Math.min(2600, freq * 14) : Math.min(1200, freq * 7);
  const baseCutoff = Math.max(120, freq * 2.1);

  let endTime: number;
  if (tieSteps > 1) {
    const gateSec = tieSteps * stepDur;
    const attackSec = 0.008;
    const decayEnd = time + Math.min(0.1, gateSec * 0.35);
    const releaseStart = time + Math.max(attackSec + 0.02, gateSec - 0.015);
    const releaseEnd = releaseStart + 0.06;
    endTime = releaseEnd + 0.025;

    const peak = accent ? 0.56 : 0.44;
    const sustain = peak * 0.76;
    const sustainCutoff = Math.max(160, freq * 2.8);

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
    amp.gain.linearRampToValueAtTime(accent ? 0.58 : 0.44, time + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.001, time + noteLen);
    amp.gain.linearRampToValueAtTime(0, time + noteLen + 0.02);
  }

  saw.connect(filter);
  sub.connect(subMix);
  subMix.connect(filter);
  filter.connect(amp);
  amp.connect(dest);

  saw.onended = () => {
    disconnectNodes([saw, sub, subMix, filter, amp]);
  };

  saw.start(time);
  saw.stop(endTime);
  sub.start(time);
  sub.stop(endTime);
}

/** 6. Polyphonic / lead synth: detuned warm oscillators with optional legato sustain */
export function triggerSynth(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  freqs: number[],
  isChord: boolean,
  stepDur: number,
  tieSteps = 1,
): void {
  if (freqs.length === 0) return;

  const filter = ctx.createBiquadFilter();
  const amp = createZeroGain(ctx);
  const voiceScale = isChord ? 0.16 : 0.24;
  const peak = voiceScale * Math.min(freqs.length, 3);

  filter.type = 'lowpass';
  filter.Q.value = isChord ? 1.4 : 2.2;

  let endTime: number;
  if (tieSteps > 1) {
    const gateSec = tieSteps * stepDur;
    const attackSec = 0.014;
    const decayEnd = time + Math.min(0.12, gateSec * 0.35);
    const releaseStart = time + Math.max(attackSec + 0.02, gateSec - 0.015);
    const releaseEnd = releaseStart + 0.095;
    endTime = releaseEnd + 0.03;

    const sustain = peak * 0.8;
    filter.frequency.setValueAtTime(isChord ? 2500 : 3400, time);
    filter.frequency.exponentialRampToValueAtTime(
      isChord ? 1300 : 1750,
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

    filter.frequency.setValueAtTime(isChord ? 2400 : 3200, time);
    filter.frequency.exponentialRampToValueAtTime(isChord ? 950 : 1200, time + noteLen);

    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.001, time + noteLen);
    amp.gain.linearRampToValueAtTime(0, time + noteLen + 0.03);
  }

  filter.connect(amp);
  amp.connect(dest);

  const oscs: OscillatorNode[] = [];
  const detunes = isChord ? [0] : [-6, 6];

  for (let i = 0; i < freqs.length; i++) {
    for (let d = 0; d < detunes.length; d++) {
      const osc = ctx.createOscillator();
      osc.type = isChord ? 'triangle' : d === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i], time);
      if (detunes[d] !== 0) osc.detune.setValueAtTime(detunes[d], time);
      osc.connect(filter);
      oscs.push(osc);
    }
  }

  const primary = oscs[0];
  primary.onended = () => {
    disconnectNodes([...oscs, filter, amp]);
  };

  for (let i = 0; i < oscs.length; i++) {
    oscs[i].start(time);
    oscs[i].stop(endTime);
  }
}
