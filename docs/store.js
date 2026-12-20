// Everything Tanko remembers, kept in this browser.
const KEY = 'tanko';
const fresh = () => ({
  version: 1,
  library: {},   // favorites: series url -> { url, title, cover, site, chapters, addedAt, readAt }
  reading: {},   // series url (or first chapter url) -> { url, title, cover, site, chapter, chapterTitle, next, prev, at }
  progress: {},  // chapter url -> { page, total, done, at }
  sites: [],     // visited sites, newest first: { url, title }
  hidden: {},    // host -> image addresses the reader should skip
  taught: {},    // host -> rule, see core/rules.js
  checked: {},   // host -> { careful } compare chapters before showing them, { keep } leave its pages alone
  modes: {},     // series url -> { layout, direction, fit, gap }
  settings: { language: 'en', layout: 'strip', direction: 'rtl', fit: 'height', gap: false },
});

function read() {
  const base = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return saved ? { ...base, ...saved, settings: { ...base.settings, ...saved.settings } } : base;
  } catch { return base; }
}

export const store = read();

// A setting that another device lacks gets its usual value.
export const complete = (state) => ({ ...state, settings: { ...fresh().settings, ...state.settings } });

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { console.error('Could not save', e); }
  dispatchEvent(new Event('tanko-saved'));
}

// Two tabs open at once: take the other tab's changes instead of overwriting them.
addEventListener('storage', (e) => { if (e.key === KEY) Object.assign(store, read()); });

// `seen`: the page was really on screen, not only its empty place.
export function setProgress(url, page, total, seen = true) {
  const old = store.progress[url];
  store.progress[url] = { page, total, done: old?.done || (seen && page >= total - 1), at: Date.now() };
  save();
}

// Left at the end? A chapter that was read once and opened again is not.
export const leftAtEnd = (p) => !!p?.done && p.page >= p.total - 1;

export const backup = () => JSON.stringify(store, null, 1);

export function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (data?.version !== 1 || typeof data.library !== 'object') throw new Error('That is not a Tanko backup.');
  Object.assign(store, fresh(), data);
  // What a backup lacks was not removed on purpose: let sync bring it back.
  localStorage.removeItem('tanko-sync');
  save();
}
