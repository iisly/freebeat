import { clonePattern, cloneState, createEmptyPattern, getPresetById } from '../music/presets';
import { decodeHashToState } from '../music/share';
import { clamp, MAX_BPM, MAX_SWING, MIN_BPM, MIN_SWING } from '../music/timing';
import {
  ALL_TRACKS,
  BAR_LENGTHS,
  DRUM_TRACKS,
  PATTERNS,
  SCALES,
  STEPS,
  type BarLength,
  type DrumStep,
  type FxState,
  type MelodicStep,
  type PatternData,
  type ProjectState,
  type ScaleId,
  type TrackId,
} from './types';

const STORAGE_KEY = 'freebeat:state';

export type StateListener = (state: ProjectState) => void;

function isPatternEmpty(p: PatternData): boolean {
  for (const d of DRUM_TRACKS) {
    if (p.drums[d].some((v) => v !== 0)) return false;
  }
  if (p.bass.some((s) => s !== null)) return false;
  if (p.synth.some((s) => s !== null)) return false;
  return true;
}

function isValidBarLength(val: unknown): val is BarLength {
  return typeof val === 'number' && (BAR_LENGTHS as readonly number[]).includes(val);
}

function isValidStoredState(raw: unknown): raw is ProjectState {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Partial<ProjectState>;
  if (typeof s.bpm !== 'number' || typeof s.swing !== 'number') return false;
  if (typeof s.root !== 'number' || !SCALES.includes(s.scale as ScaleId)) return false;
  if (!isValidBarLength(s.barCount)) return false;
  if (!Array.isArray(s.patterns) || s.patterns.length !== PATTERNS) return false;
  if (!s.mixer || typeof s.mixer !== 'object') return false;
  if (!s.fx || typeof s.fx !== 'object') return false;
  for (const id of ALL_TRACKS) {
    const ch = (s.mixer as Record<string, unknown>)[id] as { volume?: unknown; muted?: unknown } | undefined;
    if (!ch || typeof ch.volume !== 'number' || typeof ch.muted !== 'boolean') return false;
  }
  for (const p of s.patterns) {
    if (!p || typeof p !== 'object' || !p.drums || !Array.isArray(p.bass) || !Array.isArray(p.synth)) {
      return false;
    }
    for (const d of DRUM_TRACKS) {
      if (!Array.isArray(p.drums[d]) || p.drums[d].length !== STEPS) return false;
    }
    if (p.bass.length !== STEPS || p.synth.length !== STEPS) return false;
  }
  return true;
}

function loadInitialState(): ProjectState {
  // 1. URL hash takes priority when sharing a link
  if (typeof window !== 'undefined' && window.location.hash) {
    const fromHash = decodeHashToState(window.location.hash);
    if (fromHash) return fromHash;
  }

  // 2. localStorage auto-save
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (isValidStoredState(parsed)) {
          return cloneState(parsed);
        }
      }
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  // 3. Default starter groove
  return getPresetById('lofi').build();
}

export class Store {
  private state: ProjectState;
  private listeners = new Set<StateListener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private undoStack: ProjectState[] = [];
  private redoStack: ProjectState[] = [];
  private readonly maxHistory = 40;

  constructor() {
    this.state = loadInitialState();
  }

  getState(): ProjectState {
    return this.state;
  }

  /** Captures a snapshot for Undo (call once before a drag gesture or discrete edit) */
  checkpoint(): void {
    this.undoStack.push(cloneState(this.state));
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): boolean {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(cloneState(this.state));
    this.state = this.undoStack.pop()!;
    this.emit();
    return true;
  }

