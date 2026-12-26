export const MIN_BPM = 60;
export const MAX_BPM = 200;
export const MIN_SWING = 0;
export const MAX_SWING = 60;

export function clamp(val: number, min: number, max: number): number {
  if (val < min) return min;
  if (val > max) return max;
  return val;
}

/** Duration of one 16th-note step in seconds */
export function stepDurationSec(bpm: number): number {
  const safeBpm = clamp(bpm, MIN_BPM, MAX_BPM);
  return 60 / safeBpm / 4;
}

/**
 * Returns swing delay offset in seconds for a 16th-note step.
 * Even steps (0, 2, 4...) are strictly on grid; odd steps shift late.
 */
export function getStepSwingOffsetSec(
  stepIndex: number,
  bpm: number,
  swingPercent: number,
): number {
  const idx = ((Math.trunc(stepIndex) % 16) + 16) % 16;
  if (idx % 2 === 0) return 0;
  const clampedSwing = clamp(swingPercent, MIN_SWING, MAX_SWING);
  return stepDurationSec(bpm) * (clampedSwing / 100) * 0.66;
}

/**
 * Prevents audio burst clicks when resuming after tab backgrounding or main-thread freeze.
 */
export function clampNextNoteTime(
  nextNoteTime: number,
  currentTime: number,
  maxLagSec = 0.15,
  resumeLeadSec = 0.02,
): number {
  if (nextNoteTime < currentTime - maxLagSec) {
    return currentTime + resumeLeadSec;
  }
  return nextNoteTime;
}

/**
 * Computes BPM from recent tap timestamps in milliseconds.
 * Discards taps older than a 2000ms gap before averaging.
 */
export function computeTapTempo(timestampsMs: number[]): number | null {
  if (timestampsMs.length < 2) return null;

  // Keep contiguous sequence where consecutive gaps are <= 2000ms
  const recent: number[] = [timestampsMs[timestampsMs.length - 1]];
  for (let i = timestampsMs.length - 2; i >= 0; i--) {
    const gap = recent[recent.length - 1] - timestampsMs[i];
    if (gap <= 0 || gap > 2000) break;
    recent.push(timestampsMs[i]);
  }
  recent.reverse();

  if (recent.length < 2) return null;

  let sum = 0;
  for (let i = 1; i < recent.length; i++) {
    sum += recent[i] - recent[i - 1];
  }
  const avgMs = sum / (recent.length - 1);
  if (avgMs <= 0) return null;

  return Math.round(clamp(60000 / avgMs, MIN_BPM, MAX_BPM));
}

/**
 * Returns the length (in steps) of a tied note run starting at stepIndex.
 * Returns 0 if the step is empty or continues the previous step via isTiedContinuation.
 */
export function getTiedRunLength<T>(
  steps: readonly (T | null)[],
  stepIndex: number,
  isTiedContinuation: (prev: T, cur: T) => boolean,
): number {
  if (stepIndex < 0 || stepIndex >= steps.length) return 0;
  const cur = steps[stepIndex];
  if (cur === null) return 0;

  if (stepIndex > 0) {
    const prev = steps[stepIndex - 1];
    if (prev !== null && isTiedContinuation(prev, cur)) return 0;
  }

  let len = 1;
  let tail = cur;
  while (stepIndex + len < steps.length) {
    const next = steps[stepIndex + len];
    if (next === null || !isTiedContinuation(tail, next)) break;
    tail = next;
    len++;
  }
  return len;
}

/**
 * Returns the swing-accurate gate duration in seconds for a tied note run
 * starting at stepIndex and spanning tieSteps steps.
 */
export function getTiedGateDurationSec(
  stepIndex: number,
  tieSteps: number,
  bpm: number,
  swingPercent: number,
): number {
  const stepDur = stepDurationSec(bpm);
  const len = Math.max(1, Math.trunc(tieSteps));
  const startSwing = getStepSwingOffsetSec(stepIndex, bpm, swingPercent);
  const endStep = stepIndex + len;
  const endSwing = endStep < 16 ? getStepSwingOffsetSec(endStep, bpm, swingPercent) : 0;
  return Math.max(stepDur * 0.5, len * stepDur + endSwing - startSwing);
}
