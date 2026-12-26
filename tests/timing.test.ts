import { describe, expect, it } from 'vitest';
import {
  clampNextNoteTime,
  computeTapTempo,
  getStepSwingOffsetSec,
  MAX_BPM,
  MIN_BPM,
  stepDurationSec,
} from '../src/music/timing';

describe('timing', () => {
  it('computes 16th-note step duration and clamps BPM bounds', () => {
    expect(stepDurationSec(120)).toBeCloseTo(0.125, 6);
    expect(stepDurationSec(60)).toBeCloseTo(0.25, 6);
    expect(stepDurationSec(10)).toBeCloseTo(stepDurationSec(MIN_BPM), 6);
    expect(stepDurationSec(999)).toBeCloseTo(stepDurationSec(MAX_BPM), 6);
  });

  it('applies swing offset only to odd steps and clamps 0..60%', () => {
    expect(getStepSwingOffsetSec(0, 120, 50)).toBe(0);
    expect(getStepSwingOffsetSec(2, 120, 60)).toBe(0);
    expect(getStepSwingOffsetSec(1, 120, 0)).toBe(0);

    const odd30 = getStepSwingOffsetSec(1, 120, 30);
    expect(odd30).toBeCloseTo(0.125 * 0.3 * 0.66, 6);

    const oddClamped = getStepSwingOffsetSec(3, 120, 95);
    expect(oddClamped).toBeCloseTo(0.125 * 0.6 * 0.66, 6);
    expect(getStepSwingOffsetSec(5, 120, -10)).toBe(0);
  });

  it('clamps stale nextNoteTime to prevent burst clicks after backgrounding', () => {
    expect(clampNextNoteTime(10.05, 10.0)).toBe(10.05);
    expect(clampNextNoteTime(9.92, 10.0, 0.15, 0.02)).toBe(9.92);
    expect(clampNextNoteTime(8.0, 10.0, 0.15, 0.02)).toBeCloseTo(10.02, 6);
  });

  it('computes tap tempo and ignores stale gaps over 2000ms', () => {
    expect(computeTapTempo([])).toBeNull();
    expect(computeTapTempo([1000])).toBeNull();
    expect(computeTapTempo([0, 500, 1000, 1500])).toBe(120);
    // Earlier tap at 0 is discarded because gap to 5000 exceeds 2000ms
    expect(computeTapTempo([0, 5000, 5400, 5800])).toBe(150);
    // Clamps to 60..200
    expect(computeTapTempo([0, 200])).toBe(200);
    expect(computeTapTempo([0, 1500])).toBe(60);
  });
});
