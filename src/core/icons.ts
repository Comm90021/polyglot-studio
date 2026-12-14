import { esc } from './ui';

const symbols = {
  grammar: '<path d="M3 6h18M12 3v3M6 6c1.5 8 8 13 15 15M18 6C16.5 14 10 19 3 21"/>',
  chat: '<path d="M20 11a7 7 0 0 0-7-7H9a7 7 0 0 0-7 7 7 7 0 0 0 3 5.8L4 21l5-3h4a7 7 0 0 0 7-7Z"/><path d="M7 10h8m-8 3h5"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
  tray: '<path d="M3 4h7l2 3h9v13H3zM8 11h8m-8 4h5"/>',
  home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  cards: '<path d="M8 5 18 3a2 2 0 0 1 2 1.5l2 11-2 .5"/><rect x="2" y="7" width="15" height="14" rx="2"/><path d="m6.6 17 2.9-6 2.9 6m-4.8-2h3.8"/>',
  book: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
  headphones: '<path d="M3 16v-4a9 9 0 1 1 18 0v4"/><rect x="3" y="12" width="4.5" height="8" rx="2"/><rect x="16.5" y="12" width="4.5" height="8" rx="2"/>',
  file: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1" fill="var(--surface)"/><path d="M9 11h6m-6 4h4"/>',
  news: '<path d="M5 20a2 2 0 0 0 2-2V4h15v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h4m4 0h7m-7 4h7m-7 4h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m10 2-.7 2.3-2.2 1.3-2.4-.5-2.1 3.7 1.7 1.9v2.6l-1.7 1.9 2.1 3.7 2.4-.5 2.2 1.3L10 22h4l.7-2.3 2.2-1.3 2.4.5 2.1-3.7-1.7-1.9v-2.6l1.7-1.9-2.1-3.7-2.4.5-2.2-1.3L14 2Z"/>',
  shuffle: '<path d="M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2q2 0 4-3m6-7q1-2 3-2h3m-3-3 3 3-3 3"/>',
  refresh: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4 0v5l3 2"/>',
  wrong: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  star: '<path d="m12 2 3 6.5 7 1-5 5 .9 7L12 18l-6 3.5 1-7-5-5 7-1Z"/>',
  moon: '<path d="M20.8 14.3A9 9 0 0 1 9.7 3.2a9.1 9.1 0 1 0 11.1 11.1Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  play: '<path d="M6 4v16l14-8Z" fill="currentColor"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
};

export type Icon = keyof typeof symbols;
export function icon(name: Icon): string {
  return `<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[name]}</svg>`;
}

export function levelTabs(levels: string[], selected: string): string {
  if (levels.length < 2) return '';
  return `<div class="level-tabs" role="group" aria-label="Cấp độ thi">${levels.map(l =>
    `<button data-level="${esc(l)}" aria-pressed="${selected === l}">${esc(l)}</button>`
  ).join('')}</div>`;
}
