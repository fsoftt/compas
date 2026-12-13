import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { EditorStore } from './editorState.svelte';
import { createProject, defaultVenue, newSet } from './model';

function store() {
  const p = createProject('t', defaultVenue('stage'));
  p.sets.push(newSet('Set 2', 16), newSet('Set 3', 8));
  return new EditorStore(p);
}

describe('music in the editor store', () => {
  it('has a one-segment tempo map and labels each set with its measure', () => {
    const s = store();
    expect(s.music.segments).toHaveLength(1);
    expect(s.setMeasureLabels).toEqual(['1', '5', '7']);
  });
  it('setBpm edits the segment at the playhead and mirrors settings.tempo for the first one', () => {
    const s = store();
    s.setBpm(96);
    expect(s.music.segments[0].bpm).toBe(96);
    expect(s.project.settings.tempo).toBe(96);
    expect(s.tempo.countToSec(4)).toBeCloseTo((4 * 60) / 96, 9);
  });
  it('a later segment only changes the tempo from its measure on', () => {
    const s = store();
    s.setChange(3, { bpm: 60, beatsPerMeasure: 3 });
    expect(s.music.segments).toHaveLength(2);
    expect(s.tempo.countAtMeasure(4)).toBe(8 + 3);
    expect(s.setMeasureLabels).toEqual(['1', '5.3', '8.2']);
    s.removeChange(3);
    expect(s.music.segments).toHaveLength(1);
    s.removeChange(1); // the first segment stays
    expect(s.music.segments).toHaveLength(1);
  });
  it('offset is clamped and nudged in 10 ms steps', () => {
    const s = store();
    s.setOffset(-3);
    expect(s.music.offset).toBe(0);
    s.nudgeOffset(10);
    s.nudgeOffset(10);
    s.nudgeOffset(-10);
    expect(s.music.offset).toBeCloseTo(0.01, 6);
    expect(s.tempo.beatToSec(0)).toBeCloseTo(0.01, 6);
  });
  it('count unit changes the measure of every set but not the counts', () => {
    const s = store();
    s.setCountUnit(0.5);
    expect(s.setMeasureLabels).toEqual(['1', '3', '4']);
    expect(s.project.sets.map((x) => x.counts)).toEqual([16, 16, 8]);
  });
  it('anchoring a later set recomputes its counts and is undoable', () => {
    const s = store();
    expect(s.anchorSet(1, 9)).toBe(true); // measure 9 = beat 32
    expect(s.project.sets[1].counts).toBe(32);
    expect(s.setMeasureLabels[1]).toBe('9');
    expect(s.setMeasureLabels[2]).toBe('11'); // the next set keeps its own 8 counts
    s.undo();
    expect(s.project.sets[1].counts).toBe(16);
    expect(s.anchorSet(1, 1)).toBe(false); // before the first set ends
    expect(s.project.sets[1].counts).toBe(16);
  });
  it('anchoring the first set shifts every measure label', () => {
    const s = store();
    expect(s.anchorSet(0, 5)).toBe(true);
    expect(s.setMeasureLabels).toEqual(['5', '9', '11']);
    s.undo();
    expect(s.setMeasureLabels[0]).toBe('1');
  });
  it('the clock stays on the same count when the tempo map changes', () => {
    const s = store();
    s.curSet = 1;
    s.setBpm(200);
    expect(s.time).toBe(16);
  });
});
