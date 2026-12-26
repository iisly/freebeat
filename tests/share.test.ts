import { describe, expect, it } from 'vitest';
import { getPresetById } from '../src/music/presets';
import { decodeHashToState, encodeStateToHash } from '../src/music/share';

describe('share hash encoding', () => {
  it('round-trips a full 4-pattern preset with accents, chords, FX, and mixer', () => {
    const original = getPresetById('lofi').build();
    original.chain = true;
    original.activePattern = 2;
    original.mixer.clap.muted = true;
    original.mixer.kick.volume = 0.85;

    const hash = encodeStateToHash(original);
    expect(hash.startsWith('#fb=')).toBe(true);

    const decoded = decodeHashToState(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.bpm).toBe(original.bpm);
    expect(decoded!.swing).toBe(original.swing);
    expect(decoded!.root).toBe(original.root);
    expect(decoded!.scale).toBe(original.scale);
    expect(decoded!.activePattern).toBe(original.activePattern);
    expect(decoded!.chain).toBe(true);
    expect(decoded!.mixer.clap.muted).toBe(true);
    expect(decoded!.mixer.kick.volume).toBeCloseTo(0.85, 2);
    expect(decoded!.fx.filter).toBeCloseTo(original.fx.filter, 2);
    expect(decoded!.fx.delay).toBeCloseTo(original.fx.delay, 2);
    expect(decoded!.fx.reverb).toBeCloseTo(original.fx.reverb, 2);
    expect(decoded!.patterns).toEqual(original.patterns);
  });

  it('compactly encodes sparse/empty projects', () => {
    const clear = getPresetById('clear').build();
    const clearHash = encodeStateToHash(clear);
    const fullHash = encodeStateToHash(getPresetById('house').build());
    expect(clearHash.length).toBeLessThan(fullHash.length);

    const decoded = decodeHashToState(clearHash);
    expect(decoded).not.toBeNull();
    expect(decoded!.patterns).toEqual(clear.patterns);
  });

  it('preserves bass accents and synth chords accurately', () => {
    const state = getPresetById('clear').build();
    state.patterns[1].drums.hat[3] = 2;
    state.patterns[1].bass[0] = { degree: 5, accent: true, chord: false };
    state.patterns[1].synth[8] = { degree: 7, accent: false, chord: true };

    const decoded = decodeHashToState(encodeStateToHash(state));
    expect(decoded).not.toBeNull();
    expect(decoded!.patterns[1].drums.hat[3]).toBe(2);
    expect(decoded!.patterns[1].bass[0]).toEqual({ degree: 5, accent: true, chord: false });
    expect(decoded!.patterns[1].synth[8]).toEqual({ degree: 7, accent: false, chord: true });
  });

  it('returns null gracefully on invalid hashes', () => {
    expect(decodeHashToState('')).toBeNull();
    expect(decodeHashToState('#other=abc')).toBeNull();
    expect(decodeHashToState('#fb=not!!valid')).toBeNull();
    expect(decodeHashToState('#fb=AAAA')).toBeNull();
  });
});
