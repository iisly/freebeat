import {
  ALL_TRACKS,
  DRUM_TRACKS,
  NOTE_ROWS,
  PATTERNS,
  SCALES,
  STEPS,
  type BarLength,
  type DrumStep,
  type MixerChannel,
  type PatternData,
  type ProjectState,
  type TrackId,
} from '../state/types';
import { createEmptyPattern } from './presets';
import { clamp, MAX_BPM, MAX_SWING, MIN_BPM, MIN_SWING } from './timing';

const HASH_PREFIX = '#fb=';
const FORMAT_VERSION_V1 = 1;
const FORMAT_VERSION_V2 = 2;
const HEADER_BYTES_V1 = 14;
const HEADER_BYTES_V2 = 16;
const PATTERN_BYTES = 48;

function barCountToCode(count: BarLength): number {
  if (count === 16) return 2;
  if (count === 8) return 1;
  return 0;
}

function codeToBarCount(code: number): BarLength {
  if (code === 2) return 16;
  if (code === 1) return 8;
  return 4;
}

function isPatternNonEmpty(p: PatternData): boolean {
  for (const id of DRUM_TRACKS) {
    if (p.drums[id].some((v) => v !== 0)) return true;
  }
  if (p.bass.some((s) => s !== null)) return true;
  if (p.synth.some((s) => s !== null)) return true;
  return false;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array | null {
  if (!str || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function encodeStateToHash(state: ProjectState): string {
  let patternMask = 0;
  let nonEmptyCount = 0;
  const barLimit = Math.min(PATTERNS, state.patterns.length);
  for (let i = 0; i < barLimit; i++) {
    if (state.patterns[i] && isPatternNonEmpty(state.patterns[i])) {
      patternMask |= 1 << i;
      nonEmptyCount++;
    }
  }

  const totalBytes = HEADER_BYTES_V2 + nonEmptyCount * PATTERN_BYTES;
  const bytes = new Uint8Array(totalBytes);

  const scaleIdx = Math.max(0, SCALES.indexOf(state.scale));
  const barCode = barCountToCode(state.barCount);
  bytes[0] = FORMAT_VERSION_V2;
  bytes[1] = Math.round(clamp(state.bpm, MIN_BPM, MAX_BPM));
  bytes[2] = Math.round(clamp(state.swing, MIN_SWING, MAX_SWING));
  bytes[3] =
    ((Math.trunc(state.root) & 0x0f) % 12) |
    ((scaleIdx & 0x03) << 4) |
    ((barCode & 0x03) << 6);
  bytes[4] = (Math.trunc(state.activePattern) & 0x0f) | (state.chain ? 0x10 : 0);
  bytes[5] = patternMask & 0xff;
  bytes[6] = (patternMask >> 8) & 0xff;
  bytes[7] = Math.round(clamp(state.fx.filter, 0, 1) * 255);
  bytes[8] = Math.round(clamp(state.fx.delay, 0, 1) * 255);
  bytes[9] = Math.round(clamp(state.fx.reverb, 0, 1) * 255);

  for (let t = 0; t < ALL_TRACKS.length; t++) {
    const ch = state.mixer[ALL_TRACKS[t]];
    const vol = Math.round(clamp(ch.volume, 0, 1) * 100) & 0x7f;
    bytes[10 + t] = vol | (ch.muted ? 0x80 : 0);
  }

  let offset = HEADER_BYTES_V2;
  for (let i = 0; i < PATTERNS; i++) {
    if ((patternMask & (1 << i)) === 0) continue;
    const p = state.patterns[i];

    // 4 drums × 4 bytes = 16 bytes (2 bits per step)
    for (const id of DRUM_TRACKS) {
      const steps = p.drums[id];
      for (let b = 0; b < 4; b++) {
        let packed = 0;
        for (let s = 0; s < 4; s++) {
          const val = (steps[b * 4 + s] ?? 0) & 0x03;
          packed |= val << (s * 2);
        }
        bytes[offset++] = packed;
      }
    }

    // Bass 16 bytes (bits 0..5: degree+1, bit 6: tie, bit 7: accent)
    for (let s = 0; s < STEPS; s++) {
      const note = p.bass[s];
      if (!note) {
        bytes[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, NOTE_ROWS - 1)) + 1) & 0x3f;
        bytes[offset++] = deg | (note.tie ? 0x40 : 0) | (note.accent ? 0x80 : 0);
      }
    }

    // Synth 16 bytes (bits 0..5: degree+1, bit 6: tie, bit 7: chord)
    for (let s = 0; s < STEPS; s++) {
      const note = p.synth[s];
      if (!note) {
        bytes[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, NOTE_ROWS - 1)) + 1) & 0x3f;
        bytes[offset++] = deg | (note.tie ? 0x40 : 0) | (note.chord ? 0x80 : 0);
      }
    }
  }

  return `${HASH_PREFIX}${bytesToBase64Url(bytes)}`;
}

