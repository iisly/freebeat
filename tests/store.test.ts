import { describe, expect, it } from 'vitest';
import { Store } from '../src/state/store';

describe('Store undo/redo history', () => {
  it('supports undo/redo for clearPattern and batched drag gestures', () => {
    const store = new Store();
    store.loadPreset('clear');
    expect(store.canUndo()).toBe(true);

    // Batched edit gesture: multiple steps under one checkpoint undo together
    store.checkpoint();
    store.setSynthStep(0, 0, { degree: 2, accent: false, chord: true });
    store.setSynthStep(0, 1, { degree: 2, accent: false, chord: true, tie: true });
    store.setSynthStep(0, 2, { degree: 2, accent: false, chord: true, tie: true });
    expect(store.getState().patterns[0].synth[1]?.tie).toBe(true);

    // Clear pattern is automatically undoable
    store.clearPattern(0);
    expect(store.getState().patterns[0].synth[0]).toBeNull();

    expect(store.undo()).toBe(true);
    expect(store.getState().patterns[0].synth[0]?.degree).toBe(2);
    expect(store.getState().patterns[0].synth[2]?.tie).toBe(true);

    // Undo entire drag gesture in 1 step
    expect(store.undo()).toBe(true);
    expect(store.getState().patterns[0].synth[0]).toBeNull();

    // Redo restores gesture
    expect(store.redo()).toBe(true);
    expect(store.getState().patterns[0].synth[1]?.tie).toBe(true);
  });

  it('clears orphaned tie flag when erasing the preceding step', () => {
    const store = new Store();
    store.loadPreset('clear');
    store.setSynthStep(0, 0, { degree: 4, accent: false, chord: false });
    store.setSynthStep(0, 1, { degree: 4, accent: false, chord: false, tie: true });
    expect(store.getState().patterns[0].synth[1]?.tie).toBe(true);

    store.setSynthStep(0, 0, null);
    expect(store.getState().patterns[0].synth[1]?.tie).toBeUndefined();
  });

  it('clears only the active tab scope with clearPatternScope and restores via undo', () => {
    const store = new Store();
    store.loadPreset('clear');
    store.setDrumStep(0, 'kick', 0, 2);
    store.setBassStep(0, 0, { degree: 3, accent: false, chord: false });
    store.setSynthStep(0, 0, { degree: 7, accent: false, chord: true });

    store.clearPatternScope(0, 'drums');
    expect(store.getState().patterns[0].drums.kick[0]).toBe(0);
    expect(store.getState().patterns[0].bass[0]?.degree).toBe(3);
    expect(store.getState().patterns[0].synth[0]?.degree).toBe(7);

    store.undo();
    expect(store.getState().patterns[0].drums.kick[0]).toBe(2);

    store.clearPatternScope(0, 'bass');
    expect(store.getState().patterns[0].bass[0]).toBeNull();
    expect(store.getState().patterns[0].drums.kick[0]).toBe(2);
    expect(store.getState().patterns[0].synth[0]?.degree).toBe(7);

    store.clearPatternScope(0, 'synth');
    expect(store.getState().patterns[0].synth[0]).toBeNull();
    expect(store.getState().patterns[0].drums.kick[0]).toBe(2);
  });
});
