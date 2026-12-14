import { describe, expect, it } from 'vitest';
import {
  AUDIO_MAX_BYTES,
  AUDIO_WARN_BYTES,
  checkAudioFile,
  extOf,
  formatBytes,
  formatDuration,
} from './audioFile';

const f = (name: string, size = 1000, type = '') => ({ name, size, type });

describe('audio file check', () => {
  it('accepts the common formats by extension or type', () => {
    for (const n of ['a.mp3', 'a.M4A', 'a.aac', 'a.ogg', 'a.wav', 'a.flac', 'a.opus'])
      expect(checkAudioFile(f(n)).ok).toBe(true);
    expect(checkAudioFile(f('noext', 10, 'audio/mpeg'))).toMatchObject({ ok: true, mime: 'audio/mpeg' });
  });
  it('rejects other files and empty ones', () => {
    expect(checkAudioFile(f('a.pdf', 10, 'application/pdf'))).toEqual({ ok: false, reason: 'unsupported' });
    expect(checkAudioFile(f('a', 10))).toEqual({ ok: false, reason: 'unsupported' });
    expect(checkAudioFile(f('a.mp3', 0))).toEqual({ ok: false, reason: 'empty' });
  });
  it('warns above 50 MB and refuses past the hard limit', () => {
    expect(checkAudioFile(f('a.wav', AUDIO_WARN_BYTES))).toMatchObject({ ok: true, warn: false });
    expect(checkAudioFile(f('a.wav', AUDIO_WARN_BYTES + 1))).toMatchObject({ ok: true, warn: true });
    expect(checkAudioFile(f('a.wav', AUDIO_MAX_BYTES + 1))).toEqual({ ok: false, reason: 'tooBig' });
  });
  it('asks the browser whether it can play the format', () => {
    expect(checkAudioFile(f('a.flac'), () => false)).toEqual({ ok: false, reason: 'unsupported' });
    expect(checkAudioFile(f('a.flac'), (m) => m === 'audio/flac')).toMatchObject({ ok: true });
  });
  it('formats', () => {
    expect(extOf('x.tar.MP3')).toBe('mp3');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(10 * 1024 ** 3 + 100 * 1024 ** 2)).toBe('10.1 GB');
    expect(formatDuration(185.4)).toBe('3:05');
  });
});
