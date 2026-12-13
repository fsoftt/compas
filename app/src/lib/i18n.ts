import { es } from './locales/es';
import { en } from './locales/en';

export type Lang = 'es' | 'en';
export type Dict = Record<string, string>;
export const dictionaries: Record<Lang, Dict> = { es, en };

export function detectLang(nav: string | undefined = globalThis.navigator?.language): Lang {
  return nav?.toLowerCase().startsWith('en') ? 'en' : 'es';
}

/** Translate with fallback: lang -> es -> key. Supports {name} params. */
export function translate(lang: Lang, key: string, params?: Record<string, string | number>): string {
  let s = dictionaries[lang][key] ?? dictionaries.es[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
