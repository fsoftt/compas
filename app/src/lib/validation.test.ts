import { describe, expect, it } from 'vitest';
import { LIMITS, validateDim, validateVenueDims } from './validation';

describe('validateDim', () => {
  it('requires a value', () => {
    expect(validateDim(null, 'streetWidth')).toBe('required');
    expect(validateDim(undefined, 'streetWidth')).toBe('required');
    expect(validateDim('  ', 'stageWidth')).toBe('required');
  });
  it('rejects non numeric values', () => {
    expect(validateDim('abc', 'streetLength')).toBe('number');
    expect(validateDim(NaN, 'streetLength')).toBe('number');
    expect(validateDim(Infinity, 'streetLength')).toBe('number');
  });
  it('enforces inclusive ranges', () => {
    const { min, max } = LIMITS.streetWidth;
    expect(validateDim(min, 'streetWidth')).toBeNull();
    expect(validateDim(max, 'streetWidth')).toBeNull();
    expect(validateDim(min - 1, 'streetWidth')).toBe('range');
    expect(validateDim(max + 1, 'streetWidth')).toBe('range');
    expect(validateDim(LIMITS.streetLength.max + 1, 'streetLength')).toBe('range');
    expect(validateDim(LIMITS.stage.min - 1, 'stageDepth')).toBe('range');
    expect(validateDim('48', 'stageWidth')).toBeNull();
  });
});

describe('validateVenueDims', () => {
  it('accepts the defaults', () => {
    expect(validateVenueDims('street', { width: 16, length: 400, depth: 32 })).toEqual({});
    expect(validateVenueDims('stage', { width: 48, length: 400, depth: 32 })).toEqual({});
  });
  it('ignores fields of other venues', () => {
    expect(validateVenueDims('field', { width: null, length: null, depth: null })).toEqual({});
    expect(validateVenueDims('street', { width: 16, length: 400, depth: null })).toEqual({});
  });
  it('reports per field', () => {
    expect(validateVenueDims('street', { width: 1, length: null, depth: 32 })).toEqual({
      width: 'range',
      length: 'required',
    });
    expect(validateVenueDims('stage', { width: 48, length: 0, depth: 1000 })).toEqual({ depth: 'range' });
  });
});
