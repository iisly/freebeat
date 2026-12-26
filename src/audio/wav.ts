import { getStepSwingOffsetSec, stepDurationSec } from '../music/timing';
import { STEPS, type ProjectState } from '../state/types';
import { schedulePatternStep } from './engine';
import { createMasterGraph, MASTER_NOMINAL_GAIN } from './voices';

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Encodes stereo Float32 PCM buffers into a standard 16-bit PCM RIFF/WAVE ArrayBuffer.
 */
export function encodeWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): ArrayBuffer {
  const numChannels = 2;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const frameCount = Math.min(left.length, right.length);
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = frameCount * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF chunk descriptor
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  // fmt sub-chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data sub-chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? Math.round(l * 0x8000) : Math.round(l * 0x7fff), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 0x8000) : Math.round(r * 0x7fff), true);
    offset += 4;
  }

  return buffer;
}

/**
 * Sanitizes a user-provided WAV filename and ensures a single .wav extension.
 */
export function sanitizeWavFilename(raw: string, fallback = 'freebeat'): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length > 0 ? cleaned : fallback;
  return base.toLowerCase().endsWith('.wav') ? base : `${base}.wav`;
}

/**
 * Renders the current project offline via OfflineAudioContext into a stereo 16-bit WAV Blob.
 * Chain mode renders all active bars (4 / 8 / 16); single-bar mode renders 2 bars of the active bar.
 */
export async function renderProjectToWav(
  state: ProjectState,
  sampleRate = 44100,
): Promise<Blob> {
  const sequence = state.chain
    ? Array.from({ length: state.barCount }, (_, i) => i)
    : [state.activePattern, state.activePattern];

  const stepDur = stepDurationSec(state.bpm);
  const musicDuration = sequence.length * STEPS * stepDur;
  const tailSec = 1.2;
  const totalDuration = musicDuration + tailSec;
  const totalSamples = Math.ceil(totalDuration * sampleRate);

  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
  const graph = createMasterGraph(offline, state);

  // Clean gain envelope for offline render
  graph.masterGain.gain.setValueAtTime(MASTER_NOMINAL_GAIN, 0);
  graph.masterGain.gain.setValueAtTime(MASTER_NOMINAL_GAIN, Math.max(0, totalDuration - 0.035));
  graph.masterGain.gain.linearRampToValueAtTime(0, totalDuration - 0.002);

  let barStart = 0;
  for (const patternIndex of sequence) {
    for (let step = 0; step < STEPS; step++) {
      const swingOffset = getStepSwingOffsetSec(step, state.bpm, state.swing);
      const when = barStart + step * stepDur + swingOffset;
      schedulePatternStep(offline, graph, state, patternIndex, step, when);
    }
    barStart += STEPS * stepDur;
  }

  const rendered = await offline.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const wavBuffer = encodeWav(left, right, rendered.sampleRate);

  return new Blob([wavBuffer], { type: 'audio/wav' });
}