function readPatterns(bytes: Uint8Array, startOffset: number, patternMask: number): PatternData[] {
  const patterns: PatternData[] = [];
  let offset = startOffset;
  for (let i = 0; i < PATTERNS; i++) {
    const p = createEmptyPattern();
    if ((patternMask & (1 << i)) !== 0) {
      for (const id of DRUM_TRACKS) {
        for (let b = 0; b < 4; b++) {
          const packed = bytes[offset++];
          for (let s = 0; s < 4; s++) {
            const val = (packed >> (s * 2)) & 0x03;
            p.drums[id][b * 4 + s] = (val === 2 ? 2 : val === 1 ? 1 : 0) as DrumStep;
          }
        }
      }
      for (let s = 0; s < STEPS; s++) {
        const raw = bytes[offset++];
        if (raw !== 0) {
          const degree = clamp((raw & 0x3f) - 1, 0, NOTE_ROWS - 1);
          const note: { degree: number; accent: boolean; chord: boolean; tie?: boolean } = {
            degree,
            accent: (raw & 0x80) !== 0,
            chord: false,
          };
          if ((raw & 0x40) !== 0) note.tie = true;
          p.bass[s] = note;
        }
      }
      for (let s = 0; s < STEPS; s++) {
        const raw = bytes[offset++];
        if (raw !== 0) {
          const degree = clamp((raw & 0x3f) - 1, 0, NOTE_ROWS - 1);
          const note: { degree: number; accent: boolean; chord: boolean; tie?: boolean } = {
            degree,
            accent: false,
            chord: (raw & 0x80) !== 0,
          };
          if ((raw & 0x40) !== 0) note.tie = true;
          p.synth[s] = note;
        }
      }
    }
    patterns.push(p);
  }
  return patterns;
}

export function decodeHashToState(hash: string): ProjectState | null {
  if (!hash || typeof hash !== 'string') return null;
  const trimmed = hash.trim();
  const payload = trimmed.startsWith(HASH_PREFIX)
    ? trimmed.slice(HASH_PREFIX.length)
    : trimmed.startsWith('fb=')
      ? trimmed.slice(3)
      : null;

  if (!payload) return null;
  const bytes = base64UrlToBytes(payload);
  if (!bytes || bytes.length < HEADER_BYTES_V1) return null;

  const version = bytes[0];
  if (version === FORMAT_VERSION_V1) {
    const bpm = clamp(bytes[1], MIN_BPM, MAX_BPM);
    const swing = clamp(bytes[2], MIN_SWING, MAX_SWING);
    const root = (bytes[3] & 0x0f) % 12;
    const scaleIdx = (bytes[3] >> 4) & 0x03;
    const scale = SCALES[scaleIdx] ?? 'minor';

    const activePattern = bytes[4] & 0x03;
    const chain = (bytes[4] & 0x04) !== 0;
    const patternMask = (bytes[4] >> 4) & 0x0f;

    let nonEmptyCount = 0;
    for (let i = 0; i < 4; i++) {
      if ((patternMask & (1 << i)) !== 0) nonEmptyCount++;
    }
    if (bytes.length !== HEADER_BYTES_V1 + nonEmptyCount * PATTERN_BYTES) {
      return null;
    }

    const fx = {
      filter: bytes[5] / 255,
      delay: bytes[6] / 255,
      reverb: bytes[7] / 255,
    };

    const mixer = {} as Record<TrackId, MixerChannel>;
    for (let t = 0; t < ALL_TRACKS.length; t++) {
      const raw = bytes[8 + t];
      const vol = clamp((raw & 0x7f) / 100, 0, 1);
      const muted = (raw & 0x80) !== 0;
      mixer[ALL_TRACKS[t]] = { volume: vol, muted };
    }

    return {
      bpm,
      swing,
      root,
      scale,
      activePattern,
      barCount: 4,
      chain,
      patterns: readPatterns(bytes, HEADER_BYTES_V1, patternMask),
      mixer,
      fx,
      presetId: 'custom',
    };
  }

  if (version === FORMAT_VERSION_V2) {
    if (bytes.length < HEADER_BYTES_V2) return null;

    const bpm = clamp(bytes[1], MIN_BPM, MAX_BPM);
    const swing = clamp(bytes[2], MIN_SWING, MAX_SWING);
    const root = (bytes[3] & 0x0f) % 12;
    const scaleIdx = (bytes[3] >> 4) & 0x03;
    const scale = SCALES[scaleIdx] ?? 'minor';
    const barCount = codeToBarCount((bytes[3] >> 6) & 0x03);

    const activePattern = clamp(bytes[4] & 0x0f, 0, barCount - 1);
    const chain = (bytes[4] & 0x10) !== 0;
    const patternMask = bytes[5] | (bytes[6] << 8);

    let nonEmptyCount = 0;
    for (let i = 0; i < PATTERNS; i++) {
      if ((patternMask & (1 << i)) !== 0) nonEmptyCount++;
    }
    if (bytes.length !== HEADER_BYTES_V2 + nonEmptyCount * PATTERN_BYTES) {
      return null;
    }

    const fx = {
      filter: bytes[7] / 255,
      delay: bytes[8] / 255,
      reverb: bytes[9] / 255,
    };

    const mixer = {} as Record<TrackId, MixerChannel>;
    for (let t = 0; t < ALL_TRACKS.length; t++) {
      const raw = bytes[10 + t];
      const vol = clamp((raw & 0x7f) / 100, 0, 1);
      const muted = (raw & 0x80) !== 0;
      mixer[ALL_TRACKS[t]] = { volume: vol, muted };
    }

    return {
      bpm,
      swing,
      root,
      scale,
      activePattern,
      barCount,
      chain,
      patterns: readPatterns(bytes, HEADER_BYTES_V2, patternMask),
      mixer,
      fx,
      presetId: 'custom',
    };
  }

  return null;
}
