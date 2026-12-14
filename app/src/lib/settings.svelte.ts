import { detectLang, translate, type Lang } from './i18n';
import type { RotateMode } from './viewport';

export type Theme = 'dark' | 'light';
export type PageSize = 'letter' | 'a4';

function read<T extends string>(key: string, ok: T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    if (v && ok.includes(v)) return v;
  } catch {
    /* storage blocked */
  }
  return fallback;
}

class Settings {
  lang = $state<Lang>(read<Lang>('compas.lang', ['es', 'en'], detectLang(globalThis.navigator?.language)));
  theme = $state<Theme>(read<Theme>('compas.theme', ['dark', 'light'], 'dark'));

  rotateView = $state<RotateMode>(read<RotateMode>('compas.rotateView', ['auto', 'always', 'never'], 'auto'));

  pageSize = $state<PageSize>(read<PageSize>('compas.pageSize', ['letter', 'a4'], 'letter'));

  constructor() {
    this.apply();
  }
  apply() {
    document.documentElement.lang = this.lang;
    document.documentElement.dataset.theme = this.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', this.theme === 'dark' ? '#0b0a14' : '#f6f4ff');
  }
  setLang(l: Lang) {
    this.lang = l;
    localStorage.setItem('compas.lang', l);
    this.apply();
  }
  /** True when the user picked a language in settings (it is only stored on an explicit choice). */
  get langChosen(): boolean {
    try {
      return localStorage.getItem('compas.lang') !== null;
    } catch {
      return false;
    }
  }
  /** Use a language for this session without remembering it (a link's language). */
  useLang(l: Lang) {
    this.lang = l;
    this.apply();
  }
  setRotateView(m: RotateMode) {
    this.rotateView = m;
    try {
      localStorage.setItem('compas.rotateView', m);
    } catch {
      /* storage blocked */
    }
  }
  setPageSize(p: PageSize) {
    this.pageSize = p;
    try {
      localStorage.setItem('compas.pageSize', p);
    } catch {
      /* storage blocked */
    }
  }
  setTheme(t: Theme) {
    this.theme = t;
    localStorage.setItem('compas.theme', t);
    this.apply();
  }
}

export const settings = new Settings();
export const t = (key: string, params?: Record<string, string | number>) =>
  translate(settings.lang, key, params);
