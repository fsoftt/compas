/** Which files we accept as audio, and how big is too big. Pure, so it is easy to test. */

export const AUDIO_WARN_BYTES = 50 * 1024 * 1024;
export const AUDIO_MAX_BYTES = 500 * 1024 * 1024;

/** Extension -> MIME type used to ask the browser whether it can play the format. */
export const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  wav: 'audio/wav',
  wave: 'audio/wav',
  flac: 'audio/flac',
  weba: 'audio/webm',
  webm: 'audio/webm',
};

/** The `accept` attribute of the file picker. */
export const AUDIO_ACCEPT = ['audio/*', ...Object.keys(AUDIO_TYPES).map((e) => `.${e}`)].join(',');

export type AudioCheck =
  { ok: true; mime: string; warn: boolean } | { ok: false; reason: 'empty' | 'unsupported' | 'tooBig' };

export function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Classify a picked file. `canPlay` asks the browser about a MIME type (HTMLMediaElement.canPlayType);
 * omit it in tests. `warn` is set above 50 MB: allowed, but the UI tells the user.
 */
export function checkAudioFile(
  file: { name: string; type: string; size: number },
  canPlay?: (mime: string) => boolean,
): AudioCheck {
  if (file.size <= 0) return { ok: false, reason: 'empty' };
  if (file.size > AUDIO_MAX_BYTES) return { ok: false, reason: 'tooBig' };
  const ext = extOf(file.name);
  const known = AUDIO_TYPES[ext];
  const declared = file.type.startsWith('audio/') ? file.type : '';
  const mime = declared || known;
  if (!mime) return { ok: false, reason: 'unsupported' };
  if (canPlay && !canPlay(known ?? mime) && !canPlay(mime)) return { ok: false, reason: 'unsupported' };
  return { ok: true, mime, warn: file.size > AUDIO_WARN_BYTES };
}

export const formatBytes = (n: number): string =>
  n >= 1024 ** 3
    ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : n >= 1024 * 1024
      ? `${(n / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
