import { describe, expect, it } from 'vitest';
import {
  getChordMidis,
  getScaleRowLabels,
  midiToFreq,
  midiToNoteName,
  scaleDegreeToMidi,
} from '../src/music/scale';

describe('scale', () => {
  it('maps scale degrees across all scales and wraps octaves cleanly', () => {
    // C4 major: C4, D4, E4, F4, G4, A4, B4, C5
    expect(scaleDegreeToMidi(0, 'major', 0, 4)).toBe(60);
    expect(scaleDegreeToMidi(0, 'major', 2, 4)).toBe(64);
    expect(scaleDegreeToMidi(0, 'major', 4, 4)).toBe(67);
    expect(scaleDegreeToMidi(0, 'major', 7, 4)).toBe(72);

    // A2 minor: A2 = 45, 3rd = C3 (48), 5th = E3 (52)
    expect(scaleDegreeToMidi(9, 'minor', 0, 2)).toBe(45);
    expect(scaleDegreeToMidi(9, 'minor', 2, 2)).toBe(48);
    expect(scaleDegreeToMidi(9, 'minor', 4, 2)).toBe(52);

    // C3 pentatonic: [0, 3, 5, 7, 10] -> degree 5 wraps to C4 (60)
    expect(scaleDegreeToMidi(0, 'pentatonic', 0, 3)).toBe(48);
    expect(scaleDegreeToMidi(0, 'pentatonic', 4, 3)).toBe(58);
    expect(scaleDegreeToMidi(0, 'pentatonic', 5, 3)).toBe(60);

    // Chromatic
    expect(scaleDegreeToMidi(2, 'chromatic', 3, 4)).toBe(65);
  });

  it('converts MIDI to frequency and note name accurately', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(57)).toBeCloseTo(220, 6);
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(69)).toBe('A4');
    expect(midiToNoteName(49)).toBe('C#3');
  });

  it('builds diatonic triads and chromatic minor triads', () => {
    expect(getChordMidis(0, 'major', 0, 4)).toEqual([60, 64, 67]);
    expect(getChordMidis(0, 'minor', 0, 4)).toEqual([60, 63, 67]);
    expect(getChordMidis(0, 'chromatic', 0, 4)).toEqual([60, 63, 67]);
  });

  it('returns requested row label count starting at root degree (including 2 full chromatic octaves)', () => {
    const rows = getScaleRowLabels(0, 'minor', 2, 12);
    expect(rows).toHaveLength(12);
    expect(rows[0].label).toBe('C2');
    expect(rows[7].label).toBe('C3');

    const chrom24 = getScaleRowLabels(0, 'chromatic', 4, 24);
    expect(chrom24).toHaveLength(24);
    expect(chrom24[0].label).toBe('C4');
    expect(chrom24[12].label).toBe('C5');
    expect(chrom24[23].label).toBe('B5');
  });
});
