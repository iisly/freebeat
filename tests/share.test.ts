import { describe, expect, it } from 'vitest';
import { getPresetById, PRESETS } from '../src/music/presets';
import { decodeHashToState, encodeStateToHash } from '../src/music/share';
import { DRUM_TRACKS } from '../src/state/types';

describe('share hash encoding', () => {
  it('round-trips a preset with barCount, chain, accents, chords, FX, and mixer (v2)', () => {
    const original = getPresetById('lofi').build();
    expect(original.chain).toBe(true);
    expect(original.barCount).toBe(16);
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
    expect(decoded!.barCount).toBe(16);
    expect(decoded!.activePattern).toBe(original.activePattern);
    expect(decoded!.chain).toBe(true);
    expect(decoded!.mixer.clap.muted).toBe(true);
    expect(decoded!.mixer.kick.volume).toBeCloseTo(0.85, 2);
    expect(decoded!.fx.filter).toBeCloseTo(original.fx.filter, 2);
    expect(decoded!.fx.delay).toBeCloseTo(original.fx.delay, 2);
    expect(decoded!.fx.reverb).toBeCloseTo(original.fx.reverb, 2);
    expect(decoded!.patterns).toEqual(original.patterns);
  });

  it('has full 16-bar non-empty arrangements for all 6 musical presets and 4-bar clear', () => {
    const musical = PRESETS.filter((p) => p.id !== 'clear');
    expect(musical).toHaveLength(6);

    for (const preset of musical) {
      const state = preset.build();
      expect(state.barCount).toBe(16);
      expect(state.chain).toBe(true);
      expect(state.patterns).toHaveLength(16);

      for (let bar = 0; bar < 16; bar++) {
        const p = state.patterns[bar];
        const hasDrum = DRUM_TRACKS.some((d) => p.drums[d].some((v) => v > 0));
        const hasBass = p.bass.some((n) => n !== null);
        const hasSynth = p.synth.some((n) => n !== null);
        expect(hasDrum || hasBass || hasSynth).toBe(true);
      }

      const decoded = decodeHashToState(encodeStateToHash(state));
      expect(decoded).not.toBeNull();
      expect(decoded!.barCount).toBe(16);
      expect(decoded!.patterns).toEqual(state.patterns);
    }

    const clear = getPresetById('clear').build();
    expect(clear.barCount).toBe(4);
    expect(clear.chain).toBe(true);
  });

  it('round-trips 8-bar and 16-bar projects including bar 16 notes', () => {
    const state = getPresetById('clear').build();
    state.barCount = 16;
    state.activePattern = 12;
    state.patterns[7].drums.kick[0] = 2;
    state.patterns[15].bass[4] = { degree: 3, accent: true, chord: false };
    state.patterns[15].synth[12] = { degree: 6, accent: false, chord: true };

    const decoded = decodeHashToState(encodeStateToHash(state));
    expect(decoded).not.toBeNull();
    expect(decoded!.barCount).toBe(16);
    expect(decoded!.activePattern).toBe(12);
    expect(decoded!.patterns[7].drums.kick[0]).toBe(2);
    expect(decoded!.patterns[15].bass[4]).toEqual({ degree: 3, accent: true, chord: false });
    expect(decoded!.patterns[15].synth[12]).toEqual({ degree: 6, accent: false, chord: true });
    expect(decoded!.patterns).toHaveLength(16);

    state.barCount = 8;
    state.activePattern = 6;
    const decoded8 = decodeHashToState(encodeStateToHash(state));
    expect(decoded8!.barCount).toBe(8);
    expect(decoded8!.activePattern).toBe(6);
  });

  it('decodes legacy v1 hashes (backward compatible, 4 bars padded to 16)', () => {
    const wishIntroV1 =
      '#fb=AX0AO_TgPVxaTjhESE4AAAAAAAAAAAAAAAAAAAAAigAAAAAACgAAAAAABQAAAIIAAAAAAAAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAiQAAAAAACQAAAAAABAAAAAkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhwAAAAAABwAAAAAAAgAAAAcAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAggAAAAAAAAAAAAAAAAAAAAIAAwAGAAkAAAAAAAAAAwA';
    const decoded = decodeHashToState(wishIntroV1);
    expect(decoded).not.toBeNull();
    expect(decoded!.bpm).toBe(125);
    expect(decoded!.barCount).toBe(4);
    expect(decoded!.chain).toBe(true);
    expect(decoded!.root).toBe(11);
    expect(decoded!.scale).toBe('chromatic');
    expect(decoded!.patterns).toHaveLength(16);
    expect(decoded!.patterns[0].synth[0]).toEqual({ degree: 1, accent: false, chord: true });
  });

  it('preserves bass accents, synth chords, 2-octave degrees, and explicit tie flags accurately', () => {
    const state = getPresetById('clear').build();
    state.patterns[1].drums.hat[3] = 2;
    state.patterns[1].bass[0] = { degree: 20, accent: true, chord: false };
    state.patterns[1].bass[1] = { degree: 20, accent: true, chord: false, tie: true };
    state.patterns[1].synth[8] = { degree: 23, accent: false, chord: true };
    state.patterns[1].synth[9] = { degree: 23, accent: false, chord: true, tie: true };

    const decoded = decodeHashToState(encodeStateToHash(state));
    expect(decoded).not.toBeNull();
    expect(decoded!.patterns[1].drums.hat[3]).toBe(2);
    expect(decoded!.patterns[1].bass[0]).toEqual({ degree: 20, accent: true, chord: false });
    expect(decoded!.patterns[1].bass[1]).toEqual({
      degree: 20,
      accent: true,
      chord: false,
      tie: true,
    });
    expect(decoded!.patterns[1].synth[8]).toEqual({ degree: 23, accent: false, chord: true });
    expect(decoded!.patterns[1].synth[9]).toEqual({
      degree: 23,
      accent: false,
      chord: true,
      tie: true,
    });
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

  it('returns null gracefully on invalid hashes', () => {
    expect(decodeHashToState('')).toBeNull();
    expect(decodeHashToState('#other=abc')).toBeNull();
    expect(decodeHashToState('#fb=not!!valid')).toBeNull();
    expect(decodeHashToState('#fb=AAAA')).toBeNull();
  });
});
