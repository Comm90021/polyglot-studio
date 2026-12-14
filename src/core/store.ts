import type { PackSummary } from './types';

export type RouteId = 'dashboard' | 'vocab' | 'reader' | 'exam' | 'media' | 'packs' | 'read' | 'listen' | 'talk' | 'library' | 'words' | 'grammar';

export interface AppSettings {
  theme: 'light' | 'dark';
  readerSize: number;
  aiEndpoint: string;
  aiModel: string;
  aiKey: string;
  examLevels: Record<string, string>;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  readerSize: 18,
  aiEndpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  aiModel: 'gemini-2.5-flash',
  aiKey: '',
  examLevels: {},
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem('pg_settings');
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const store = {
  packs: [] as PackSummary[],
  activePackId: localStorage.getItem('pg_active_pack') || 'ja',
  route: 'dashboard' as RouteId,
  subIntent: '' as string,
  settings: loadSettings(),

  get activePack(): PackSummary | undefined {
    return this.packs.find((p) => p.manifest.id === this.activePackId) || this.packs[0];
  },

  get examLevel(): string {
    const manifest = this.activePack?.manifest;
    return this.settings.examLevels[this.activePackId] || manifest?.default_level || '';
  },

  selectLevel(level: string) {
    this.saveSettings({ examLevels: { ...this.settings.examLevels, [this.activePackId]: level } });
  },

  setActivePack(id: string) {
    this.activePackId = id;
    localStorage.setItem('pg_active_pack', id);
    const p = this.activePack;
    if (p?.manifest.font_family) {
      document.documentElement.style.setProperty('--lang-font', p.manifest.font_family);
    }
  },

  saveSettings(next: Partial<AppSettings>) {
    this.settings = { ...this.settings, ...next };
    localStorage.setItem('pg_settings', JSON.stringify(this.settings));
    this.applyTheme();
  },

  applyTheme() {
    document.documentElement.setAttribute('data-theme', this.settings.theme);
    document.documentElement.style.setProperty('--reader-size', `${this.settings.readerSize}px`);
    const p = this.activePack;
    if (p?.manifest.font_family) {
      document.documentElement.style.setProperty('--lang-font', p.manifest.font_family);
    }
  },
};
