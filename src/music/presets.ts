import {
  ALL_TRACKS,
  DRUM_TRACKS,
  NOTE_ROWS,
  PATTERNS,
  STEPS,
  type BarLength,
  type DrumStep,
  type DrumTrackId,
  type MelodicStep,
  type MixerChannel,
  type PatternData,
  type ProjectState,
  type ScaleId,
  type TrackId,
} from '../state/types';

export function createEmptyPattern(): PatternData {
  return {
    drums: {
      kick: new Array<DrumStep>(STEPS).fill(0),
      snare: new Array<DrumStep>(STEPS).fill(0),
      hat: new Array<DrumStep>(STEPS).fill(0),
      clap: new Array<DrumStep>(STEPS).fill(0),
      rim: new Array<DrumStep>(STEPS).fill(0),
      tom: new Array<DrumStep>(STEPS).fill(0),
    },
    bass: new Array<MelodicStep | null>(STEPS).fill(null),
    synth: new Array<MelodicStep | null>(STEPS).fill(null),
  };
}

export function clonePattern(pattern: PatternData): PatternData {
  const drums = {} as Record<DrumTrackId, DrumStep[]>;
  for (const id of DRUM_TRACKS) {
    drums[id] = [...pattern.drums[id]];
  }
  return {
    drums,
    bass: pattern.bass.map((s) => (s ? { ...s } : null)),
    synth: pattern.synth.map((s) => (s ? { ...s } : null)),
  };
}

export function defaultMixer(): Record<TrackId, MixerChannel> {
  return {
    kick: { volume: 0.9, muted: false },
    snare: { volume: 0.78, muted: false },
    hat: { volume: 0.56, muted: false },
    clap: { volume: 0.68, muted: false },
    rim: { volume: 0.64, muted: false },
    tom: { volume: 0.74, muted: false },
    bass: { volume: 0.76, muted: false },
    synth: { volume: 0.62, muted: false },
  };
}

export function cloneState(state: ProjectState): ProjectState {
  const mixer = {} as Record<TrackId, MixerChannel>;
  for (const id of ALL_TRACKS) {
    mixer[id] = { ...state.mixer[id] };
  }
  return {
    ...state,
    patterns: state.patterns.map(clonePattern),
    mixer,
    fx: { ...state.fx },
  };
}

function parseDrums(pattern: string): DrumStep[] {
  const cleaned = pattern.replace(/\s+/g, '');
  const out = new Array<DrumStep>(STEPS).fill(0);
  for (let i = 0; i < STEPS && i < cleaned.length; i++) {
    const ch = cleaned[i];
    out[i] = ch === '2' ? 2 : ch === '1' ? 1 : 0;
  }
  return out;
}

function makeMelodic(entries: Array<[number, number, boolean?, boolean?]>): (MelodicStep | null)[] {
  const out = new Array<MelodicStep | null>(STEPS).fill(null);
  for (const [step, degree, accent = false, chord = false] of entries) {
    if (step >= 0 && step < STEPS && degree >= 0 && degree < NOTE_ROWS) {
      out[step] = { degree, accent, chord };
    }
  }
  return out;
}

function makeTiedRuns(
  runs: Array<[number, number, number, boolean?, boolean?]>,
): (MelodicStep | null)[] {
  const out = new Array<MelodicStep | null>(STEPS).fill(null);
  for (const [start, len, degree, accent = false, chord = false] of runs) {
    if (degree < 0 || degree >= NOTE_ROWS) continue;
    for (let i = 0; i < len; i++) {
      const step = start + i;
      if (step < 0 || step >= STEPS) break;
      const note: MelodicStep = { degree, accent, chord };
      if (i > 0) note.tie = true;
      out[step] = note;
    }
  }
  return out;
}

function pat(spec: {
  k?: string;
  s?: string;
  h?: string;
  c?: string;
  r?: string;
  t?: string;
  b?: Array<[number, number, boolean?]>;
  y?: Array<[number, number, boolean?, boolean?]>;
}): PatternData {
  return {
    drums: {
      kick: parseDrums(spec.k ?? ''),
      snare: parseDrums(spec.s ?? ''),
      hat: parseDrums(spec.h ?? ''),
      clap: parseDrums(spec.c ?? ''),
      rim: parseDrums(spec.r ?? ''),
      tom: parseDrums(spec.t ?? ''),
    },
    bass: makeMelodic((spec.b ?? []).map(([step, deg, acc]) => [step, deg, Boolean(acc), false])),
    synth: makeMelodic((spec.y ?? []).map(([step, deg, acc, ch]) => [step, deg, Boolean(acc), Boolean(ch)])),
  };
}

export interface PresetDefinition {
  id: string;
  label: string;
  build: () => ProjectState;
}

function buildState(opts: {
  presetId: string;
  bpm: number;
  swing: number;
  root: number;
  scale: ScaleId;
  barCount?: BarLength;
  filter?: number;
  delay?: number;
  reverb?: number;
  patterns: PatternData[];
  mixer?: Partial<Record<TrackId, number>>;
}): ProjectState {
  const mixer = defaultMixer();
  if (opts.mixer) {
    for (const id of ALL_TRACKS) {
      const v = opts.mixer[id];
      if (v !== undefined) mixer[id].volume = v;
    }
  }
  const barCount: BarLength = opts.barCount ?? (opts.patterns.length >= 16 ? 16 : 4);
  const patterns = opts.patterns.slice(0, PATTERNS);
  while (patterns.length < PATTERNS) patterns.push(createEmptyPattern());
  return {
    bpm: opts.bpm,
    swing: opts.swing,
    root: opts.root,
    scale: opts.scale,
    activePattern: 0,
    barCount,
    chain: true,
    patterns,
    mixer,
    fx: {
      filter: opts.filter ?? 0.88,
      delay: opts.delay ?? 0.22,
      reverb: opts.reverb ?? 0.28,
    },
    presetId: opts.presetId,
  };
}

