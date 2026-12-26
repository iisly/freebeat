import {
  ALL_TRACKS,
  DRUM_TRACKS,
  PATTERNS,
  STEPS,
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
    if (step >= 0 && step < STEPS && degree >= 0 && degree < 12) {
      out[step] = { degree, accent, chord };
    }
  }
  return out;
}

function pat(spec: {
  k?: string;
  s?: string;
  h?: string;
  c?: string;
  b?: Array<[number, number, boolean?]>;
  y?: Array<[number, number, boolean?, boolean?]>;
}): PatternData {
  return {
    drums: {
      kick: parseDrums(spec.k ?? ''),
      snare: parseDrums(spec.s ?? ''),
      hat: parseDrums(spec.h ?? ''),
      clap: parseDrums(spec.c ?? ''),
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
  const patterns = opts.patterns.slice(0, PATTERNS);
  while (patterns.length < PATTERNS) patterns.push(createEmptyPattern());
  return {
    bpm: opts.bpm,
    swing: opts.swing,
    root: opts.root,
    scale: opts.scale,
    activePattern: 0,
    chain: false,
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
  {
    id: 'lofi',
    label: 'Lo-fi',
    build: () =>
      buildState({
        presetId: 'lofi',
        bpm: 84,
        swing: 26,
        root: 3, // D# minor
        scale: 'minor',
        filter: 0.64,
        delay: 0.28,
        reverb: 0.42,
        mixer: { kick: 0.86, snare: 0.64, hat: 0.44, clap: 0.42, bass: 0.74, synth: 0.58 },
        patterns: [
          pat({
            k: '2... ..1. ..1. ....',
            s: '.... 1... .... 1...',
            h: '1.1. 1.2. 1.1. 1.1.',
            c: '.... .... .... ..1.',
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
        ],
      }),
  },
  {
    id: 'boombap',
    label: 'Boom Bap',
    build: () =>
      buildState({
        presetId: 'boombap',
        bpm: 92,
        swing: 32,
        root: 7, // G minor
        scale: 'minor',
        filter: 0.78,
        delay: 0.16,
        reverb: 0.24,
        mixer: { kick: 0.94, snare: 0.84, hat: 0.52, clap: 0.62, bass: 0.82, synth: 0.54 },
        patterns: [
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
        ],
      }),
  },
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
        filter: 0.9,
        delay: 0.24,
        reverb: 0.34,
        mixer: { kick: 0.96, snare: 0.72, hat: 0.62, clap: 0.8, bass: 0.88, synth: 0.56 },
        patterns: [
          pat({
            k: '2... ..1. .... 1...',
            s: '.... .... 2... ....',
            h: '1111 1121 1111 1112',
            c: '.... .... 2... ....',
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
        ],
      }),
  },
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
        filter: 0.84,
        delay: 0.3,
        reverb: 0.34,
        mixer: { kick: 0.94, snare: 0.56, hat: 0.62, clap: 0.78, bass: 0.8, synth: 0.6 },
        patterns: [
          pat({
            k: '2... 2... 2... 2...',
            s: '.... .... .... ...1',
            h: '..2. ..2. ..2. ..2.',
            c: '.... 2... .... 2...',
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
        ],
      }),
  },
  {
    id: 'rock',
    label: 'Rock',
    build: () =>
      buildState({
        presetId: 'rock',
        bpm: 118,
        swing: 4,
        root: 4, // E minor / pentatonic
        scale: 'pentatonic',
        filter: 0.92,
        delay: 0.12,
        reverb: 0.22,
        mixer: { kick: 0.92, snare: 0.88, hat: 0.64, clap: 0.42, bass: 0.82, synth: 0.6 },
        patterns: [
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
        ],
      }),
  },
  {
    id: 'synthpop',
    label: 'Synthpop',
    build: () =>
      buildState({
        presetId: 'synthpop',
        bpm: 112,
        swing: 8,
        root: 0, // C major
        scale: 'major',
        filter: 0.9,
        delay: 0.34,
        reverb: 0.4,
        mixer: { kick: 0.9, snare: 0.78, hat: 0.56, clap: 0.72, bass: 0.78, synth: 0.66 },
        patterns: [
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
        ],
      }),
  },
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
