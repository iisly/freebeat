import { getChordMidis, midiToFreq, scaleDegreeToMidi } from '../music/scale';
import {
  clampNextNoteTime,
  getStepSwingOffsetSec,
  getTiedGateDurationSec,
  getTiedRunLength,
  stepDurationSec,
} from '../music/timing';
import {
  BASS_BASE_OCTAVE,
  STEPS,
  SYNTH_BASE_OCTAVE,
  type DrumTrackId,
  type ProjectState,
} from '../state/types';
import { safeRampToValue, safeRampToZero } from './safety';
import {
  createMasterGraph,
  MASTER_NOMINAL_GAIN,
  triggerBass,
  triggerClap,
  triggerHat,
  triggerKick,
  triggerRim,
  triggerSnare,
  triggerSynth,
  triggerTom,
  type MasterGraph,
} from './voices';

export interface VisualStepEvent {
  step: number;
  patternIndex: number;
  time: number;
}

type AudioContextCtor = typeof AudioContext;

export function schedulePatternStep(
  ctx: BaseAudioContext,
  graph: MasterGraph,
  state: ProjectState,
  patternIndex: number,
  stepIndex: number,
  when: number,
): void {
  const pattern = state.patterns[patternIndex];
  if (!pattern) return;

  const stepDur = stepDurationSec(state.bpm);

  const k = pattern.drums.kick[stepIndex];
  if (k > 0) triggerKick(ctx, graph.trackInputs.kick, when, k === 2);

  const s = pattern.drums.snare[stepIndex];
  if (s > 0) triggerSnare(ctx, graph.trackInputs.snare, when, s === 2);

  const h = pattern.drums.hat[stepIndex];
  if (h > 0) triggerHat(ctx, graph.trackInputs.hat, when, h === 2);

  const c = pattern.drums.clap[stepIndex];
  if (c > 0) triggerClap(ctx, graph.trackInputs.clap, when, c === 2);

  const r = pattern.drums.rim[stepIndex];
  if (r > 0) triggerRim(ctx, graph.trackInputs.rim, when, r === 2);

  const t = pattern.drums.tom[stepIndex];
  if (t > 0) triggerTom(ctx, graph.trackInputs.tom, when, t === 2);

  const bassLen = getTiedRunLength(
    pattern.bass,
    stepIndex,
    (prev, cur) => Boolean(cur.tie) && prev.degree === cur.degree && prev.accent === cur.accent,
  );
  if (bassLen > 0) {
    const bassNote = pattern.bass[stepIndex]!;
    const midi = scaleDegreeToMidi(state.root, state.scale, bassNote.degree, BASS_BASE_OCTAVE);
    const gateSec =
      bassLen > 1
        ? getTiedGateDurationSec(stepIndex, bassLen, state.bpm, state.swing)
        : stepDur;
    triggerBass(
      ctx,
      graph.trackInputs.bass,
      when,
      midiToFreq(midi),
      bassNote.accent,
      stepDur,
      bassLen,
      gateSec,
    );
  }

  const synthLen = getTiedRunLength(
    pattern.synth,
    stepIndex,
    (prev, cur) => Boolean(cur.tie) && prev.degree === cur.degree && prev.chord === cur.chord,
  );
  if (synthLen > 0) {
    const synthNote = pattern.synth[stepIndex]!;
    const midis = synthNote.chord
      ? getChordMidis(state.root, state.scale, synthNote.degree, SYNTH_BASE_OCTAVE)
      : [scaleDegreeToMidi(state.root, state.scale, synthNote.degree, SYNTH_BASE_OCTAVE)];
    const gateSec =
      synthLen > 1
        ? getTiedGateDurationSec(stepIndex, synthLen, state.bpm, state.swing)
        : stepDur;
    triggerSynth(
      ctx,
      graph.trackInputs.synth,
      when,
      midis.map(midiToFreq),
      synthNote.chord,
      stepDur,
      synthLen,
      gateSec,
    );
  }
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private graph: MasterGraph | null = null;
  private stateGetter: () => ProjectState;
  private playing = false;
  private startToken = 0;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private chainPatternIndex = 0;
  private visualQueue: VisualStepEvent[] = [];
  private lastVisual: VisualStepEvent | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private boundOnVisibility: () => void;
  private boundOnPageHide: () => void;

  constructor(stateGetter: () => ProjectState) {
    this.stateGetter = stateGetter;
    this.boundOnVisibility = () => {
      if (document.visibilityState === 'visible' && this.playing) {
        void this.ensureRunning();
        void this.acquireWakeLock();
      }
    };
    this.boundOnPageHide = () => {
      this.shutdown();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundOnVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.boundOnPageHide);
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const win = window as Window & { webkitAudioContext?: AudioContextCtor };
    const Ctor = window.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) return null;

    // IMPORTANT: Never pass { latencyHint: 'interactive' } to avoid UI underrun crackles
    const ctx = new Ctor();
    const state = this.stateGetter();
    const graph = createMasterGraph(ctx, state);
    graph.masterGain.gain.setValueAtTime(0, ctx.currentTime);

    ctx.onstatechange = () => {
      // iOS Safari 'interrupted' state recovery when active
      const s = ctx.state as AudioContextState | 'interrupted';
      if (
        this.playing &&
        (s === 'interrupted' || s === 'suspended') &&
        document.visibilityState === 'visible'
      ) {
        void ctx.resume().catch(() => {
          // Will retry on next user gesture
        });
      }
    };

    this.ctx = ctx;
    this.graph = graph;
    return ctx;
  }

  private async ensureRunning(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const s = ctx.state as AudioContextState | 'interrupted';
    if (s === 'suspended' || s === 'interrupted') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume failure until next gesture
      }
    }
  }

  private openMasterGate(): void {
    if (!this.ctx || !this.graph) return;
    safeRampToValue(this.graph.masterGain.gain, MASTER_NOMINAL_GAIN, this.ctx.currentTime, 0.012);
  }

  /** Switches the active chain playback bar cleanly on the next step */
  jumpToPattern(patternIndex: number): void {
    if (!this.playing) return;
    const state = this.stateGetter();
    if (!state.chain) return;
    this.chainPatternIndex = Math.max(0, Math.min(state.barCount - 1, Math.trunc(patternIndex)));
  }

  async start(): Promise<void> {
    if (this.playing) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.graph) return;

    const token = ++this.startToken;
    await this.ensureRunning();
    if (token !== this.startToken) return;
    this.playing = true;

    const state = this.stateGetter();
    this.graph.updateMixer(state, ctx.currentTime);
    this.graph.updateFx(state, ctx.currentTime);
    this.openMasterGate();

    this.currentStep = 0;
    this.chainPatternIndex = state.activePattern % state.barCount;
    this.nextStepTime = ctx.currentTime + 0.035;
    this.visualQueue = [];
    this.lastVisual = null;

    if (this.timerId !== null) {
      clearInterval(this.timerId);
    }
    this.timerId = setInterval(() => this.schedulerTick(), 25);
    void this.acquireWakeLock();
  }

  stop(): void {
    this.startToken++;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.playing = false;
    this.visualQueue = [];
    this.lastVisual = null;

    if (this.ctx && this.graph) {
      safeRampToZero(this.graph.masterGain.gain, this.ctx.currentTime, 0.018);
    }
    void this.releaseWakeLock();
  }

  syncState(state: ProjectState): void {
    if (!this.ctx || !this.graph) return;
    const now = this.ctx.currentTime;
    this.graph.updateMixer(state, now);
    this.graph.updateFx(state, now);
  }

  private schedulerTick(): void {
    if (!this.playing || !this.ctx || !this.graph) return;
    const state = this.stateGetter();
    const now = this.ctx.currentTime;
    const lookaheadSec = 0.12;

    // Prevent burst clicks after backgrounding / main-thread stall
    this.nextStepTime = clampNextNoteTime(this.nextStepTime, now, 0.15, 0.02);

    let scheduledCount = 0;
    while (this.nextStepTime < now + lookaheadSec && scheduledCount < 4) {
      if (this.chainPatternIndex >= state.barCount) {
        this.chainPatternIndex = 0;
      }
      const patternIndex = state.chain ? this.chainPatternIndex : state.activePattern;
      const stepIndex = this.currentStep;
      const swingOffset = getStepSwingOffsetSec(stepIndex, state.bpm, state.swing);
      const triggerTime = this.nextStepTime + swingOffset;

      schedulePatternStep(this.ctx, this.graph, state, patternIndex, stepIndex, triggerTime);

      this.visualQueue.push({
        step: stepIndex,
        patternIndex,
        time: triggerTime,
      });

      this.nextStepTime += stepDurationSec(state.bpm);
      this.currentStep = (this.currentStep + 1) % STEPS;
      if (this.currentStep === 0 && state.chain) {
        this.chainPatternIndex = (this.chainPatternIndex + 1) % state.barCount;
      }
      scheduledCount++;
    }
  }

  getVisualStep(): VisualStepEvent | null {
    if (!this.playing || !this.ctx) return null;
    const now = this.ctx.currentTime;
    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now + 0.008) {
      this.lastVisual = this.visualQueue.shift() ?? this.lastVisual;
    }
    return this.lastVisual;
  }

  async previewDrum(track: DrumTrackId, accent = false): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.graph) return;
    await this.ensureRunning();
    if (!this.playing) this.openMasterGate();
    const when = ctx.currentTime + 0.01;
    const dest = this.graph.trackInputs[track];
    if (track === 'kick') triggerKick(ctx, dest, when, accent);
    else if (track === 'snare') triggerSnare(ctx, dest, when, accent);
    else if (track === 'hat') triggerHat(ctx, dest, when, accent);
    else if (track === 'clap') triggerClap(ctx, dest, when, accent);
    else if (track === 'rim') triggerRim(ctx, dest, when, accent);
    else triggerTom(ctx, dest, when, accent);
  }

  async previewNote(
    track: 'bass' | 'synth',
    degree: number,
    opts?: { accent?: boolean; chord?: boolean },
  ): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.graph) return;
    await this.ensureRunning();
    if (!this.playing) this.openMasterGate();
    const state = this.stateGetter();
    const when = ctx.currentTime + 0.01;
    const stepDur = stepDurationSec(state.bpm);
    if (track === 'bass') {
      const midi = scaleDegreeToMidi(state.root, state.scale, degree, BASS_BASE_OCTAVE);
      triggerBass(ctx, this.graph.trackInputs.bass, when, midiToFreq(midi), Boolean(opts?.accent), stepDur);
    } else {
      const isChord = Boolean(opts?.chord);
      const midis = isChord
        ? getChordMidis(state.root, state.scale, degree, SYNTH_BASE_OCTAVE)
        : [scaleDegreeToMidi(state.root, state.scale, degree, SYNTH_BASE_OCTAVE)];
      triggerSynth(ctx, this.graph.trackInputs.synth, when, midis.map(midiToFreq), isChord, stepDur);
    }
  }

  private async acquireWakeLock(): Promise<void> {
    if (this.wakeLock || typeof navigator === 'undefined') return;
    if (!('wakeLock' in navigator) || !navigator.wakeLock) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.playing) {
        void sentinel.release().catch(() => {});
        return;
      }
      this.wakeLock = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.wakeLock === sentinel) this.wakeLock = null;
      });
    } catch {
      // Wake Lock unsupported or denied in current context
    }
  }

  private async releaseWakeLock(): Promise<void> {
    const lock = this.wakeLock;
    this.wakeLock = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // Ignore
      }
    }
  }

  shutdown(): void {
    this.stop();
    if (this.ctx) {
      const ctx = this.ctx;
      if (ctx.state === 'running') {
        void ctx.suspend().catch(() => {});
      }
    }
  }

  destroy(): void {
    this.stop();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundOnVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.boundOnPageHide);
    }
    if (this.graph) {
      this.graph.dispose();
      this.graph = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