export const PRESETS: readonly PresetDefinition[] = [
  // ---------------------------------------------------------------------------
  // 1. LO-FI — 84 BPM, Swing 28%, D# Minor (16 bars: i -> VI -> iv -> v arc)
  // ---------------------------------------------------------------------------
  {
    id: 'lofi',
    label: 'Lo-fi',
    build: () =>
      buildState({
        presetId: 'lofi',
        bpm: 84,
        swing: 28,
        root: 3, // D# minor
        scale: 'minor',
        barCount: 16,
        filter: 0.66,
        delay: 0.3,
        reverb: 0.44,
        mixer: { kick: 0.86, snare: 0.66, hat: 0.44, clap: 0.42, bass: 0.74, synth: 0.6 },
        patterns: [
          // Bars 1–4: Theme A — dusty laid-back Rhodes groove
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... 1... .... 1...',
            h: '1.1. 1.2. 1.1. 1.1.',
            c: '.... .... .... ..1.',
            r: '..1. .... ...2 ..1.',
            b: [[0, 0, true], [6, 0], [10, 4], [14, 3]],
            y: [[0, 2, false, true], [8, 4, false, true], [14, 5]],
          }),
          pat({
            k: '2... ..1. .11. ....',
            s: '.... 1... .... 1..1',
            h: '1.1. 1.1. 1.2. 1.1.',
            c: '.... 1... .... ....',
            b: [[0, 5, true], [6, 5], [10, 3], [13, 2]],
            y: [[0, 5, false, true], [6, 6], [10, 3, false, true]],
          }),
          pat({
            k: '2... ..1. ..1. .1..',
            s: '.... 1... .... 1...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... .... .... 1...',
            b: [[0, 3, true], [6, 3], [10, 2], [14, 1]],
            y: [[0, 3, false, true], [8, 2, false, true], [13, 4]],
          }),
          pat({
            k: '2... ..1. ..1. ..1.',
            s: '.... 1... ..1. 1.12',
            h: '1.11 1.2. 1.1. 1.1.',
            c: '.... .... .... 1...',
            b: [[0, 4, true], [6, 4], [10, 6], [12, 4], [14, 2]],
            y: [[0, 4, false, true], [8, 6, false, true], [12, 7]],
          }),
          // Bars 5–8: Variation A' — upper melodic answers + Bar 8 snare/hat fill
          pat({
            k: '2... ..1. ..1. .1..',
            s: '.... 1..1 .... 1...',
            h: '1.1. 1.2. 1.11 1.1.',
            c: '.... 1... .... ..1.',
            b: [[0, 0, true], [3, 2], [6, 0], [10, 4, true], [14, 5]],
            y: [[0, 2, false, true], [5, 7], [7, 9], [10, 4, false, true], [14, 7]],
          }),
          pat({
            k: '2... ..1. .11. ....',
            s: '.... 1... .... 1..1',
            h: '1.11 1.1. 1.2. 1.1.',
            c: '.... .... .... 1...',
            b: [[0, 5, true], [6, 5], [10, 4], [12, 3], [15, 2]],
            y: [[0, 5, false, true], [6, 9], [8, 8], [10, 5, false, true], [14, 6]],
          }),
          pat({
            k: '2..1 ..1. ..1. ....',
            s: '.... 1... ..1. 1...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... ..1.',
            b: [[0, 3, true], [6, 5], [10, 2], [14, 3]],
            y: [[0, 3, false, true], [5, 7], [8, 2, false, true], [12, 6], [14, 5]],
          }),
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... 1... .11. 2112',
            h: '1.11 1.2. 111. ....',
            c: '.... .... .... 2...',
            t: '.... .... ..2. 11..',
            b: [[0, 4, true], [6, 4], [10, 6], [12, 7, true], [15, 4]],
            y: [[0, 4, false, true], [6, 8], [8, 6, false, true], [12, 9], [14, 7]],
          }),
          // Bars 9–12: Dreamy B-section (Bar 9 kick drop -> VI -> VII -> i -> v)
          pat({
            k: '.... .... ..1. ....',
            s: '.... .... .... 1...',
            h: '1... 1.2. 1... 1.2.',
            c: '.... 1... .... ....',
            b: [[0, 5, true], [10, 5]],
            y: [[0, 5, false, true], [4, 7], [7, 9], [10, 10], [14, 9]],
          }),
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... 1... .... 1...',
            h: '1.1. 1.2. 1.1. 1.1.',
            c: '.... 1... .... ..1.',
            b: [[0, 6, true], [6, 6], [10, 4], [14, 6]],
            y: [[0, 6, false, true], [6, 11], [8, 9], [11, 8], [14, 6]],
          }),
          pat({
            k: '2... ..1. .11. ....',
            s: '.... 1..1 .... 1...',
            h: '1.1. 1.2. 1.11 1.2.',
            c: '.... .... .... 1...',
            b: [[0, 7, true], [6, 7], [10, 5], [14, 4]],
            y: [[0, 7, false, true], [5, 9], [8, 10], [10, 7, false, true], [14, 9]],
          }),
          pat({
            k: '2... ..1. ..1. .1..',
            s: '.... 1... ..1. 1..1',
            h: '1.11 1.1. 1.2. 1.1.',
            c: '.... 1... .... 1...',
            b: [[0, 4, true], [6, 4], [10, 2], [14, 1]],
            y: [[0, 4, false, true], [6, 8], [8, 6, false, true], [12, 7], [14, 5]],
          }),
          // Bars 13–16: Climax, Bar 15 halftime feel, Bar 16 turnaround fill
          pat({
            k: '2..1 ..1. ..1. .1..',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.11 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [3, 0], [6, 2], [10, 4, true], [14, 3]],
            y: [[0, 2, false, true], [5, 7], [8, 4, false, true], [11, 9], [14, 7]],
          }),
          pat({
            k: '2... ..1. .11. .1..',
            s: '.... 2..1 .... 2..1',
            h: '1.11 1.2. 1.1. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [6, 5], [10, 3, true], [13, 2]],
            y: [[0, 5, false, true], [6, 9], [10, 3, false, true], [13, 7], [15, 6]],
          }),
          pat({
            k: '2... .... ..1. ....',
            s: '.... .... 2... ....',
            h: '1.2. ..1. 1.2. ..1.',
            c: '.... .... 2... ..1.',
            b: [[0, 3, true], [8, 2, true], [14, 1]],
            y: [[0, 3, false, true], [8, 2, false, true], [12, 5], [14, 4]],
          }),
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... 1..1 1.1. 2122',
            h: '1.11 1.2. 111. ....',
            c: '.... 1... .... 2...',
            b: [[0, 4, true], [6, 4], [10, 6], [12, 7, true], [14, 2]],
            y: [[0, 4, false, true], [6, 7], [8, 6, false, true], [12, 9], [14, 7]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 2. BOOM BAP — 92 BPM, Swing 34%, G Minor (16-bar rap-ready verse beat)
  // ---------------------------------------------------------------------------
  {
    id: 'boombap',
    label: 'Boom Bap',
    build: () =>
      buildState({
        presetId: 'boombap',
        bpm: 92,
        swing: 34,
        root: 7, // G minor
        scale: 'minor',
        barCount: 16,
        filter: 0.8,
        delay: 0.18,
        reverb: 0.24,
        mixer: { kick: 0.94, snare: 0.86, hat: 0.54, clap: 0.64, bass: 0.84, synth: 0.54 },
        patterns: [
          // Bars 1–4: Classic head-nod pocket
          pat({
            k: '2..1 ...1 ..1. ....',
            s: '.... 2... .... 2...',
            h: '1.1. 1.1. 1.2. 1.1.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [3, 0], [7, 2], [10, 3, true], [14, 4]],
            y: [[0, 0, false, true], [10, 3, false, true]],
          }),
          pat({
            k: '2..1 ...1 ..1. .1..',
            s: '.... 2... .... 2..1',
            h: '1.1. 1.1. 1.1. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [7, 4], [10, 2, true], [13, 0]],
            y: [[0, 5, false, true], [10, 2, false, true], [14, 4]],
          }),
          pat({
            k: '2..1 ..1. ..1. ....',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.1.',
            c: '.... 1... .... 1..1',
            b: [[0, 3, true], [6, 3], [10, 4, true], [14, 6]],
            y: [[0, 3, false, true], [8, 4, false, true]],
          }),
          pat({
            k: '2..1 ...1 1.1. ..1.',
            s: '.... 2... .1.. 2.12',
            h: '1111 1.1. 1.2. 111.',
            c: '.... 1... .... 2...',
            b: [[0, 4, true], [7, 4], [10, 6], [12, 7], [14, 4]],
            y: [[0, 4, false, true], [6, 6], [12, 7, false, true]],
          }),
          // Bars 5–8: Busier swung hats + jazzy stabs + Bar 8 beat cut & snare roll
          pat({
            k: '2..1 ..1. ..1. ....',
            s: '.... 2..1 .... 2...',
            h: '1.11 1.2. 1.11 1.1.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [3, 0], [6, 3], [10, 4, true], [14, 2]],
            y: [[0, 0, false, true], [6, 7], [10, 3, false, true], [14, 5]],
          }),
          pat({
            k: '2..1 ...1 .11. .1..',
            s: '.... 2... .... 2..1',
            h: '1.11 1.1. 1.2. 1.11',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [7, 4], [9, 3], [10, 2, true], [13, 0]],
            y: [[0, 5, false, true], [7, 7], [10, 2, false, true], [14, 6]],
          }),
          pat({
            k: '2..1 ..1. ..1. .1..',
            s: '.... 2..1 .... 2...',
            h: '1.1. 1.2. 1.11 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 3, true], [6, 3], [10, 5, true], [13, 4], [14, 6]],
            y: [[0, 3, false, true], [6, 6], [10, 4, false, true], [14, 7]],
          }),
          pat({
            k: '2..1 ...1 .... ....',
            s: '.... 2... .111 2122',
            h: '111. 1.2. .... ....',
            c: '.... 1... .... 2...',
            t: '.... .... ..22 11..',
            b: [[0, 4, true], [7, 4], [10, 6], [12, 4]],
            y: [[0, 4, false, true], [8, 7, false, true]],
          }),
          // Bars 9–12: Darker B-section (iv -> v -> VI -> V) for verse switch-up
          pat({
            k: '2... ..1. 2..1 ....',
            s: '.... 2... .... 2...',
            h: '1.2. 1.1. 1.2. 1.1.',
            c: '.... 1... .... 1...',
            b: [[0, 3, true], [6, 3], [8, 3, true], [11, 2], [14, 0]],
            y: [[0, 3, false, true], [6, 5], [10, 3, false, true], [14, 7]],
          }),
          pat({
            k: '2... ...1 2.1. .1..',
            s: '.... 2... .... 2..1',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 4, true], [7, 4], [8, 4, true], [10, 5], [13, 4]],
            y: [[0, 4, false, true], [6, 6], [10, 4, false, true], [14, 8]],
          }),
          pat({
            k: '2..1 ...1 ..1. ....',
            s: '.... 2..1 .... 2...',
            h: '1.11 1.1. 1.2. 1.1.',
            c: '.... 1... .... 1..1',
            b: [[0, 5, true], [3, 5], [7, 3], [10, 2, true], [14, 3]],
            y: [[0, 5, false, true], [8, 5, false, true], [12, 7], [14, 6]],
          }),
          pat({
            k: '2..1 ..1. ..1. ..1.',
            s: '.... 2... ..1. 2.1.',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 2...',
            b: [[0, 4, true], [6, 4], [10, 6, true], [14, 7]],
            y: [[0, 4, false, true], [6, 7], [10, 6, false, true], [13, 9]],
          }),
          // Bars 13–16: Peak verse, Bar 15 punchline drop, Bar 16 heavy boom-bap fill
          pat({
            k: '2..1 ..1. 2.1. ....',
            s: '.... 2... .... 2...',
            h: '1.11 1.2. 1.11 1.1.',
            c: '.... 2... .... 2...',
            b: [[0, 0, true], [3, 0], [6, 2], [8, 0, true], [10, 3], [14, 4]],
            y: [[0, 0, false, true], [6, 4], [10, 3, false, true], [14, 7]],
          }),
          pat({
            k: '2..1 ...1 .11. .1..',
            s: '.... 2..1 .... 2..1',
            h: '1.11 1.1. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 5, true], [3, 5], [7, 4], [10, 2, true], [13, 0]],
            y: [[0, 5, false, true], [6, 9], [10, 2, false, true], [14, 5]],
          }),
          pat({
            k: '2... .... 2..1 ....',
            s: '.... .... .... 2...',
            h: '1.2. .... 1.2. 1...',
            c: '.... .... .... 2...',
            b: [[0, 3, true], [8, 4, true], [11, 6]],
            y: [[0, 3, false, true], [8, 4, false, true]],
          }),
          pat({
            k: '2..1 ..1. 1.1. ....',
            s: '.... 2... .111 2122',
            h: '1111 1.2. 111. ....',
            c: '.... 2... .... 2..2',
            b: [[0, 4, true], [6, 4], [8, 6], [10, 7, true], [12, 4]],
            y: [[0, 4, false, true], [6, 7], [10, 9, false, true], [12, 7]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 3. TRAP — 140 BPM, Swing 6%, F Minor (16 bars: 808 bounce + hat rolls)
  // ---------------------------------------------------------------------------
  {
    id: 'trap',
    label: 'Trap',
    build: () =>
      buildState({
        presetId: 'trap',
        bpm: 140,
        swing: 6,
        root: 5, // F minor
        scale: 'minor',
        barCount: 16,
        filter: 0.9,
        delay: 0.26,
        reverb: 0.36,
        mixer: { kick: 0.96, snare: 0.74, hat: 0.62, clap: 0.82, bass: 0.88, synth: 0.56 },
        patterns: [
          // Bars 1–4: Dark half-time trap bounce
          pat({
            k: '2... ..1. .... 1...',
            s: '.... .... 2... ....',
            h: '1111 1121 1111 1112',
            c: '.... .... 2... ....',
            r: '...1 ..2. ...1 ..2.',
            b: [[0, 0, true], [6, 0], [11, 2], [13, 0]],
            y: [[0, 4, false, true], [6, 5], [10, 7], [14, 4]],
          }),
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... .... 2... ...1',
            h: '1111 1111 1121 1111',
            c: '.... .... 2... ....',
            b: [[0, 5, true], [6, 5], [10, 3, true], [14, 2]],
            y: [[0, 5, false, true], [6, 4], [10, 3, false, true]],
          }),
          pat({
            k: '2..1 ..1. .... 1...',
            s: '.... .... 2... ....',
            h: '1121 1111 1111 1211',
            c: '.... .... 2... ..1.',
            b: [[0, 0, true], [3, 0], [6, 4], [13, 3]],
            y: [[0, 4, false, true], [4, 7], [8, 5, false, true], [14, 6]],
          }),
          pat({
            k: '2... ..1. 1..1 ....',
            s: '.... .... 2... .112',
            h: '1111 1111 1111 1111',
            c: '.... .... 2... ..12',
            b: [[0, 4, true], [6, 4], [8, 3], [11, 2], [14, 0]],
            y: [[0, 7, false, true], [6, 5], [10, 4], [14, 2]],
          }),
          // Bars 5–8: Rapid hat rolls + high counter-melody + Bar 8 snare roll
          pat({
            k: '2... ..1. ..1. 1...',
            s: '.... .... 2... ....',
            h: '1111 2111 1111 1122',
            c: '.... .... 2... ...1',
            b: [[0, 0, true], [6, 0], [10, 0], [13, 4, true]],
            y: [[0, 7], [2, 9], [4, 11], [6, 9], [8, 7, false, true], [12, 10], [14, 9]],
          }),
          pat({
            k: '2..1 ..1. .... 1...',
            s: '.... .... 2... ...1',
            h: '1111 1121 1111 2111',
            c: '.... .... 2... ....',
            b: [[0, 5, true], [3, 5], [6, 4], [13, 3, true]],
            y: [[0, 8], [2, 10], [4, 9], [6, 7], [8, 5, false, true], [12, 8], [14, 7]],
          }),
          pat({
            k: '2... ..1. .11. ....',
            s: '.... .... 2... ..1.',
            h: '1211 1111 1111 1121',
            c: '.... .... 2... ....',
            b: [[0, 0, true], [6, 2], [9, 3], [10, 4, true]],
            y: [[0, 7], [3, 9], [6, 11], [8, 10], [10, 9], [14, 7]],
          }),
          pat({
            k: '2... ..1. .... ....',
            s: '.... .... 2.11 1222',
            h: '1111 1111 1111 ....',
            c: '.... .... 2... 2.2.',
            b: [[0, 4, true], [6, 4], [10, 2]],
            y: [[0, 7, false, true], [4, 9], [8, 11, false, true], [12, 9], [14, 7]],
          }),
          // Bars 9–12: B-section harmonic shift (VI -> V -> i -> iv) + haunting arp
          pat({
            k: '2... .... ..1. ....',
            s: '.... .... 2... ....',
            h: '1.11 1.2. 1.11 1.1.',
            c: '.... .... 2... ....',
            b: [[0, 5, true], [10, 5, true], [14, 4]],
            y: [[0, 5, false, true], [2, 7], [4, 9], [6, 7], [8, 5], [10, 9], [12, 10], [14, 9]],
          }),
          pat({
            k: '2... ..1. .... 1...',
            s: '.... .... 2... ...1',
            h: '1111 1.2. 1111 1.1.',
            c: '.... .... 2... ..1.',
            b: [[0, 4, true], [6, 4], [13, 2, true]],
            y: [[0, 4, false, true], [2, 6], [4, 8], [6, 6], [8, 4], [10, 8], [12, 9], [14, 8]],
          }),
          pat({
            k: '2..1 ..1. ..1. ....',
            s: '.... .... 2... ....',
            h: '1111 1121 1111 1112',
            c: '.... .... 2... ....',
            b: [[0, 0, true], [3, 7, true], [6, 0], [10, 2]],
            y: [[0, 7, false, true], [2, 9], [4, 11], [6, 9], [8, 7], [10, 9], [12, 7], [14, 5]],
          }),
          pat({
            k: '2... ..1. 1..1 ....',
            s: '.... .... 2... .11.',
            h: '1121 1111 1121 1111',
            c: '.... .... 2... ..12',
            b: [[0, 3, true], [6, 3], [8, 5], [11, 4, true]],
            y: [[0, 3, false, true], [2, 5], [4, 7], [6, 5], [8, 8], [10, 7], [12, 5], [14, 4]],
          }),
          // Bars 13–16: Heavy hook climax, Bar 15 stripped 808+clap tension, Bar 16 buildup
          pat({
            k: '2..1 ..1. .... 1.1.',
            s: '.... .... 2... ....',
            h: '1111 1121 1111 2112',
            c: '.... .... 2... ....',
            b: [[0, 0, true], [3, 0], [6, 0], [13, 7, true], [15, 4]],
            y: [[0, 4, false, true], [3, 7], [6, 9], [8, 11, false, true], [14, 9]],
          }),
          pat({
            k: '2... ..1. .11. .1..',
            s: '.... .... 2... ...1',
            h: '1111 2111 1111 1111',
            c: '.... .... 2... ..1.',
            b: [[0, 5, true], [6, 5], [9, 4], [10, 3, true], [13, 2]],
            y: [[0, 5, false, true], [4, 8], [8, 10, false, true], [12, 9], [14, 7]],
          }),
          pat({
            k: '2... .... .... ....',
            s: '.... .... 2... ....',
            h: '.... .... .... 1111',
            c: '.... .... 2... ....',
            b: [[0, 0, true], [8, 4, true]],
            y: [[0, 7, false, true], [8, 11, false, true]],
          }),
          pat({
            k: '2... ..1. 1.1. ....',
            s: '.... .111 2111 2222',
            h: '1111 1111 1122 ....',
            c: '.... .... 2... 2.22',
            b: [[0, 4, true], [6, 4], [8, 3], [10, 2, true]],
            y: [[0, 7, false, true], [6, 5], [10, 4], [14, 2]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 4. HOUSE — 124 BPM, Swing 14%, A Minor (16 bars: club breakdown at 9–10!)
  // ---------------------------------------------------------------------------
  {
    id: 'house',
    label: 'House',
    build: () =>
      buildState({
        presetId: 'house',
        bpm: 124,
        swing: 14,
        root: 9, // A minor
        scale: 'minor',
        barCount: 16,
        filter: 0.84,
        delay: 0.32,
        reverb: 0.34,
        mixer: { kick: 0.94, snare: 0.58, hat: 0.62, clap: 0.78, bass: 0.8, synth: 0.62 },
        patterns: [
          // Bars 1–4: Classic 4-on-the-floor groove
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ...1',
            h: '..2. ..2. ..2. ..2.',
            c: '.... 2... .... 2...',
            r: '...1 ..1. ...1 ..2.',
            b: [[2, 0, true], [6, 0], [10, 2], [14, 3, true]],
            y: [[0, 0, false, true], [3, 0, false, true], [6, 2, false, true], [12, 4, false, true]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ..1.',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[2, 5, true], [6, 5], [10, 4], [14, 2, true]],
            y: [[0, 5, false, true], [3, 5, false, true], [10, 4, false, true]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... ...1 ....',
            h: '1.2. 1.2. 1.2. 1.21',
            c: '.... 2... .... 2..1',
            b: [[2, 3, true], [6, 3], [9, 3], [14, 4, true]],
            y: [[0, 3, false, true], [6, 5, false, true], [12, 6, false, true]],
          }),
          pat({
            k: '2... 2... 2... 2.1.',
            s: '.... .... ..1. 1.12',
            h: '1.2. 1.2. 1.2. ..2.',
            c: '.... 2... .... 2.2.',
            b: [[2, 4, true], [6, 4], [10, 6], [12, 7, true], [14, 4]],
            y: [[0, 4, false, true], [6, 4, false, true], [12, 7, false, true]],
          }),
          // Bars 5–8: Shuffled 16th hats + octave bass bounce + Bar 8 snare fill
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... .1..',
            h: '112. 112. 112. 1121',
            c: '.... 2... .... 2...',
            b: [[2, 0, true], [3, 7], [6, 0], [10, 2], [11, 9], [14, 3, true]],
            y: [[0, 0, false, true], [3, 7], [6, 2, false, true], [10, 9], [12, 4, false, true]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ..1.',
            h: '112. 112. 112. 1121',
            c: '.... 2... .... 2..1',
            b: [[2, 5, true], [6, 5], [7, 7], [10, 4], [14, 2, true]],
            y: [[0, 5, false, true], [3, 9], [6, 7], [10, 4, false, true], [14, 9]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... ...1 ....',
            h: '112. 112. 112. 112.',
            c: '.... 2... .... 2...',
            b: [[2, 3, true], [6, 3], [9, 3], [10, 5], [14, 4, true]],
            y: [[0, 3, false, true], [6, 5, false, true], [10, 8], [12, 6, false, true], [14, 10]],
          }),
          pat({
            k: '2... 2... .... ....',
            s: '.... ...1 1.1. 2122',
            h: '112. 112. ..2. ....',
            c: '.... 2... ..2. 2.22',
            t: '.... .... 2.2. 1111',
            b: [[2, 4, true], [6, 4], [10, 6], [14, 7, true]],
            y: [[0, 4, false, true], [6, 6, false, true], [12, 7, false, true]],
          }),
          // Bars 9–12: Authentic club breakdown (9–10 kickless, 11–12 kicks slam back)
          pat({
            k: '.... .... .... ....',
            s: '.... .... .... ....',
            h: '..2. ..2. ..2. ..2.',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [8, 5]],
            y: [[0, 5, false, true], [6, 7], [8, 5, false, true], [14, 9]],
          }),
          pat({
            k: '.... .... .... ....',
            s: '.... .... 1.1. 1112',
            h: '..2. ..2. 1.2. 1.2.',
            c: '.... 1... 1... 2.2.',
            b: [[0, 6, true], [8, 7, true], [12, 7]],
            y: [[0, 6, false, true], [4, 9], [8, 7, false, true], [12, 11]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ...1',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[2, 0, true], [6, 0], [10, 5], [14, 4, true]],
            y: [[0, 0, false, true], [3, 7], [6, 4], [10, 5, false, true], [14, 9]],
          }),
          pat({
            k: '2... 2... 2... 2.1.',
            s: '.... .... ..1. ...1',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2..1',
            b: [[2, 3, true], [6, 3], [10, 4], [14, 6, true]],
            y: [[0, 3, false, true], [6, 5], [10, 4, false, true], [12, 7], [14, 9]],
          }),
          // Bars 13–16: Euphoric peak-time chorus + Bar 16 buildup
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ...1',
            h: '112. 112. 112. 1121',
            c: '.... 2... .... 2...',
            b: [[2, 0, true], [3, 7], [6, 0], [10, 2, true], [14, 3, true]],
            y: [[0, 0, false, true], [3, 7], [6, 9], [10, 11], [12, 9], [14, 7]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ..1.',
            h: '112. 112. 112. 1121',
            c: '.... 2... .... 2...',
            b: [[2, 5, true], [6, 5], [10, 4, true], [14, 2, true]],
            y: [[0, 5, false, true], [3, 9], [6, 10], [10, 9], [12, 7], [14, 5]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... ..1. .1..',
            h: '112. 112. 112. 112.',
            c: '.... 2... .... 2...',
            b: [[2, 3, true], [6, 3], [10, 4, true], [14, 6, true]],
            y: [[0, 3, false, true], [3, 7], [6, 8], [10, 10], [12, 8], [14, 7]],
          }),
          pat({
            k: '2... 2... 2.2. ....',
            s: '.... ...1 1111 2222',
            h: '112. 112. .... ....',
            c: '.... 2... 2.2. 2222',
            b: [[2, 4, true], [6, 4], [10, 6], [12, 7, true]],
            y: [[0, 4, false, true], [6, 7, false, true], [12, 11, false, true]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 5. ROCK — 118 BPM, Swing 4%, E Pentatonic (16 bars: riff + solo + stop-time)
  // ---------------------------------------------------------------------------
  {
    id: 'rock',
    label: 'Rock',
    build: () =>
      buildState({
        presetId: 'rock',
        bpm: 118,
        swing: 4,
        root: 4, // E pentatonic
        scale: 'pentatonic',
        barCount: 16,
        filter: 0.92,
        delay: 0.14,
        reverb: 0.22,
        mixer: { kick: 0.92, snare: 0.88, hat: 0.64, clap: 0.42, bass: 0.82, synth: 0.6 },
        patterns: [
          // Bars 1–4: Tight driving rock riff
          pat({
            k: '2... ..1. 2.1. ....',
            s: '.... 2... .... 2...',
            h: '1.1. 1.1. 1.1. 1.2.',
            c: '.... .... .... ....',
            b: [[0, 0, true], [2, 0], [4, 0], [6, 0], [8, 3, true], [10, 3], [12, 4], [14, 3]],
            y: [[0, 0, false, true], [4, 0], [8, 3, false, true], [12, 4, false, true]],
          }),
          pat({
            k: '2.1. .... 2.1. ..1.',
            s: '.... 2... .... 2...',
            h: '1.1. 1.1. 1.1. 1.2.',
            c: '.... .... .... ....',
            b: [[0, 2, true], [2, 2], [4, 2], [6, 2], [8, 4, true], [10, 4], [12, 5], [14, 4]],
            y: [[0, 2, false, true], [8, 4, false, true], [14, 5]],
          }),
          pat({
            k: '2... ..1. 2.1. ....',
            s: '.... 2..1 .... 2...',
            h: '1.2. 1.1. 1.2. 1.1.',
            c: '.... .... .... ....',
            b: [[0, 0, true], [4, 0], [6, 2], [8, 3, true], [12, 5], [14, 4]],
            y: [[0, 5, false, true], [6, 4], [8, 3, false, true], [12, 5]],
          }),
          pat({
            k: '2... 1... 2.1. 1...',
            s: '.... 2... ..11 2122',
            h: '1.2. 1.2. 1.2. ....',
            c: '.... .... .... 2...',
            b: [[0, 3, true], [4, 4], [8, 5, true], [12, 7], [14, 5]],
            y: [[0, 3, false, true], [4, 4, false, true], [8, 5, false, true], [12, 7]],
          }),
          // Bars 5–8: Open-hat chorus push + kick doubles + Bar 8 rock fill
          pat({
            k: '2..1 ..1. 2.1. ..1.',
            s: '.... 2... .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [2, 0], [4, 0], [6, 2], [8, 3, true], [10, 3], [12, 4], [14, 5]],
            y: [[0, 0, false, true], [3, 5], [6, 4], [8, 3, false, true], [12, 4, false, true]],
          }),
          pat({
            k: '2.1. ..1. 2.1. ..1.',
            s: '.... 2... .... 2..1',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 2, true], [2, 2], [4, 2], [6, 3], [8, 4, true], [10, 4], [12, 5], [14, 7]],
            y: [[0, 2, false, true], [6, 5], [8, 4, false, true], [12, 7], [14, 5]],
          }),
          pat({
            k: '2..1 ..1. 2.1. ....',
            s: '.... 2..1 .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [2, 0], [4, 2], [6, 3], [8, 5, true], [10, 5], [12, 4], [14, 3]],
            y: [[0, 5, false, true], [4, 7], [8, 3, false, true], [12, 5, false, true]],
          }),
          pat({
            k: '2... 1... 2... ....',
            s: '.... 2... 1111 2222',
            h: '1.2. 1.2. .... ....',
            c: '.... 1... .... 2...',
            t: '.... .... 2211 11..',
            b: [[0, 3, true], [4, 4], [8, 5, true], [12, 7, true]],
            y: [[0, 3, false, true], [4, 4, false, true], [8, 5, false, true], [12, 7]],
          }),
          // Bars 9–12: Pentatonic lead solo / bridge over ascending bass
          pat({
            k: '2... ..1. 2... ..1.',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... .... .... ....',
            b: [[0, 0, true], [4, 0], [8, 0], [12, 0]],
            y: [[0, 5], [2, 7], [4, 8], [6, 7], [8, 10], [10, 8], [12, 7], [14, 5]],
          }),
          pat({
            k: '2... ..1. 2.1. ....',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... .... .... ....',
            b: [[0, 2, true], [4, 2], [8, 2], [12, 2]],
            y: [[0, 7], [2, 8], [4, 10], [6, 11], [8, 10], [10, 8], [12, 7], [14, 8]],
          }),
          pat({
            k: '2.1. ..1. 2... ..1.',
            s: '.... 2..1 .... 2...',
            h: '1.2. 1.1. 1.2. 1.1.',
            c: '.... .... .... ....',
            b: [[0, 3, true], [4, 3], [8, 3], [12, 3]],
            y: [[0, 8], [2, 10], [4, 8], [6, 7], [8, 5], [10, 7], [12, 8], [14, 10]],
          }),
          pat({
            k: '2... 1... 2.1. 1...',
            s: '.... 2... ..1. 2.12',
            h: '1.2. 1.2. 1.2. ....',
            c: '.... .... .... 2...',
            b: [[0, 4, true], [4, 4], [8, 5, true], [12, 7]],
            y: [[0, 10], [2, 11], [4, 10], [6, 8], [8, 7], [10, 8], [12, 10], [14, 11]],
          }),
          // Bars 13–16: Big final chorus, Bar 15 stop-time unison hits, Bar 16 crash fill
          pat({
            k: '2..1 ..1. 2.1. ..1.',
            s: '.... 2... .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 0, true], [2, 0], [4, 0], [6, 0], [8, 3, true], [10, 3], [12, 4], [14, 3]],
            y: [[0, 0, false, true], [4, 5, false, true], [8, 3, false, true], [12, 4, false, true]],
          }),
          pat({
            k: '2.1. ..1. 2.1. ..1.',
            s: '.... 2... .... 2..1',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 2, true], [2, 2], [4, 2], [6, 2], [8, 4, true], [10, 4], [12, 5], [14, 4]],
            y: [[0, 2, false, true], [4, 7], [8, 4, false, true], [12, 5, false, true]],
          }),
          pat({
            k: '2... ..2. ..2. ....',
            s: '2... ..2. ..2. ....',
            h: '2... ..2. ..2. ....',
            c: '2... ..2. ..2. ....',
            b: [[0, 0, true], [6, 3, true], [10, 4, true]],
            y: [[0, 0, false, true], [6, 3, false, true], [10, 4, false, true]],
          }),
          pat({
            k: '2... 1... 2.1. 2...',
            s: '.... 2.11 1111 2222',
            h: '1.2. 1.2. .... ....',
            c: '.... 2... .... 2..2',
            b: [[0, 5, true], [4, 5], [8, 4, true], [12, 2]],
            y: [[0, 5, false, true], [6, 7], [8, 4, false, true], [12, 7]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 6. SYNTHPOP — 114 BPM, Swing 6%, C Major (16 bars: neon 80s verse + chorus)
  // ---------------------------------------------------------------------------
  {
    id: 'synthpop',
    label: 'Synthpop',
    build: () =>
      buildState({
        presetId: 'synthpop',
        bpm: 114,
        swing: 6,
        root: 0, // C major
        scale: 'major',
        barCount: 16,
        filter: 0.9,
        delay: 0.36,
        reverb: 0.42,
        mixer: { kick: 0.9, snare: 0.78, hat: 0.56, clap: 0.72, bass: 0.78, synth: 0.66 },
        patterns: [
          // Bars 1–4: Neon I -> vi -> IV -> V
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [2, 0], [4, 0], [6, 0], [8, 0, true], [10, 0], [12, 0], [14, 0]],
            y: [[0, 0, false, true], [4, 4], [6, 2], [8, 4, false, true], [12, 7], [14, 4]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [2, 5], [4, 5], [6, 5], [8, 5, true], [10, 5], [12, 5], [14, 5]],
            y: [[0, 5, false, true], [4, 7], [6, 5], [8, 2, false, true], [12, 5], [14, 4]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 1..1',
            b: [[0, 3, true], [2, 3], [4, 3], [6, 3], [8, 3, true], [10, 3], [12, 3], [14, 3]],
            y: [[0, 3, false, true], [4, 5], [6, 7], [8, 5, false, true], [12, 8], [14, 7]],
          }),
          pat({
            k: '2... 2... 2... 2.1.',
            s: '.... 2... ..1. 2.12',
            h: '1.1. 1.2. 1.1. 1.2.',
            c: '.... 1... .... 2...',
            b: [[0, 4, true], [2, 4], [4, 4], [6, 4], [8, 4, true], [10, 4], [12, 4], [14, 6]],
            y: [[0, 4, false, true], [4, 6], [6, 4], [8, 6, false, true], [12, 9], [14, 7]],
          }),
          // Bars 5–8: Sparkling upper arpeggios + Bar 8 retro snare fill
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '111. 1.2. 111. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 0, true], [2, 7], [4, 0], [6, 7], [8, 0, true], [10, 7], [12, 0], [14, 7]],
            y: [[0, 0, false, true], [2, 7], [4, 9], [6, 11], [8, 9], [10, 7], [12, 4], [14, 7]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '111. 1.2. 111. 1.2.',
            c: '.... 1... .... 1...',
            b: [[0, 5, true], [2, 5], [4, 7], [6, 5], [8, 5, true], [10, 5], [12, 7], [14, 5]],
            y: [[0, 5, false, true], [2, 7], [4, 9], [6, 7], [8, 5], [10, 7], [12, 9], [14, 11]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '111. 1.2. 111. 1.2.',
            c: '.... 1... .... 1..1',
            b: [[0, 3, true], [2, 3], [4, 5], [6, 3], [8, 3, true], [10, 3], [12, 5], [14, 3]],
            y: [[0, 3, false, true], [2, 5], [4, 7], [6, 10], [8, 7], [10, 5], [12, 8], [14, 10]],
          }),
          pat({
            k: '2... 2... 2... ....',
            s: '.... 2... 1111 2122',
            h: '111. 1.2. .... ....',
            c: '.... 1... ..1. 2.2.',
            b: [[0, 4, true], [2, 4], [4, 6], [6, 4], [8, 4, true], [12, 6]],
            y: [[0, 4, false, true], [2, 6], [4, 8], [6, 11], [8, 9], [12, 11, false, true]],
          }),
          // Bars 9–12: Bright chorus lift (IV -> V -> iii -> vi) with soaring lead
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 3, true], [2, 3], [4, 3], [6, 3], [8, 3, true], [10, 3], [12, 3], [14, 3]],
            y: [[0, 3, false, true], [3, 8], [6, 10], [8, 8], [10, 7], [12, 5], [14, 7]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 4, true], [2, 4], [4, 4], [6, 4], [8, 4, true], [10, 4], [12, 4], [14, 4]],
            y: [[0, 4, false, true], [3, 9], [6, 11], [8, 9], [10, 8], [12, 6], [14, 8]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 2, true], [2, 2], [4, 2], [6, 2], [8, 2, true], [10, 2], [12, 2], [14, 2]],
            y: [[0, 2, false, true], [3, 7], [6, 9], [8, 7], [10, 6], [12, 4], [14, 6]],
          }),
          pat({
            k: '2... 2... 2... 2.1.',
            s: '.... 2... ..1. 2..1',
            h: '1.2. 1.2. 1.2. 1.2.',
            c: '.... 2... .... 2...',
            b: [[0, 5, true], [2, 5], [4, 5], [6, 5], [8, 4, true], [10, 4], [12, 2], [14, 4]],
            y: [[0, 5, false, true], [3, 9], [6, 7], [8, 4, false, true], [12, 7], [14, 9]],
          }),
          // Bars 13–16: Full climax, Bar 15 dreamy kickless suspension, Bar 16 80s fill
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '112. 112. 112. 112.',
            c: '.... 2... .... 2...',
            b: [[0, 0, true], [2, 7], [4, 0], [6, 7], [8, 0, true], [10, 7], [12, 0], [14, 7]],
            y: [[0, 0, false, true], [3, 7], [6, 9], [8, 11], [10, 9], [12, 7], [14, 9]],
          }),
          pat({
            k: '2... 2... 2... 2...',
            s: '.... 2... .... 2...',
            h: '112. 112. 112. 112.',
            c: '.... 2... .... 2...',
            b: [[0, 5, true], [2, 5], [4, 5], [6, 5], [8, 3, true], [10, 3], [12, 3], [14, 3]],
            y: [[0, 5, false, true], [3, 9], [6, 7], [8, 3, false, true], [12, 8], [14, 10]],
          }),
          pat({
            k: '.... .... .... ....',
            s: '.... .... .... ....',
            h: '..2. ..2. ..2. ..2.',
            c: '.... 1... .... 1...',
            b: [[0, 3, true], [8, 4, true]],
            y: [[0, 3, false, true], [8, 4, false, true], [12, 9], [14, 11]],
          }),
          pat({
            k: '2... 2... 2.1. ....',
            s: '.... 2.11 1111 2222',
            h: '112. 112. .... ....',
            c: '.... 2... 2.2. 2222',
            t: '.... .... 2222 1111',
            b: [[0, 4, true], [2, 4], [4, 6], [6, 4], [8, 4, true], [12, 7]],
            y: [[0, 4, false, true], [4, 6, false, true], [8, 4, false, true], [12, 11]],
          }),
        ],
      }),
  },

  // ---------------------------------------------------------------------------
  // 7. EDM — 125 BPM, Swing 13%, C Chromatic (16 bars: synth intro -> house drop)
  // ---------------------------------------------------------------------------
  {
    id: 'edm',
    label: 'EDM',
    build: () => {
      const synthRuns: Array<Array<[number, number, number]>> = [
        [[0, 6, 19], [8, 6, 15]],
        [[0, 6, 19], [8, 6, 11]],
        [[0, 6, 17], [8, 6, 10]],
        [[0, 2, 4], [2, 2, 10], [4, 2, 12], [6, 2, 13], [12, 4, 15]],
        [[0, 6, 12], [8, 6, 19]],
        [[0, 6, 11], [8, 6, 20]],
        [[0, 14, 19]],
        [[8, 2, 12], [10, 2, 14], [12, 2, 15], [14, 2, 17]],
      ];
      const bassSteps: Array<Array<[number, number]>> = [
        [[0, 20], [6, 20], [12, 15]],
        [[0, 19], [6, 19], [12, 14]],
        [[0, 17], [6, 17], [12, 12]],
        [[0, 12], [8, 12]],
        [[0, 17], [6, 17], [12, 12]],
        [[0, 19], [6, 19], [12, 14]],
        [[0, 17], [6, 17], [12, 12]],
        [[0, 12], [8, 12]],
      ];
      const dropDrums = [
        { k: '2...2...2...2...', s: '..............1.', h: '1.2.1.2.11211.2.', c: '....2.......2...' },
        { k: '2...2...2...2..1', s: '....1.......1..1', h: '112.1.2.11211.21', c: '....2.......2...' },
        { k: '2...2...2...2...', s: '....1.......1...', h: '1.2.112.1121112.', c: '....2.......2..1' },
        { k: '2...2...2.......', s: '....2......12112', h: '112.112.1.2.....', c: '....2.......2.2.' },
        { k: '2...2...2...2...', s: '....1.......1...', h: '1121112.1121112.', c: '....2.......2...' },
        { k: '2...2...2..12...', s: '....1..1....1...', h: '112.1121112.1121', c: '....2.......2..1' },
        { k: '2...2...2...2.1.', s: '....2.......2...', h: '1121112111211121', c: '....2.......2.2.' },
        { k: '2...2...........', s: '....2...1...2122', h: '1.2.1.2.11.1....', c: '....2.....2.2..2' },
      ];

      const patterns: PatternData[] = [];
      for (let i = 0; i < 8; i++) {
        patterns.push({
          drums: createEmptyPattern().drums,
          bass: makeMelodic(bassSteps[i].map(([step, deg]) => [step, deg, false, false])),
          synth: makeTiedRuns(synthRuns[i].map(([start, len, deg]) => [start, len, deg, false, false])),
        });
      }
      for (let i = 0; i < 8; i++) {
        patterns.push({
          drums: {
            kick: parseDrums(dropDrums[i].k),
            snare: parseDrums(dropDrums[i].s),
            hat: parseDrums(dropDrums[i].h),
            clap: parseDrums(dropDrums[i].c),
            rim: new Array<DrumStep>(STEPS).fill(0),
            tom: new Array<DrumStep>(STEPS).fill(0),
          },
          bass: makeMelodic(bassSteps[i].map(([step, deg]) => [step, deg, step === 0, false])),
          synth: makeTiedRuns(synthRuns[i].map(([start, len, deg]) => [start, len, deg, false, false])),
        });
      }

      return buildState({
        presetId: 'edm',
        bpm: 125,
        swing: 13,
        root: 0, // C chromatic (full 2 octaves)
        scale: 'chromatic',
        barCount: 16,
        filter: 0.82,
        delay: 0.48,
        reverb: 0.6,
        mixer: { kick: 0.9, snare: 0.68, hat: 0.56, clap: 0.68, bass: 0.76, synth: 0.78 },
        patterns,
      });
    },
  },

  // ---------------------------------------------------------------------------
  // 8. CLEAR — Clean 4-bar blank canvas
  // ---------------------------------------------------------------------------
  {
    id: 'clear',
    label: 'Clear',
    build: () =>
      buildState({
        presetId: 'clear',
        bpm: 120,
        swing: 0,
        root: 0,
        scale: 'minor',
        barCount: 4,
        filter: 1.0,
        delay: 0.18,
        reverb: 0.24,
        patterns: [
          createEmptyPattern(),
          createEmptyPattern(),
          createEmptyPattern(),
          createEmptyPattern(),
        ],
      }),
  },
];

export function getPresetById(id: string): PresetDefinition {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}
