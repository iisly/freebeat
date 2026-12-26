import {
  ALL_TRACKS,
  DRUM_TRACKS,
  PATTERNS,
  SCALES,
  STEPS,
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
const HEADER_BYTES = 14;
const PATTERN_BYTES = 48;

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
  for (let i = 0; i < PATTERNS; i++) {
    if (state.patterns[i] && isPatternNonEmpty(state.patterns[i])) {
      patternMask |= 1 << i;
      nonEmptyCount++;
    }
  }

  const totalBytes = HEADER_BYTES + nonEmptyCount * PATTERN_BYTES;
  const bytes = new Uint8Array(totalBytes);

  const scaleIdx = Math.max(0, SCALES.indexOf(state.scale));
  bytes[0] = FORMAT_VERSION;
  bytes[1] = Math.round(clamp(state.bpm, MIN_BPM, MAX_BPM));
  bytes[2] = Math.round(clamp(state.swing, MIN_SWING, MAX_SWING));
  bytes[3] = ((Math.trunc(state.root) & 0x0f) % 12) | ((scaleIdx & 0x03) << 4);
  bytes[4] =
    (Math.trunc(state.activePattern) & 0x03) |
    (state.chain ? 0x04 : 0) |
    ((patternMask & 0x0f) << 4);
  bytes[5] = Math.round(clamp(state.fx.filter, 0, 1) * 255);
  bytes[6] = Math.round(clamp(state.fx.delay, 0, 1) * 255);
  bytes[7] = Math.round(clamp(state.fx.reverb, 0, 1) * 255);

  for (let t = 0; t < ALL_TRACKS.length; t++) {
    const ch = state.mixer[ALL_TRACKS[t]];
    const vol = Math.round(clamp(ch.volume, 0, 1) * 100) & 0x7f;
    bytes[8 + t] = vol | (ch.muted ? 0x80 : 0);
  }

  let offset = HEADER_BYTES;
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

    // Bass 16 bytes
    for (let s = 0; s < STEPS; s++) {
      const note = p.bass[s];
      if (!note) {
        bytes[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, 11)) + 1) & 0x7f;
        bytes[offset++] = deg | (note.accent ? 0x80 : 0);
      }
    }

    // Synth 16 bytes
    for (let s = 0; s < STEPS; s++) {
      const note = p.synth[s];
      if (!note) {
        bytes[offset++] = 0;
      } else {
        const deg = (Math.trunc(clamp(note.degree, 0, 11)) + 1) & 0x7f;
        bytes[offset++] = deg | (note.chord ? 0x80 : 0);
      }
    }
  }

  return `${HASH_PREFIX}${bytesToBase64Url(bytes)}`;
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
  if (!bytes || bytes.length < HEADER_BYTES) return null;
  if (bytes[0] !== FORMAT_VERSION) return null;

  const bpm = clamp(bytes[1], MIN_BPM, MAX_BPM);
  const swing = clamp(bytes[2], MIN_SWING, MAX_SWING);
  const root = (bytes[3] & 0x0f) % 12;
  const scaleIdx = (bytes[3] >> 4) & 0x03;
  const scale = SCALES[scaleIdx] ?? 'minor';

  const activePattern = bytes[4] & 0x03;
  const chain = (bytes[4] & 0x04) !== 0;
  const patternMask = (bytes[4] >> 4) & 0x0f;

  let nonEmptyCount = 0;
  for (let i = 0; i < PATTERNS; i++) {
    if ((patternMask & (1 << i)) !== 0) nonEmptyCount++;
  }
  if (bytes.length !== HEADER_BYTES + nonEmptyCount * PATTERN_BYTES) {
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

  const patterns: PatternData[] = [];
  let offset = HEADER_BYTES;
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
          const degree = clamp((raw & 0x7f) - 1, 0, 11);
          p.bass[s] = { degree, accent: (raw & 0x80) !== 0, chord: false };
        }
      }
      for (let s = 0; s < STEPS; s++) {
        const raw = bytes[offset++];
        if (raw !== 0) {
          const degree = clamp((raw & 0x7f) - 1, 0, 11);
          p.synth[s] = { degree, accent: false, chord: (raw & 0x80) !== 0 };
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
    chain,
    patterns,
    mixer,
    fx,
    presetId: 'custom',
  };
}
