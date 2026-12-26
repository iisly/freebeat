import type { ScaleId } from '../state/types';

export const ROOT_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export const SCALE_LABELS: Record<ScaleId, string> = {
  minor: 'Minor',
  major: 'Major',
  pentatonic: 'Penta',
  chromatic: 'Chrom',
};

export const SCALE_INTERVALS: Record<ScaleId, readonly number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  pentatonic: [0, 3, 5, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export function scaleDegreeToMidi(
  root: number,
  scale: ScaleId,
  degree: number,
  baseOctave: number,
): number {
  const intervals = SCALE_INTERVALS[scale];
  const len = intervals.length;
  const safeDegree = Math.trunc(degree);
  const octOffset = Math.floor(safeDegree / len);
  const idx = ((safeDegree % len) + len) % len;
  const safeRoot = ((Math.trunc(root) % 12) + 12) % 12;
  return (baseOctave + 1 + octOffset) * 12 + safeRoot + intervals[idx];
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const safeMidi = Math.round(midi);
  const noteIdx = ((safeMidi % 12) + 12) % 12;
  const octave = Math.floor(safeMidi / 12) - 1;
  return `${ROOT_NAMES[noteIdx]}${octave}`;
}

export function getChordMidis(
  root: number,
  scale: ScaleId,
  degree: number,
  baseOctave: number,
): number[] {
  if (scale === 'chromatic') {
    const base = scaleDegreeToMidi(root, scale, degree, baseOctave);
    return [base, base + 3, base + 7];
  }
  return [
    scaleDegreeToMidi(root, scale, degree, baseOctave),
    scaleDegreeToMidi(root, scale, degree + 2, baseOctave),
    scaleDegreeToMidi(root, scale, degree + 4, baseOctave),
  ];
}

export interface ScaleRowLabel {
  degree: number;
  midi: number;
  label: string;
}

export function getScaleRowLabels(
  root: number,
  scale: ScaleId,
  baseOctave: number,
  count = 12,
): ScaleRowLabel[] {
  const rows: ScaleRowLabel[] = [];
  for (let degree = 0; degree < count; degree++) {
    const midi = scaleDegreeToMidi(root, scale, degree, baseOctave);
    rows.push({
      degree,
      midi,
      label: midiToNoteName(midi),
    });
  }
  return rows;
}
