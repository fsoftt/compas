export interface InstrumentPreset {
  /** Stable id, also the section id. Name comes from translation key `inst.<id>`. */
  id: string;
  prefix: string;
  color: string;
}

/** Distinct, bright section colors that read on green, asphalt and dark/light themes (dots get an outline). */
export const INSTRUMENT_PRESETS: InstrumentPreset[] = [
  { id: 'trumpet', prefix: 'T', color: '#ff5a5f' },
  { id: 'trombone', prefix: 'TB', color: '#ff9f1c' },
  { id: 'baritone', prefix: 'B', color: '#ffd23f' },
  { id: 'tuba', prefix: 'TU', color: '#b5e61d' },
  { id: 'sax', prefix: 'S', color: '#2ec4b6' },
  { id: 'clarinet', prefix: 'C', color: '#3ac8ff' },
  { id: 'flute', prefix: 'F', color: '#4d7cff' },
  { id: 'lyra', prefix: 'L', color: '#9b6bff' },
  { id: 'snare', prefix: 'R', color: '#e056fd' },
  { id: 'bass', prefix: 'BO', color: '#ff6fb5' },
  { id: 'cymbals', prefix: 'P', color: '#c9ced6' },
  { id: 'tenors', prefix: 'TI', color: '#ff7a45' },
  { id: 'guard', prefix: 'G', color: '#7bdc65' },
  { id: 'baton', prefix: 'BA', color: '#f7f7f7' },
  { id: 'drummajor', prefix: 'D', color: '#ffe08a' },
];

export const presetById = (id: string) => INSTRUMENT_PRESETS.find((p) => p.id === id);
