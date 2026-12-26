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
const FORMAT_VERSION = 1;
const HEADER_BYTES = 17; // bpm, swing, key/scale/bars, active/chain, maskLo, maskHi, 3 fx, 8 mixer
const PATTERN_BYTES = 56; // 6 drums × 4 + 16 bass + 16 synth
const MAX_RAW_BYTES = HEADER_BYTES + PATTERNS * PATTERN_BYTES;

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

/**
 * Compact synchronous LZ77 codec:
 * - 0x00..0x7f: literal run of (tag + 1) bytes (1..128)
 * - 0x80..0xff: 2-byte match, len = ((tag >> 3) & 0x0f) + 3 (3..18),
 *               dist = (((tag & 0x07) << 8) | nextByte) + 1 (1..2048)
 */
function compressLz(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  const lit: number[] = [];

  const flushLiterals = (): void => {
    let pos = 0;
    while (pos < lit.length) {
      const chunk = Math.min(128, lit.length - pos);
      out.push(chunk - 1);
      for (let k = 0; k < chunk; k++) out.push(lit[pos + k]);
      pos += chunk;
    }
    lit.length = 0;
  };

  let i = 0;
  while (i < src.length) {
    let bestLen = 0;
    let bestDist = 0;
    const winStart = Math.max(0, i - 2048);
    const maxMatch = Math.min(18, src.length - i);

    if (maxMatch >= 3) {
      for (let j = i - 1; j >= winStart; j--) {
        let len = 0;
        while (len < maxMatch && src[j + len] === src[i + len]) {
          len++;
        }
        if (len > bestLen) {
          bestLen = len;
          bestDist = i - j;
          if (bestLen === maxMatch) break;
        }
      }
    }

    if (bestLen >= 3) {
      flushLiterals();
      const distCode = bestDist - 1;
      out.push(0x80 | ((bestLen - 3) << 3) | ((distCode >> 8) & 0x07));
      out.push(distCode & 0xff);
      i += bestLen;
    } else {
      lit.push(src[i++]);
    }
  }

  flushLiterals();
  return new Uint8Array(out);
}

