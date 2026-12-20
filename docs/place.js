// Where a manga was left, in words that still help when its site is gone.
import { store } from './store.js';

const CHAPTER = /\b(chapter|episode|capitolo|episodio|cap[ií]tulo|chapitre|kapitel|ch|ep|vol|volume)\b/i;
const DATE = /\s+(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d+ (?:minute|hour|day|week|month|year)s? ago).*$/i;

// duranki-chapter-6-5 -> Duranki chapter 6.5
function words(url) {
  let last = '';
  try { last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) || ''); } catch { /* no words */ }
  if (!/[a-z]{3}/i.test(last) || /^[0-9a-f-]{20,}$/i.test(last)) return '';
  const text = last.replace(/\.\w{2,5}$/, '').replace(/(\d)[-_](\d)/g, '$1.$2').replace(/[-_+]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Some sites give every page the same title. Then the list of chapters, or else the address, knows better.
const sameTitle = (s) => !s.title || s.title === s.chapterTitle || s.title === s.site;

export function chapterName(s) {
  if (/\d/.test(s.chapterTitle || '') && s.chapterTitle !== s.title) return s.chapterTitle;
  const listed = store.library[s.url]?.chapters?.find((c) => c.url === s.chapter)?.title;
  if (listed && /\d/.test(listed)) return listed.replace(DATE, '').trim() || listed;
  const spoken = words(s.chapter);
  return /\d/.test(spoken) ? spoken : s.chapterTitle || spoken || 'A chapter';
}

// The manga's own name, also to search for it on another site.
export function mangaName(s) {
  if (!sameTitle(s)) return s.title;
  const own = s.hasSeries ? words(s.url) : '';
  if (own && !CHAPTER.test(own)) return own;
  return words(s.chapter || s.url).split(CHAPTER)[0].replace(/[\s\d.]+$/, '').trim() || s.title;
}

// Is this address part of something being read?
export function known(url) {
  const { reading, library } = store;
  const is = (s) => [s.url, s.chapter, s.next, s.prev].includes(url);
  return reading[url] || library[url]
    || Object.values(reading).sort((a, b) => b.at - a.at).find(is)
    || Object.values(library).find((s) => s.chapters?.some((c) => c.url === url)) || null;
}
