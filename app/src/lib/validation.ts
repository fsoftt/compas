import type { VenueType } from './model';

/** Allowed venue dimensions, in steps (1 step = 22.5 in = 0.5715 m). */
export const LIMITS = {
  /** ~3.4 to 40 m */
  streetWidth: { min: 6, max: 70 },
  /** ~17 to 2000 m */
  streetLength: { min: 30, max: 3500 },
  /** ~4.6 to 100 m */
  stage: { min: 8, max: 175 },
} as const;

export type DimField = 'streetWidth' | 'streetLength' | 'stageWidth' | 'stageDepth';
export type DimError = 'required' | 'number' | 'range';

const RANGE: Record<DimField, { min: number; max: number }> = {
  streetWidth: LIMITS.streetWidth,
  streetLength: LIMITS.streetLength,
  stageWidth: LIMITS.stage,
  stageDepth: LIMITS.stage,
};

export const rangeOf = (field: DimField) => RANGE[field];

/** Returns null when valid, otherwise the kind of error. Accepts what a number input yields. */
export function validateDim(value: unknown, field: DimField): DimError | null {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return 'required';
  }
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 'number';
  const { min, max } = RANGE[field];
  return n < min || n > max ? 'range' : null;
}

/** Validates the dimension fields that apply to a venue type. */
export function validateVenueDims(
  type: VenueType,
  dims: { width: unknown; length: unknown; depth: unknown },
): Partial<Record<'width' | 'length' | 'depth', DimError>> {
  const errors: Partial<Record<'width' | 'length' | 'depth', DimError>> = {};
  if (type === 'street') {
    const w = validateDim(dims.width, 'streetWidth');
    const l = validateDim(dims.length, 'streetLength');
    if (w) errors.width = w;
    if (l) errors.length = l;
  } else if (type === 'stage') {
    const w = validateDim(dims.width, 'stageWidth');
    const d = validateDim(dims.depth, 'stageDepth');
    if (w) errors.width = w;
    if (d) errors.depth = d;
  }
  return errors;
}
