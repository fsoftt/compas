import { presetById } from './presets';
import type { NameOf } from './bands';

/** Display name of an instrument id: the translated preset name, or the id itself for custom ones. */
export const makeNameOf =
  (t: (key: string) => string): NameOf =>
  (id) =>
    presetById(id) ? t(`inst.${id}`) : id;
