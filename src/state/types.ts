export const STEPS = 16;
export const PATTERNS = 16;
export const NOTE_ROWS = 24;

export const BAR_LENGTHS = [4, 8, 16] as const;
export type BarLength = (typeof BAR_LENGTHS)[number];

export const DRUM_TRACKS = ['kick', 'snare', 'hat', 'clap', 'rim', 'tom'] as const;
export type DrumTrackId = (typeof DRUM_TRACKS)[number];

export const ALL_TRACKS = ['kick', 'snare', 'hat', 'clap', 'rim', 'tom', 'bass', 'synth'] as const;
export type TrackId = (typeof ALL_TRACKS)[number];

export const SCALES = ['minor', 'major', 'pentatonic', 'chromatic'] as const;
export type ScaleId = (typeof SCALES)[number];

/** 0 = off, 1 = normal / closed hat, 2 = accent / open hat */
export type DrumStep = 0 | 1 | 2;

export interface MelodicStep {
  /** Scale degree index 0..23 */
  degree: number;
  /** Punchy accent (used by Bass) */
  accent: boolean;
  /** Play a scale-locked triad (used by Synth) */
  chord: boolean;
  /** Legato tie: continues previous matching step without re-triggering */
  tie?: boolean;
}

export interface PatternData {
  drums: Record<DrumTrackId, DrumStep[]>;
  bass: (MelodicStep | null)[];
  synth: (MelodicStep | null)[];
}

export interface MixerChannel {
  /** Linear gain 0..1 */
  volume: number;
  muted: boolean;
}

export interface FxState {
  /** Master lowpass filter normalized 0..1 */
  filter: number;
  /** Delay send normalized 0..1 */
  delay: number;
  /** Reverb send normalized 0..1 */
  reverb: number;
}

export interface ProjectState {
  bpm: number;
  swing: number;
  root: number;
  scale: ScaleId;
  activePattern: number;
  barCount: BarLength;
  chain: boolean;
  patterns: PatternData[];
  mixer: Record<TrackId, MixerChannel>;
  fx: FxState;
  presetId: string;
}

export const TRACK_LABELS: Record<TrackId, string> = {
  kick: 'KCK',
  snare: 'SNR',
  hat: 'HAT',
  clap: 'CLP',
  rim: 'RIM',
  tom: 'TOM',
  bass: 'BAS',
  synth: 'SYN',
};

export const PATTERN_LABELS: readonly string[] = Array.from(
  { length: PATTERNS },
  (_, i) => String(i + 1),
);
export const BASS_BASE_OCTAVE = 2;
export const SYNTH_BASE_OCTAVE = 4;
