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

describe('anchors persist (a director expects "set 4 starts at measure 41" to stay true)', () => {
  /** 5 sets anchored at measures 1, 9, 17, 41, 49 with a tempo change at 41. */
  function anchored() {
    const p = createProject('t', defaultVenue('stage'));
    for (let i = 2; i <= 5; i++) p.sets.push(newSet(`Set ${i}`, 16));
    const s = new EditorStore(p);
    s.setChange(41, { bpm: 96, beatsPerMeasure: 3 });
    s.setChange(49, { bpm: 96, beatsPerMeasure: 4 });
    for (const [i, m] of [
      [1, 9],
      [2, 17],
      [3, 41],
      [4, 49],
    ]) {
      s.curSet = i;
      expect(s.anchorSet(i, m)).toBe(true);
    }
    return s;
  }
  const labels = (s: EditorStore) => s.setMeasureLabels;
  it('anchored sets keep their measure when the tempo map changes', () => {
    const s = anchored();
    expect(labels(s)).toEqual(['1', '9', '17', '41', '49']);
    expect(s.project.sets.map((x) => x.counts)).toEqual([16, 32, 32, 96, 24]);
    s.setChange(41, { bpm: 96, beatsPerMeasure: 5 }); // meter change before set 5
    expect(labels(s)).toEqual(['1', '9', '17', '41', '49']);
    expect(s.project.sets[4].counts).toBe(40); // 8 measures of 5 beats
    s.setCountUnit(0.5);
    expect(labels(s)).toEqual(['1', '9', '17', '41', '49']);
    expect(s.project.sets[1].counts).toBe(64);
    expect(s.anchorBroken.some(Boolean)).toBe(false);
  });
  it('earlier counts, holds and the first start measure feed into later anchors', () => {
    const s = anchored();
    s.curSet = 1;
    s.setHold(4); // set 2 now holds 4 counts before moving to set 3
    expect(labels(s)).toEqual(['1', '9', '17', '41', '49']);
    expect(s.project.sets[2].counts).toBe(28);
    s.curSet = 0;
    expect(s.anchorSet(0, 3)).toBe(true); // the whole show starts at measure 3
    expect(labels(s)).toEqual(['3', '9', '17', '41', '49']);
    expect(s.project.sets[1].counts).toBe(24);
  });
  it('typing counts releases the anchor; undo brings it back', () => {
    const s = anchored();
    s.curSet = 3;
    s.setCounts(20);
    expect(s.project.sets[3].anchorMeasure).toBeUndefined();
    s.setBpm(60, 1);
    expect(s.project.sets[3].counts).toBe(20);
    s.undo();
    expect(s.project.sets[3].anchorMeasure).toBe(41);
    expect(labels(s)[3]).toBe('41');
  });
  it('an anchor that cannot be reached is kept and flagged, counts untouched', () => {
    const s = anchored();
    s.curSet = 1;
    s.setCounts(200); // set 2 ends at count 216: measure 17 (count 64) is already behind
    expect(s.project.sets[2].anchorMeasure).toBe(17);
    expect(s.anchorBroken[2]).toBe(true);
    expect(s.project.sets[2].counts).toBe(32);
    s.undo();
    expect(s.anchorBroken[2]).toBe(false);
    expect(labels(s)[2]).toBe('17');
  });
  it('releasing keeps the counts; a duplicate does not inherit the anchor', () => {
    const s = anchored();
    s.curSet = 2;
    s.releaseAnchor(2);
    expect(s.project.sets[2].anchorMeasure).toBeUndefined();
    s.setBpm(60, 1);
    expect(s.project.sets[2].counts).toBe(32);
    s.curSet = 3;
    s.duplicateSet('copy');
    expect(s.project.sets[4].anchorMeasure).toBeUndefined();
    expect(s.project.sets[3].anchorMeasure).toBe(41);
  });
});

describe('3D facing in the editor store', () => {
  function withPerformers() {
    const s = store();
    s.addPerformers('trumpet', 2, {});
    return s;
  }
  it('sets, undoes and redoes the facing of the selection into the current set', () => {
    const s = withPerformers();
    const [a, b] = s.project.performers.map((p) => p.id);
    s.curSet = 1;
    s.setFacing([a, b], 'front');
    expect(s.set.positions[a].facing).toBe('front');
    expect(s.set.positions[b].facing).toBe('front');
    s.setFacing([a], undefined); // back to automatic
    expect(s.set.positions[a].facing).toBeUndefined();
    expect(s.set.positions[b].facing).toBe('front');
    s.undo();
    expect(s.set.positions[a].facing).toBe('front');
    s.undo();
    expect(s.set.positions[a].facing).toBeUndefined();
    expect(s.set.positions[b].facing).toBeUndefined();
    s.redo();
    expect(s.set.positions[b].facing).toBe('front');
  });
  it('the first set has no incoming move, so no facing', () => {
    const s = withPerformers();
    const [a] = s.project.performers.map((p) => p.id);
    s.curSet = 0;
    s.setFacing([a], 'back');
    expect(s.set.positions[a].facing).toBeUndefined();
  });
  it('setting the same facing again is not an undo step', () => {
    const s = withPerformers();
    const [a] = s.project.performers.map((p) => p.id);
    s.curSet = 1;
    s.setFacing([a], 'back');
    s.setFacing([a], 'back');
    s.undo();
    expect(s.set.positions[a].facing).toBeUndefined();
  });
  it('automatic facing is a project setting, on by default', () => {
    const s = store();
    expect(s.project.settings.autoFacing).toBe(true);
    s.setSetting('autoFacing', false);
    expect(s.project.settings.autoFacing).toBe(false);
  });
});
