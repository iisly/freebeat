import { describe, expect, it } from 'vitest';
import {
  clampNextNoteTime,
  computeTapTempo,
  getStepSwingOffsetSec,
  getTiedGateDurationSec,
  getTiedRunLength,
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

  it('computes tied note run lengths using explicit tie flags', () => {
    type Step = { d: number; c: boolean; tie?: boolean } | null;
    const isTied = (
      prev: { d: number; c: boolean; tie?: boolean },
      cur: { d: number; c: boolean; tie?: boolean },
    ) => Boolean(cur.tie) && prev.d === cur.d && prev.c === cur.c;

    // Untied repeated notes re-trigger individually (16th-note staccato)
    const repeated: Step[] = [
      { d: 1, c: false },
      { d: 1, c: false },
      { d: 1, c: false },
      { d: 1, c: false },
    ];
    expect(repeated.map((_, i) => getTiedRunLength(repeated, i, isTied))).toEqual([1, 1, 1, 1]);

    // Explicitly tied run sustains as one quarter note
    const tied: Step[] = [
      { d: 1, c: true },
      { d: 1, c: true, tie: true },
      { d: 1, c: true, tie: true },
      { d: 1, c: true, tie: true },
    ];
    expect(tied.map((_, i) => getTiedRunLength(tied, i, isTied))).toEqual([4, 0, 0, 0]);

    // Mixed tie: two 8th notes on the same pitch + orphan tie after rest
    const mixed: Step[] = [
      { d: 4, c: false },
      { d: 4, c: false, tie: true },
      { d: 4, c: false },
      { d: 4, c: false, tie: true },
      null,
      { d: 5, c: false, tie: true },
    ];
    expect(mixed.map((_, i) => getTiedRunLength(mixed, i, isTied))).toEqual([2, 0, 2, 0, 0, 1]);
    expect(getTiedRunLength(mixed, -1, isTied)).toBe(0);
    expect(getTiedRunLength(mixed, 99, isTied)).toBe(0);
  });

  it('computes swing-accurate tied gate durations', () => {
    const stepDur = stepDurationSec(120); // 0.125s
    const oddSwing = getStepSwingOffsetSec(1, 120, 40);

    // 0% swing returns exact tieSteps * stepDur
    expect(getTiedGateDurationSec(0, 3, 120, 0)).toBeCloseTo(3 * stepDur, 6);
    expect(getTiedGateDurationSec(1, 3, 120, 0)).toBeCloseTo(3 * stepDur, 6);

    // Even -> odd tied run is longer by +oddSwing
    expect(getTiedGateDurationSec(0, 3, 120, 40)).toBeCloseTo(3 * stepDur + oddSwing, 6);

    // Odd -> even tied run is shorter by -oddSwing
    expect(getTiedGateDurationSec(1, 3, 120, 40)).toBeCloseTo(3 * stepDur - oddSwing, 6);

    // Even -> even returns exact tieSteps * stepDur
    expect(getTiedGateDurationSec(0, 4, 120, 40)).toBeCloseTo(4 * stepDur, 6);
  });
});