  redo(): boolean {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(cloneState(this.state));
    this.state = this.redoStack.pop()!;
    this.emit();
    return true;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(markCustom = false): void {
    if (markCustom && this.state.presetId !== 'custom') {
      this.state.presetId = 'custom';
    }
    this.scheduleSave();
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private scheduleSave(): void {
    if (typeof window === 'undefined') return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // Ignore storage errors
      }
    }, 180);
  }

  setBpm(bpm: number): void {
    const next = Math.round(clamp(bpm, MIN_BPM, MAX_BPM));
    if (this.state.bpm === next) return;
    this.state.bpm = next;
    this.emit();
  }

  setSwing(swing: number): void {
    const next = Math.round(clamp(swing, MIN_SWING, MAX_SWING));
    if (this.state.swing === next) return;
    this.state.swing = next;
    this.emit();
  }

  setRoot(root: number): void {
    const next = ((Math.trunc(root) % 12) + 12) % 12;
    if (this.state.root === next) return;
    this.checkpoint();
    this.state.root = next;
    this.emit();
  }

  setScale(scale: ScaleId): void {
    if (this.state.scale === scale) return;
    this.checkpoint();
    this.state.scale = scale;
    this.emit();
  }

  setActivePattern(idx: number, persist = true): void {
    const next = Math.trunc(clamp(idx, 0, this.state.barCount - 1));
    if (this.state.activePattern === next) return;
    this.state.activePattern = next;
    if (persist) {
      this.emit();
    } else {
      for (const listener of this.listeners) {
        listener(this.state);
      }
    }
  }

  setBarCount(nextCount: BarLength): void {
    if (!isValidBarLength(nextCount) || this.state.barCount === nextCount) return;
    this.checkpoint();
    const prevCount = this.state.barCount;
    if (nextCount > prevCount) {
      const existingHasContent = this.state.patterns
        .slice(0, prevCount)
        .some((p) => !isPatternEmpty(p));
      const newBarsAllEmpty = this.state.patterns
        .slice(prevCount, nextCount)
        .every((p) => isPatternEmpty(p));
      if (existingHasContent && newBarsAllEmpty) {
        for (let i = prevCount; i < nextCount; i++) {
          this.state.patterns[i] = clonePattern(this.state.patterns[i % prevCount]);
        }
      }
    }
    this.state.barCount = nextCount;
    this.state.activePattern = Math.min(this.state.activePattern, nextCount - 1);
    this.emit();
  }

  toggleChain(): void {
    this.state.chain = !this.state.chain;
    this.emit();
  }

  copyPattern(fromIdx: number, toIdx: number): void {
    if (fromIdx < 0 || fromIdx >= PATTERNS || toIdx < 0 || toIdx >= PATTERNS) return;
    this.checkpoint();
    this.state.patterns[toIdx] = clonePattern(this.state.patterns[fromIdx]);
    this.state.activePattern = toIdx;
    this.emit(true);
  }

  clearPatternScope(idx: number, scope: 'drums' | 'bass' | 'synth' | 'all'): void {
    if (idx < 0 || idx >= PATTERNS) return;
    this.checkpoint();
    const p = this.state.patterns[idx];
    if (scope === 'all') {
      this.state.patterns[idx] = createEmptyPattern();
    } else if (scope === 'drums') {
      for (const d of DRUM_TRACKS) {
        p.drums[d] = new Array<DrumStep>(STEPS).fill(0);
      }
    } else if (scope === 'bass') {
      p.bass = new Array<MelodicStep | null>(STEPS).fill(null);
    } else {
      p.synth = new Array<MelodicStep | null>(STEPS).fill(null);
    }
    this.emit(true);
  }

  clearPattern(idx: number): void {
    this.clearPatternScope(idx, 'all');
  }

  setDrumStep(
    patternIdx: number,
    track: (typeof DRUM_TRACKS)[number],
    step: number,
    value: DrumStep,
  ): void {
    const p = this.state.patterns[patternIdx];
    if (!p || step < 0 || step >= STEPS) return;
    if (p.drums[track][step] === value) return;
    p.drums[track][step] = value;
    this.emit(true);
  }

  setBassStep(patternIdx: number, step: number, value: MelodicStep | null): void {
    const p = this.state.patterns[patternIdx];
    if (!p || step < 0 || step >= STEPS) return;
    if (value) {
      const prev = step > 0 ? p.bass[step - 1] : null;
      const canTie =
        Boolean(value.tie) &&
        prev !== null &&
        prev.degree === value.degree &&
        prev.accent === value.accent;
      const next: MelodicStep = { degree: value.degree, accent: value.accent, chord: false };
      if (canTie) next.tie = true;
      p.bass[step] = next;
      if (step + 1 < STEPS && p.bass[step + 1]?.tie) {
        const after = p.bass[step + 1]!;
        if (after.degree !== next.degree || after.accent !== next.accent) {
          delete after.tie;
        }
      }
    } else {
      p.bass[step] = null;
      if (step + 1 < STEPS && p.bass[step + 1]?.tie) {
        delete p.bass[step + 1]!.tie;
      }
    }
    this.emit(true);
  }

  setSynthStep(patternIdx: number, step: number, value: MelodicStep | null): void {
    const p = this.state.patterns[patternIdx];
    if (!p || step < 0 || step >= STEPS) return;
    if (value) {
      const prev = step > 0 ? p.synth[step - 1] : null;
      const canTie =
        Boolean(value.tie) &&
        prev !== null &&
        prev.degree === value.degree &&
        prev.chord === value.chord;
      const next: MelodicStep = { degree: value.degree, accent: false, chord: value.chord };
      if (canTie) next.tie = true;
      p.synth[step] = next;
      if (step + 1 < STEPS && p.synth[step + 1]?.tie) {
        const after = p.synth[step + 1]!;
        if (after.degree !== next.degree || after.chord !== next.chord) {
          delete after.tie;
        }
      }
    } else {
      p.synth[step] = null;
      if (step + 1 < STEPS && p.synth[step + 1]?.tie) {
        delete p.synth[step + 1]!.tie;
      }
    }
    this.emit(true);
  }

  setTrackVolume(track: TrackId, volume: number): void {
    const next = clamp(volume, 0, 1);
    if (this.state.mixer[track].volume === next) return;
    this.state.mixer[track].volume = next;
    this.emit();
  }

  toggleTrackMute(track: TrackId): void {
    this.state.mixer[track].muted = !this.state.mixer[track].muted;
    this.emit();
  }

  setFx(key: keyof FxState, value: number): void {
    const next = clamp(value, 0, 1);
    if (this.state.fx[key] === next) return;
    this.state.fx[key] = next;
    this.emit();
  }

  loadPreset(presetId: string): void {
    this.checkpoint();
    const next = getPresetById(presetId).build();
    this.state = next;
    this.emit();
  }

  applyHashState(hash: string): boolean {
    const decoded = decodeHashToState(hash);
    if (!decoded) return false;
    this.checkpoint();
    this.state = decoded;
    this.emit();
    return true;
  }
}
