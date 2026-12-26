import { describe, expect, it } from 'vitest';
import { encodeWav, sanitizeWavFilename } from '../src/audio/wav';

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

describe('wav encoder', () => {
  it('writes valid 44-byte RIFF/WAVE PCM 16-bit stereo header and clamps samples', () => {
    const left = new Float32Array([0, 0.5, 2.0, -2.0]);
    const right = new Float32Array([0, -0.5, 1.0, -1.0]);
    const sampleRate = 44100;

    const buf = encodeWav(left, right, sampleRate);
    const view = new DataView(buf);

    expect(buf.byteLength).toBe(44 + 4 * 4);
    expect(readAscii(view, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 16);
    expect(readAscii(view, 8, 4)).toBe('WAVE');
    expect(readAscii(view, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2); // Stereo
    expect(view.getUint32(24, true)).toBe(sampleRate);
    expect(view.getUint32(28, true)).toBe(sampleRate * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(readAscii(view, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(16);

    // Frame 0: silence
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(0);
    // Frame 2: +2.0 clamped to +32767
    expect(view.getInt16(52, true)).toBe(32767);
    expect(view.getInt16(54, true)).toBe(32767);
    // Frame 3: -2.0 clamped to -32768
    expect(view.getInt16(56, true)).toBe(-32768);
    expect(view.getInt16(58, true)).toBe(-32768);
  });

  it('sanitizes WAV filenames and ensures .wav extension', () => {
    expect(sanitizeWavFilename('my-beat')).toBe('my-beat.wav');
    expect(sanitizeWavFilename('wish.WAV')).toBe('wish.WAV');
    expect(sanitizeWavFilename('  bad/name:*?  ')).toBe('bad-name---.wav');
    expect(sanitizeWavFilename('   ', 'freebeat-120bpm')).toBe('freebeat-120bpm.wav');
  });
});
