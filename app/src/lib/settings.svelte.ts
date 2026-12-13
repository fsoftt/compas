import { detectLang, translate, type Lang } from './i18n';

export type Theme = 'dark' | 'light';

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
  setTheme(t: Theme) {
    this.theme = t;
    localStorage.setItem('compas.theme', t);
    this.apply();
  }
}

export const settings = new Settings();
export const t = (key: string, params?: Record<string, string | number>) =>
  translate(settings.lang, key, params);
