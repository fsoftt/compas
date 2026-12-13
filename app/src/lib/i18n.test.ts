import { describe, expect, it } from 'vitest';
import { detectLang, dictionaries, translate } from './i18n';

describe('i18n', () => {
  it('detects language', () => {
    expect(detectLang('en-US')).toBe('en');
    expect(detectLang('es-CO')).toBe('es');
    expect(detectLang('fr-FR')).toBe('es');
    expect(detectLang(undefined)).toBe('es');
  });
  it('translates and interpolates', () => {
    expect(translate('en', 'home.title')).toBe('My drills');
    expect(translate('es', 'project.deleteConfirm', { name: 'X' })).toContain('"X"');
  });
  it('falls back to es then key', () => {
    dictionaries.es['only.es'] = 'solo es';
    expect(translate('en', 'only.es')).toBe('solo es');
    expect(translate('en', 'missing.key')).toBe('missing.key');
    delete dictionaries.es['only.es'];
  });
  it('both dictionaries have the same keys', () => {
    expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries.es).sort());
  });
});