function decompressLz(src: Uint8Array, maxLen: number): Uint8Array | null {
  const out: number[] = [];
  let i = 0;

  while (i < src.length) {
    const tag = src[i++];
    if ((tag & 0x80) === 0) {
      const count = tag + 1;
      if (i + count > src.length || out.length + count > maxLen) return null;
      for (let k = 0; k < count; k++) out.push(src[i++]);
    } else {
      if (i >= src.length) return null;
      const len = ((tag >> 3) & 0x0f) + 3;
      const dist = (((tag & 0x07) << 8) | src[i++]) + 1;
      if (dist <= 0 || dist > out.length || out.length + len > maxLen) return null;
      // Copy byte-by-byte so overlapping runs (dist < len) expand naturally
      for (let k = 0; k < len; k++) {
        out.push(out[out.length - dist]);
      }
    }
  }

  return new Uint8Array(out);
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

  const raw = new Uint8Array(HEADER_BYTES + nonEmptyCount * PATTERN_BYTES);
  const scaleIdx = Math.max(0, SCALES.indexOf(state.scale));
  const barCode = barCountToCode(state.barCount);

  raw[0] = Math.round(clamp(state.bpm, MIN_BPM, MAX_BPM));
  raw[1] = Math.round(clamp(state.swing, MIN_SWING, MAX_SWING));
  raw[2] =
    ((Math.trunc(state.root) & 0x0f) % 12) |
    ((scaleIdx & 0x03) << 4) |
    ((barCode & 0x03) << 6);
  raw[3] = (Math.trunc(state.activePattern) & 0x0f) | (state.chain ? 0x10 : 0);
  raw[4] = patternMask & 0xff;
  raw[5] = (patternMask >> 8) & 0xff;
  raw[6] = Math.round(clamp(state.fx.filter, 0, 1) * 255);
  raw[7] = Math.round(clamp(state.fx.delay, 0, 1) * 255);
  raw[8] = Math.round(clamp(state.fx.reverb, 0, 1) * 255);

  for (let t = 0; t < ALL_TRACKS.length; t++) {
    const ch = state.mixer[ALL_TRACKS[t]];
    const vol = Math.round(clamp(ch.volume, 0, 1) * 100) & 0x7f;
    raw[9 + t] = vol | (ch.muted ? 0x80 : 0);
  }

  let offset = HEADER_BYTES;
  for (let i = 0; i < PATTERNS; i++) {
    if ((patternMask & (1 << i)) === 0) continue;
    const p = state.patterns[i];

    // 6 drums × 4 bytes = 24 bytes (2 bits per step)
    for (const id of DRUM_TRACKS) {
      const steps = p.drums[id];
      for (let b = 0; b < 4; b++) {
        let packed = 0;
        for (let s = 0; s < 4; s++) {
          const val = (steps[b * 4 + s] ?? 0) & 0x03;
          packed |= val << (s * 2);
        }
        raw[offset++] = packed;
      }
    }

    // Bass 16 bytes (bits 0..5: degree+1, bit 6: tie, bit 7: accent)
    for (let s = 0; s < STEPS; s++) {
      const note = p.bass[s];
      if (!note) {
        raw[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, NOTE_ROWS - 1)) + 1) & 0x3f;
        raw[offset++] = deg | (note.tie ? 0x40 : 0) | (note.accent ? 0x80 : 0);
      }
    }

    // Synth 16 bytes (bits 0..5: degree+1, bit 6: tie, bit 7: chord)
    for (let s = 0; s < STEPS; s++) {
      const note = p.synth[s];
      if (!note) {
        raw[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, NOTE_ROWS - 1)) + 1) & 0x3f;
        raw[offset++] = deg | (note.tie ? 0x40 : 0) | (note.chord ? 0x80 : 0);
      }
    }
  }

  const compressed = compressLz(raw);
  const frame = new Uint8Array(1 + compressed.length);
  frame[0] = FORMAT_VERSION;
  frame.set(compressed, 1);

  return `${HASH_PREFIX}${bytesToBase64Url(frame)}`;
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
  const frame = base64UrlToBytes(payload);
  if (!frame || frame.length < 2 || frame[0] !== FORMAT_VERSION) return null;

  const raw = decompressLz(frame.subarray(1), MAX_RAW_BYTES);
  if (!raw || raw.length < HEADER_BYTES) return null;

  const bpm = clamp(raw[0], MIN_BPM, MAX_BPM);
  const swing = clamp(raw[1], MIN_SWING, MAX_SWING);
  const root = (raw[2] & 0x0f) % 12;
  const scaleIdx = (raw[2] >> 4) & 0x03;
  const scale = SCALES[scaleIdx] ?? 'minor';
  const barCount = codeToBarCount((raw[2] >> 6) & 0x03);

  const activePattern = clamp(raw[3] & 0x0f, 0, barCount - 1);
  const chain = (raw[3] & 0x10) !== 0;
  const patternMask = raw[4] | (raw[5] << 8);

  let nonEmptyCount = 0;
  for (let i = 0; i < PATTERNS; i++) {
    if ((patternMask & (1 << i)) !== 0) nonEmptyCount++;
  }
  if (raw.length !== HEADER_BYTES + nonEmptyCount * PATTERN_BYTES) {
    return null;
  }

  const fx = {
    filter: raw[6] / 255,
    delay: raw[7] / 255,
    reverb: raw[8] / 255,
  };

  const mixer = {} as Record<TrackId, MixerChannel>;
  for (let t = 0; t < ALL_TRACKS.length; t++) {
    const byte = raw[9 + t];
    mixer[ALL_TRACKS[t]] = {
      volume: clamp((byte & 0x7f) / 100, 0, 1),
      muted: (byte & 0x80) !== 0,
    };
  }

  const patterns: PatternData[] = [];
  let offset = HEADER_BYTES;
  for (let i = 0; i < PATTERNS; i++) {
    const p = createEmptyPattern();
    if ((patternMask & (1 << i)) !== 0) {
      for (const id of DRUM_TRACKS) {
        for (let b = 0; b < 4; b++) {
          const packed = raw[offset++];
          for (let s = 0; s < 4; s++) {
            const val = (packed >> (s * 2)) & 0x03;
            p.drums[id][b * 4 + s] = (val === 2 ? 2 : val === 1 ? 1 : 0) as DrumStep;
          }
        }
      }
      for (let s = 0; s < STEPS; s++) {
        const byte = raw[offset++];
        if (byte !== 0) {
          const degree = clamp((byte & 0x3f) - 1, 0, NOTE_ROWS - 1);
          const note: { degree: number; accent: boolean; chord: boolean; tie?: boolean } = {
            degree,
            accent: (byte & 0x80) !== 0,
            chord: false,
          };
          if ((byte & 0x40) !== 0) note.tie = true;
          p.bass[s] = note;
        }
      }
      for (let s = 0; s < STEPS; s++) {
        const byte = raw[offset++];
        if (byte !== 0) {
          const degree = clamp((byte & 0x3f) - 1, 0, NOTE_ROWS - 1);
          const note: { degree: number; accent: boolean; chord: boolean; tie?: boolean } = {
            degree,
            accent: false,
            chord: (byte & 0x80) !== 0,
          };
          if ((byte & 0x40) !== 0) note.tie = true;
          p.synth[s] = note;
        }
      }
    }
    patterns.push(p);
  }

  return {
    bpm,
    swing,
    root,
    scale,
    activePattern,
    barCount,
    chain,
    patterns,
    mixer,
    fx,
    presetId: 'custom',
  };
}
