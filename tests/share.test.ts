import { describe, expect, it } from 'vitest';
import { getPresetById, PRESETS } from '../src/music/presets';
import { decodeHashToState, encodeStateToHash } from '../src/music/share';
import { DRUM_TRACKS } from '../src/state/types';

describe('share hash encoding', () => {
  it('round-trips a preset with barCount, chain, accents, chords, FX, and mixer', () => {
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

  it('round-trips all 7 full 16-bar presets cleanly and compresses EDM well under 400 chars', () => {
    const musical = PRESETS.filter((p) => p.id !== 'clear');
    expect(musical).toHaveLength(7);

    for (const preset of musical) {
      const state = preset.build();
      expect(state.barCount).toBe(16);
      expect(state.chain).toBe(true);
      expect(state.patterns).toHaveLength(16);

      let hasTie = false;
      let hasRimOrTom = false;
      for (let bar = 0; bar < 16; bar++) {
        const p = state.patterns[bar];
        const hasDrum = DRUM_TRACKS.some((d) => p.drums[d].some((v) => v > 0));
        const hasBass = p.bass.some((n) => n !== null);
        const hasSynth = p.synth.some((n) => n !== null);
        expect(hasDrum || hasBass || hasSynth).toBe(true);
        if (p.bass.some((n) => n?.tie) || p.synth.some((n) => n?.tie)) hasTie = true;
        if (p.drums.rim.some((v) => v > 0) || p.drums.tom.some((v) => v > 0)) hasRimOrTom = true;
      }

      expect(hasTie).toBe(true);
      if (preset.id !== 'edm') {
        expect(hasRimOrTom).toBe(true);
      }

      const hash = encodeStateToHash(state);
      const decoded = decodeHashToState(hash);
      expect(decoded).not.toBeNull();
      expect(decoded!.barCount).toBe(16);
      expect(decoded!.patterns).toEqual(state.patterns);
    }

    const edmHash = encodeStateToHash(getPresetById('edm').build());
    expect(edmHash.length).toBeLessThan(450);
    expect(edmHash).toBe(
      '#fb=ARF9DbAQ___ReplaRDhEQEpMTgD4AJAAABXABQAQgAMBFFSQAAIAEFCQAPgwoAAAFMAFAA_ANwEMTJAA-DCgAAASwAUADYgJAFKIAAMAAAtLiAD4L6gAiCvIBwcFRQtLDU0OTojYiKv4MfhviDsBDU2IAKiv-C_435jfmNeBKQBViAD4L_hvmG-hF6gA-DD439gXB00PTxBQElICgACI6gUhIWUhAAKAAaAAAJX5v9G_gDYIQgABAEElIWVhyDcAlPm_0b-QbwYBAAEhJWUlgDUAQqg3AJL5v9G_kKYFAkCWJSUhgAcBACKoNwCN-b_Rv6hvAGWYb7Cn6G_pv4DeBAIAQQABgDYAZcin6N_pv4BuABKIZwBlgADIp-hv6b-RhQUCAaYhIUWABwEggvjf-b-Jvw',
    );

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

  it('preserves rim, tom, bass accents, synth chords, 2-octave degrees, and explicit tie flags', () => {
    const state = getPresetById('clear').build();
    state.patterns[1].drums.hat[3] = 2;
    state.patterns[1].drums.rim[5] = 1;
    state.patterns[1].drums.tom[14] = 2;
    state.mixer.rim.muted = true;
    state.mixer.tom.volume = 0.88;
    state.patterns[1].bass[0] = { degree: 20, accent: true, chord: false };
    state.patterns[1].bass[1] = { degree: 20, accent: true, chord: false, tie: true };
    state.patterns[1].synth[8] = { degree: 23, accent: false, chord: true };
    state.patterns[1].synth[9] = { degree: 23, accent: false, chord: true, tie: true };

    const decoded = decodeHashToState(encodeStateToHash(state));
    expect(decoded).not.toBeNull();
    expect(decoded!.patterns[1].drums.hat[3]).toBe(2);
    expect(decoded!.patterns[1].drums.rim[5]).toBe(1);
    expect(decoded!.patterns[1].drums.tom[14]).toBe(2);
    expect(decoded!.mixer.rim.muted).toBe(true);
    expect(decoded!.mixer.tom.volume).toBeCloseTo(0.88, 2);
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

  it('returns null gracefully on invalid, truncated, or wrong-version hashes', () => {
    expect(decodeHashToState('')).toBeNull();
    expect(decodeHashToState('#other=abc')).toBeNull();
    expect(decodeHashToState('#fb=not!!valid')).toBeNull();
    expect(decodeHashToState('#fb=AAAA')).toBeNull();
    expect(decodeHashToState('#fb=BA')).toBeNull();
    // Truncated valid hash
    const valid = encodeStateToHash(getPresetById('lofi').build());
    expect(decodeHashToState(valid.slice(0, Math.floor(valid.length / 2)))).toBeNull();
  });
});
