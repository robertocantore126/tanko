// Turns the HTML of a reading site into { pages, chapters, cards, ... }.
// Pure functions over a parsed document: no network and no UI.

import { taughtKind } from './rules.js';
import { dataPages } from './data.js';
import { policyOf } from './asking.js';
import { isBig, isSmall, samples } from './check.js';

const IMG_EXT = /\.(jpe?g|png|webp|avif|gif|bmp)(?=$|[?#&])/i;
const CHAPTER = /(?:chapter|chapitre|capitolo|cap[ií]tulo|kapitel|chap|episode|episodio|ep|ch|cap|issue)s?[\s._:#/-]*(\d+(?:[.-]\d{1,2}(?!\d))?)/i;
const CHAPTER_WORD = new RegExp(`(?:^|[^a-z])${CHAPTER.source}`, 'i');
const JUNK = /logo|icon|avatar|banner|advert|(?:^|[^a-z])ads?(?:[^a-z]|$)|sponsor|profile|emoji|sprite|loading|loader|placeholder|spacer|tracking|badge|button|social|captcha|gravatar|flag/i;
const THUMB = /cover|thumb|poster/i;
const CHROME = /sidebar|related|recommend|comment|footer|header|navbar|menu|widget|popular|trending|share/i;
const CONTENT = /reader|reading|viewer|page-?break|chapter|comic|manga|webtoon|\bpages?\b|strip|episode|\bcontent\b|entry/i;
const NEXT = /^\W*(?:the |go to )?(next|successiv[oa]|avanti|siguiente|suivant|weiter|pr[oó]xim[oa]|newer)\b/i;
const PREV = /^\W*(?:the |go to )?(prev|previous|precedente|indietro|anterior|pr[eé]c[eé]dent|zur[uü]ck|older)\b/i;

const LAZY = ['data-tanko-src', 'data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-url', 'data-cfsrc',
  'data-image', 'data-full', 'data-echo', 'data-large', 'data-orig-file'];

const tidy = (s) => (s || '').replace(/\s+/g, ' ').trim();
const marks = (el) => `${el.getAttribute?.('class') || ''} ${el.id || ''}`;

export function parse(html, url) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let base = url;
  try { base = new URL(doc.querySelector('base[href]')?.getAttribute('href') || '', url).href; } catch { /* keep url */ }
  return { doc, url, base, policy: policies({ doc, base }) };
}

function abs(value, base) {
  const v = (value || '').trim();
  if (!v || /^(data|blob|javascript|mailto|about):/i.test(v) || v.startsWith('#')) return null;
  try {
    const u = new URL(v, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    return u.href;
  } catch { return null; }
}

function bestOfSrcset(set, base) {
  let best = null;
  for (const m of (set || '').matchAll(/(\S+)(?:\s+([\d.]+)[wx])?\s*(?:,\s+|,?$)/g)) {
    const size = Number(m[2] || 1);
    const url = abs(m[1].replace(/,$/, ''), base);
    if (url && (!best || size > best.size)) best = { url, size };
  }
  return best?.url;
}

export function imageUrl(img, base) {
  for (const a of LAZY) {
    const u = abs(img.getAttribute(a), base);
    if (u) return u;
  }
  const set = img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset') || img.getAttribute('srcset');
  return bestOfSrcset(set, base) || abs(img.getAttribute('src'), base);
}

function sizeOf(img) {
  const real = /^(\d+)x(\d+)$/.exec(img.getAttribute('data-tanko-size') || '');
  if (real) return [Number(real[1]), Number(real[2])];
  const n = (a) => (/^\d+(px)?$/.test(img.getAttribute(a) || '') ? parseInt(img.getAttribute(a), 10) : 0);
  return [n('width'), n('height')];
}

// "/chapter-5/3" and "/chapter-5?page=4" are the same chapter; "/chapter-6" is not.
export function chapterBase(href) {
  const u = new URL(href);
  for (const k of ['page', 'p', 'pg']) u.searchParams.delete(k);
  let p = u.pathname.replace(/\/+$/, '').replace(/\.html?$/i, '');
  const m = /^(.*?)[/_-](?:p(?:ages?)?[/_-]?)?\d{1,3}$/i.exec(p);
  if (m && CHAPTER_WORD.test(m[1])) p = m[1];
  return u.host + p + u.search;
}

export function isChapterUrl(href) {
  const u = new URL(href);
  return CHAPTER_WORD.test(decodeURIComponent(u.pathname + u.search)) ||
    /\/(read|reader|viewer|leggi|leer|lecture)\//i.test(u.pathname);
}

const dirOf = (href) => href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
const fileOf = (href) => href.replace(/[?#].*$/, '').split('/').pop();

function signature(el, depth = 3) {
  const parts = [];
  for (let e = el; e && depth >= 0 && e.tagName !== 'BODY'; e = e.parentElement, depth--) {
    parts.push(`${e.tagName}.${(e.getAttribute('class') || '').replace(/[\d_-]*\d+/g, '').replace(/lazy\w*|loaded|active|first|last/gi, '').trim()}`);
  }
  return parts.join('<');
}

function ancestors(el, max = 8) {
  const list = [];
  for (let e = el.parentElement; e && list.length < max && e.tagName !== 'BODY'; e = e.parentElement) list.push(e);
  return list;
}

// What the page lets image servers know: said once for the page, or on each image.
function policies({ doc, base }) {
  const whole = [...doc.querySelectorAll('meta[name="referrer" i]')].map((m) => policyOf(m.content)).filter(Boolean).at(-1) || '';
  const hosts = new Map();
  const of = (img) => policyOf(img?.getAttribute('referrerpolicy')) || whole;
  for (const img of doc.images) {
    const src = imageUrl(img, base);
    if (src && of(img)) hosts.set(new URL(src).host, of(img));
  }
  return { whole, of, at: (src) => hosts.get(new URL(src).host) || whole };
}

// Image groups: images that sit in the same kind of place on the page.
function imageGroups({ doc, url, base, policy }, sizes, nexts) {
  const here = chapterBase(url);
  const seen = new Set();
  const groups = new Map();
  let order = 0;
  for (const img of doc.images) {
    const src = imageUrl(img, base);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    const up = ancestors(img);
    let [w, h] = sizes.get(src) || sizeOf(img);
    if (w <= 2 || h <= 2) w = h = 0;
    const own = `${marks(img)} ${fileOf(src)} ${img.alt || ''}`;
    let score = 1;
    let doubt = 0; // reasons that a real, large size outweighs
    if (JUNK.test(own)) doubt -= 5;
    if (THUMB.test(own)) doubt -= 2;
    if (up.some((e) => /^(HEADER|NAV|FOOTER|ASIDE)$/.test(e.tagName) || CHROME.test(marks(e)))) score -= 5;
    if (CONTENT.test(marks(img)) || up.slice(0, 5).some((e) => CONTENT.test(marks(e)))) score += 2;
    if (/\bpage\b|\bpagina\b|^\s*\d+\s*$/i.test(`${img.alt} ${img.title}`)) score += 1;
    if (/\d+\.\w+$/.test(fileOf(src))) score += 1;
    const link = img.closest('a[href]');
    const to = link && abs(link.getAttribute('href'), base);
    let away = null;
    if (to && !IMG_EXT.test(to)) {
      if (nexts.includes(to)) score += 4;
      else if (chapterBase(to) === here) score += 2;
      else if (new URL(to).host !== new URL(url).host) score -= 4;
      else if (!to.startsWith(url.replace(/[?#].*$/, '')) || new URL(url).pathname === '/') { doubt -= 3; away = to; }
    }
    const key = signature(img);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ src, w, h, score, doubt, away, to, alt: tidy(img.alt), policy: policy.of(img), order: order++ });
  }
  return [...groups].map(([key, items]) => Object.assign(items, { key }));
}


function domPages(page, groups) {
  let best = null;
  for (const all of groups) {
    const items = all.filter((i) => !isSmall(i.w, i.h));
    if (!items.length || all.length - items.length > items.length) continue;
    // Pictures that each lead somewhere else are covers, however large.
    if (items.length >= 3 && new Set(items.map((i) => i.away).filter(Boolean)).size > items.length * 0.5) continue;
    const known = items.filter((i) => i.w).sort((a, b) => a.w * a.h - b.w * b.h);
    const mid = known[known.length >> 1];
    const big = !!mid && isBig(mid.w, mid.h);
    for (const i of items) i.total = i.score + (big ? 4 : i.doubt);
    const keep = items.filter((i) => i.total > 0);
    // Pages fill the screen: one large image outweighs several small promotions.
    const weight = (i) => (i.w || mid ? Math.min(1.5, Math.max(0.15, ((i.w || mid.w) * (i.h || mid.h)) / 500000)) : 0.6);
    const total = keep.reduce((n, i) => n + i.total * weight(i), 0);
    if (keep.length && (!best || total > best.total)) best = { total, items: keep, big };
  }
  if (!best) return { items: [], big: 0 };
  // Odd pages out (a double spread in its own wrapper) still belong.
  const dirs = new Set(best.items.map((i) => dirOf(i.src)));
  const items = [...best.items];
  for (const i of groups.flat()) {
    if (!items.includes(i) && !i.away && i.score >= 2 && i.doubt === 0 && (i.w ? !isSmall(i.w, i.h) : i.score >= 4) && dirs.has(dirOf(i.src))) items.push(i);
  }
  return { items: items.sort((a, b) => a.order - b.order), big: best.big ? best.items.length : 0 };
}

// A few images from each group whose size would settle what the group is.
function sizesWanted(groups) {
  return groups.filter((g) => g.some((i) => i.score > -3))
    .map((g) => ({ g, n: g.reduce((n, i) => n + Math.max(0, i.score), 0) })).sort((a, b) => b.n - a.n).slice(0, 12)
    .flatMap(({ g }) => [...new Set([g[0], g[g.length >> 1], g.at(-1), ...(g.length <= 12 ? g : [])])])
    .filter((i) => !i.w).map(({ src, policy }) => ({ src, policy }));
}

function scriptGroups({ doc, base }) {
  const groups = new Map();
  for (const s of doc.scripts) {
    if (s.src || /ld\+json/i.test(s.type)) continue;
    const text = s.textContent.replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\+\//g, '/').replace(/\\+"/g, '"');
    if (text.length > 6e6) continue;
    for (const m of text.matchAll(/["'`]((?:https?:)?\/[^"'`\s<>\\]+?\.(?:jpe?g|png|webp|avif|gif)(?:\?[^"'`\s<>\\]*)?)["'`]/gi)) {
      const src = abs(m[1], base);
      if (!src || JUNK.test(fileOf(src)) || THUMB.test(src)) continue;
      const key = dirOf(src);
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key).add(src);
    }
  }
  return [...groups.values()].filter((g) => g.size >= 3).sort((a, b) => b.size - a.size);
}

function scriptPages(url, groups, sizes) {
  // A longer list is not a better one: emoji and icons are listed in scripts too.
  const best = groups.find((g) => {
    const known = samples([...g]).map((src) => sizes.get(src)).filter(Boolean);
    return !known.length || known.filter(([w, h]) => isSmall(w, h)).length <= known.length / 2;
  });
  if (!best) return [];
  const list = [...best];
  const numbered = list.filter((s) => /\d/.test(fileOf(s))).length / list.length;
  if (!isChapterUrl(url) || numbered < 0.5) return [];
  return list.map((src) => ({ src, w: 0, h: 0, score: 3 }));
}

function links({ doc, base, url }) {
  const host = new URL(url).host.replace(/^www\./, '');
  const out = [];
  const add = (el, raw) => {
    const href = abs(raw, base);
    if (href && new URL(href).host.replace(/^www\./, '') === host) out.push({ el, href, text: tidy(el.textContent) });
  };
  for (const el of doc.querySelectorAll('a, option, [onclick], [data-href], [data-url], [data-target-url]')) {
    const direct = el.getAttribute('href') || el.getAttribute('data-redirect') || (el.tagName === 'OPTION' && el.getAttribute('value'));
    if (direct && !/^(javascript:|#)/i.test(direct)) {
      if (el.tagName !== 'OPTION' || /[/?]/.test(direct)) add(el, direct);
      continue;
    }
    // Links that only exist as script arguments: go('/read/12')
    for (const a of ['data-href', 'data-url', 'data-target-url', 'onclick', 'href']) {
      const v = el.getAttribute(a) || '';
      const m = /^(https?:|\/)\S+$/.test(v) ? v : /['"]((?:https?:\/\/|\/)[^'"\s]+)['"]/.exec(v)?.[1];
      if (m && !IMG_EXT.test(m)) { add(el, m); break; }
    }
  }
  return out;
}

// "1354 - <a>Clean Break</a>": the number sits beside the link.
function besideText(el) {
  const p = el.parentElement;
  if (!p) return '';
  const before = el.previousSibling?.nodeType === 3 ? tidy(el.previousSibling.textContent) : '';
  if (/^\W*\d+(\.\d+)?\W*$/.test(before)) return `${before} ${tidy(el.textContent)}`;
  return '';
}

const numberIn = (l) => {
  const path = decodeURIComponent(new URL(l.href).pathname + new URL(l.href).search);
  const word = CHAPTER_WORD.exec(l.text) || CHAPTER_WORD.exec(path);
  if (word) return parseFloat(word[1].replace('-', '.'));
  const n = /^\W*(?:#|no\.?)?\s*(\d+(?:\.\d+)?)\b/i.exec(l.text) || /(\d+)\D*$/.exec(path);
  return n ? parseFloat(n[1]) : NaN;
};
const hasWord = (l) => CHAPTER_WORD.test(l.text) || CHAPTER_WORD.test(decodeURIComponent(new URL(l.href).pathname + new URL(l.href).search));

// How much a list counts up (or down): 1 for 1,2,3..., near 0 for unrelated numbers.
function counting(items) {
  let up = 0;
  let down = 0;
  for (let i = 1; i < items.length; i++) {
    const d = items[i].number - items[i - 1].number;
    if (d > 0 && d <= 3) up++;
    if (d < 0 && d >= -3) down++;
  }
  return { rate: Math.max(up, down) / Math.max(1, items.length - 1), down: down > up };
}

// The text around a link, when every link just says "Read".
function rowText(el) {
  let best = tidy(el.textContent);
  for (let e = el.parentElement, n = 0; e && n < 5 && e.querySelectorAll('a[href]').length <= 2; e = e.parentElement, n++) {
    const title = e.querySelector('h1,h2,h3,h4,h5,h6,[class*=title],[class*=name]');
    best = tidy(title?.textContent) || tidy(e.textContent) || best;
    if (title) break;
  }
  return best;
}

function linkGroups(page, all) {
  const file = (href) => new URL(href).pathname.split('/').filter(Boolean).pop() || '';
  const own = file(page.url);
  const groups = new Map();
  for (const l of all) {
    const path = new URL(l.href).pathname + new URL(l.href).search;
    if (path === '/' || l.href === page.url && /^#/.test(l.el.getAttribute('href') || '') || /\.(rss|xml|pdf|zip|epub|cbz|jpe?g|png|gif|webp)$/i.test(path) || /[/?&](page|paged|sort|lang|locale|comments?|replytocom|tag|login)[/=_-]/i.test(path) || /#?comment/i.test(l.text)) continue;
    // The same chapter in another language.
    if (l.href !== page.url && CHAPTER_WORD.test(own) && file(l.href) === own) continue;
    if (PREV.test(l.text) || (NEXT.test(l.text) && chapterBase(l.href) !== chapterBase(page.url))) continue;
    const key = signature(l.el, 3);
    if (!groups.has(key)) groups.set(key, new Map());
    const g = groups.get(key);
    const old = g.get(l.href);
    if (old && l.text.length <= old.text.length) continue;
    const item = { ...l, text: besideText(l.el) || l.text };
    g.set(l.href, { ...item, number: numberIn(item), word: hasWord(item) });
  }
  return new Map([...groups].map(([key, g]) => [key, [...g.values()]]));
}

function chapterList(items, reverse) {
  const texts = new Set(items.map((i) => i.text));
  const vague = items.length > 1 && texts.size <= items.length / 2;
  const list = items.map((i) => ({
    url: i.href, number: i.number,
    title: ((vague || !i.text ? rowText(i.el) : i.text) || `Chapter ${i.number}`).slice(0, 120),
  }));
  return reverse ? list.reverse() : list;
}

function findChapters(groups, cards) {
  const coverUrls = new Set(cards.map((c) => c.url));
  const folders = new Set(cards.map((c) => c.url.replace(/\/?$/, '/')));
  // The cover on this page that a chapter sits under, if any.
  const coverOf = (href) => {
    const parts = href.replace(/[?#].*$/, '').replace(/\/$/, '').split('/');
    for (let n = parts.length - 1; n > 3; n--) {
      const above = `${parts.slice(0, n).join('/')}/`;
      if (folders.has(above)) return above;
    }
    return null;
  };
  const lists = [];
  for (const items of groups.values()) {
    const { rate, down } = counting(items);
    const words = items.filter((i) => i.word).length / items.length;
    // Same shape of address: the list is of one kind of thing.
    const shape = (i) => new URL(i.href).pathname.split('/').length + [...new URL(i.href).searchParams.keys()].join();
    const shapes = {};
    for (const i of items) shapes[shape(i)] = (shapes[shape(i)] || 0) + 1;
    const same = Math.max(...Object.values(shapes)) / items.length;
    // Whose chapters? The part of the address before the number.
    const owners = {};
    const owner = (i) => decodeURIComponent(i.href).replace(/\d+(\D*)$/, '').replace(new RegExp(CHAPTER.source, 'i'), '').replace(/[a-z]?\/?$/, '');
    for (const i of items) owners[owner(i)] = (owners[owner(i)] || 0) + 1;
    const oneOwner = Math.max(...Object.values(owners)) / items.length;
    let quality = 0;
    if (items.length >= 4 && rate >= 0.5 && same >= 0.6) quality = 0.5 + rate / 2 + words;
    else if (words >= 0.5 && (oneOwner >= 0.6 || rate >= 0.5)) quality = 0.4 + words / 2;
    // Bare "1 2 3 4" is page numbers, not chapters.
    if (!words && items.length < 15 && items.every((i) => /^\W*\d*\W*$/.test(i.text))) quality = 0;
    // Without the word, the number must be in what people read; a wall of covers must count perfectly.
    if (words < 0.5) {
      const shown = items.filter((i) => (i.text.match(/\d+/g) || []).some((n) => Number(n) === i.number)).length / items.length;
      const covers = items.filter((i) => coverUrls.has(i.href)).length / items.length;
      const inUrl = items.filter((i) => i.href.match(/\d+/g)?.some((n) => Number(n) === i.number)).length / items.length;
      if (shown < 0.5 || (covers > 0.5 && (rate < 0.8 || inUrl < 0.5))) quality = 0;
    }
    // "Latest chapters" of many series, each under its own cover.
    const under = items.map((i) => coverOf(i.href)).filter(Boolean);
    if (under.length >= items.length / 2 && new Set(under).size >= 3) quality = 0;
    if (quality) lists.push({ items, down, quality, rate, score: quality * Math.sqrt(items.length) });
  }
  lists.sort((a, b) => b.score - a.score);
  if (!lists.length) return [];
  const { items, down, rate } = lists[0];
  // Reading order, first chapter first. A list that counts is trusted as it stands.
  let list = chapterList(items, down);
  if (!down && rate < 0.5 && list.every((c) => Number.isFinite(c.number))) list = list.map((c, i) => [c, i]).sort((a, b) => a[0].number - b[0].number || a[1] - b[1]).map((x) => x[0]);
  return list;
}

// A front page full of covers that also lists chapters: they belong to series that
// live in the same place as the ones on the covers, not to this page.
function livesElsewhere(url, chapters, cards) {
  if (cards.length < 6) return false;
  const up = (href) => href.replace(/[?#].*$/, '').replace(/[^/]+\/?$/, '');
  const here = url.replace(/[?#].*$/, '').replace(/\/?$/, '/');
  const shelves = {};
  for (const c of cards) shelves[up(c.url)] = (shelves[up(c.url)] || 0) + 1;
  const [shelf, n] = Object.entries(shelves).sort((a, b) => b[1] - a[1])[0];
  if (n < cards.length / 2) return false;
  return chapters.filter((c) => up(up(c.url)) === shelf && !here.startsWith(up(c.url))).length >= chapters.length / 2;
}

const PAGER = /([/?&](?:(?:ch|chap|chapters?|list|ep|episodes?)[-_]?)?(?:page|paged|pg|p)[=/-])(\d+)/i;

// "1 2 ... 9 Last" under a list: the same address where only the page number changes.
function findPager(url, all) {
  const bare = (href) => new URL(href.replace(PAGER, (m) => (m[0] === '/' ? '' : m[0]))).pathname.replace(/\/+$/, '');
  const here = bare(url);
  const parts = all.filter((l) => PAGER.test(l.href) && bare(l.href) === here)
    .map((l) => ({ href: l.href, n: Number(PAGER.exec(l.href)[2]) })).filter((l) => l.n > 0 && l.n < 1000);
  const at = Number(PAGER.exec(url)?.[2] || 1);
  // Opened on a later part: its own address shows the pattern.
  const link = parts.find((p) => p.n !== at)?.href || (at > 1 ? url : null);
  return link ? { at, last: Math.max(at, ...parts.map((p) => p.n)), link } : null;
}

export const pagerUrl = (pager, n) => pager.link.replace(PAGER, (_, name) => name + n);

// This page's address with its last number changed by one, if the page links to it.
function counted(page, all, by) {
  const hrefs = new Set(all.map((l) => l.href));
  const spots = [...page.url.matchAll(/\d+/g)].reverse();
  for (const m of spots) {
    if (m.index < new URL(page.url).origin.length) continue;
    const n = String(Number(m[0]) + by).padStart(m[0].length, '0');
    const u = page.url.slice(0, m.index) + n + page.url.slice(m.index + m[0].length);
    if (hrefs.has(u)) return [u];
  }
  return [];
}

function step(page, all, words, rel) {
  const own = all.filter((l) => l.el.tagName === 'A' && l.href !== page.url);
  const label = (l) => {
    const img = l.el.querySelector('img');
    const name = img && fileOf(imageUrl(img, page.base) || '').replace(/\.\w+$/, '').split(/[^a-z]+|(?<=[a-z])(?=[A-Z])/).find((w) => words.test(w));
    return l.text || l.el.getAttribute('title') || l.el.getAttribute('aria-label') || img?.alt || name || '';
  };
  const relLink = page.doc.querySelector(`link[rel~="${rel}"][href]`);
  const relHref = relLink && abs(relLink.getAttribute('href'), page.base);
  return [
    ...own.filter((l) => (l.el.getAttribute('rel') || '').split(/\s+/).includes(rel)).map((l) => l.href),
    ...own.filter((l) => words.test(label(l))).map((l) => l.href),
    ...counted(page, all, rel === 'next' ? 1 : -1),
    ...own.filter((l) => new RegExp(`(^|[\\s_-])${rel}`, 'i').test(marks(l.el))).map((l) => l.href),
    ...(relHref ? [relHref] : []),
  ];
}

function findSeries(page, all) {
  const here = decodeURIComponent(new URL(page.url).pathname).toLowerCase();
  let best = null;
  for (const l of all) {
    if (l.el.tagName !== 'A' || isChapterUrl(l.href) || chapterBase(l.href) === chapterBase(page.url)) continue;
    if (new URL(l.href).pathname === new URL(page.url).pathname) continue;
    const segs = decodeURIComponent(new URL(l.href).pathname).toLowerCase().split('/').filter(Boolean);
    const last = (segs.at(-1) || '').replace(/\.html?$/, '');
    if (last.length < 4 || !here.includes(last)) continue;
    if (!best || last.length > best.len) best = { url: l.href, len: last.length, title: l.text };
  }
  return best && { url: best.url, title: best.title };
}

function findCards(page, all) {
  const cards = new Map();
  for (const l of all) {
    if (l.el.tagName !== 'A' || isChapterUrl(l.href)) continue;
    const path = new URL(l.href).pathname;
    if (path === '/' || l.href.split('?')[0] === page.url.split('?')[0]) continue;
    if (ancestors(l.el, 12).some((e) => /^(NAV|FOOTER)$/.test(e.tagName))) continue;
    const side = ancestors(l.el, 12).some((e) => e.tagName === 'ASIDE' || /sidebar|widget/i.test(marks(e)));
    const img = l.el.querySelector('img');
    const cover = img && imageUrl(img, page.base);
    const c = cards.get(l.href) || { url: l.href, title: '', cover: null, policy: page.policy.of(img), side };
    if (cover && !JUNK.test(`${marks(img)} ${fileOf(cover)}`)) if (!c.cover) Object.assign(c, { cover, policy: page.policy.of(img) });
    const name = tidy(l.el.getAttribute('title')) || l.text || tidy(img?.alt);
    if (name.length > 1 && (!c.title || (name.length < c.title.length && name.length > 3))) c.title = name.slice(0, 140);
    cards.set(l.href, c);
  }
  let list = [...cards.values()].filter((c) => c.cover && c.title);
  if (!list.length) {
    // No covers at all: names of series that have chapters of theirs beside them.
    const parents = new Set(all.filter((l) => isChapterUrl(l.href)).map((l) => l.href.replace(/[?#].*$/, '').replace(/\/[^/]+\/?$/, '')));
    list = [...cards.values()].filter((c) => c.title && parents.has(c.url.replace(/\/$/, '')));
    if (list.length < 3) list = [];
  }
  const main = list.filter((c) => !c.side);
  return (main.length ? main : list).map(({ url, title, cover, policy }) => ({ url, title, cover, policy }));
}

function findSearch({ doc, base }) {
  for (const form of doc.forms) {
    if ((form.getAttribute('method') || 'get').toLowerCase() !== 'get') continue;
    const input = form.querySelector('input[type="search"][name], input[type="text"][name], input:not([type])[name]');
    const action = abs(form.getAttribute('action') || base, base);
    if (!input || !action) continue;
    const u = new URL(action);
    for (const h of form.querySelectorAll('input[type="hidden"][name]')) u.searchParams.set(h.name, h.value);
    return { action: u.href, param: input.getAttribute('name') };
  }
  return null;
}

function findTitle({ doc, url }) {
  const meta = (p) => doc.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.getAttribute('content');
  const site = tidy(meta('og:site_name')) || new URL(url).hostname.replace(/^www\./, '');
  let t = tidy(doc.querySelector('h1')?.textContent) || tidy(meta('og:title')) || tidy(doc.title) || site;
  t = t.replace(/\s+[|–—•-]\s+[^|–—•]*$/, (tail) =>
    (tail.toLowerCase().includes(site.toLowerCase().split('.')[0]) || /read|online|free/i.test(tail) ? '' : tail));
  return { title: t.slice(0, 160), site };
}

// A page where the site wants to check you are a person, not the content.
export function isHumanCheck(html, status) {
  return /cf-chl-|challenge-platform\/h|<title>\s*(just a moment|attention required|ddos-guard)/i.test(html) &&
    (status === 403 || status === 503 || status === 429 || html.length < 60000);
}

// Does this address look like the ones in the list? (The open chapter is often left out of it.)
function inList(url, chapters) {
  const shape = (href) => {
    const u = new URL(href);
    return u.pathname.split('/').map((p, i, a) => (i === a.length - 1 || /\d/.test(p) ? p.replace(/\d+/g, '#') : p)).join('/') + [...u.searchParams.keys()].sort();
  };
  const here = shape(url);
  return /#|\w=/.test(here + new URL(url).search) && chapters.filter((c) => shape(c.url).split('/').length === here.split('/').length &&
    shape(c.url).split('/').pop() === here.split('/').pop()).length > chapters.length / 2;
}

const labelOf = (l, page) => {
  const img = l.el.querySelector('img');
  return tidy(l.text || l.el.getAttribute('title') || l.el.getAttribute('aria-label') || img?.alt ||
    (img && fileOf(imageUrl(img, page.base) || ''))).slice(0, 80);
};
const plainLabel = (t) => t.replace(/\d+/g, '#').toLowerCase();

function taughtNext(page, all, want) {
  const away = all.filter((l) => l.href !== page.url && l.el.tagName === 'A');
  const same = away.filter((l) => plainLabel(labelOf(l, page)) === plainLabel(want.label));
  return (same.find((l) => signature(l.el) === want.key) || (want.label && same[0]))?.href || null;
}

function taughtCards(items, all, page) {
  const names = new Map();
  for (const l of all) if (l.text && !names.has(l.href)) names.set(l.href, l.text.slice(0, 140));
  const host = new URL(page.url).host;
  return items.filter((i) => i.to && new URL(i.to).host === host)
    .map((i) => ({ url: i.to, title: names.get(i.to) || i.alt || decodeURIComponent(i.to.split('/').filter(Boolean).pop()), cover: i.src, policy: i.policy }));
}

// Everything on a page that could be what someone is looking for, for them to point at.
export function candidates(html, url) {
  const page = parse(html, url);
  const all = links(page);
  const images = imageGroups(page, new Map(), [])
    .map((g) => ({ key: g.key, items: g.map(({ src, to, policy }) => ({ src, to, policy })), rank: g.length + g.reduce((n, i) => n + i.score + i.doubt, 0) }));
  scriptGroups(page).forEach((g, n) => images.push({ key: `script:${n}`, items: [...g].map((src) => ({ src, policy: page.policy.at(src) })), rank: g.size * 3 }));
  const lists = [...linkGroups(page, all)].filter(([, items]) => items.length >= 2).map(([key, items]) => {
    const all3 = chapterList(items);
    return { key, count: items.length, down: counting(items).down, sample: [...new Set([...all3.slice(0, 3), all3.at(-1)])].map((c) => c.title) };
  });
  const seen = new Set();
  const choices = [];
  for (const l of all) {
    if (l.el.tagName !== 'A' || l.href === page.url) continue;
    const link = { key: signature(l.el), label: labelOf(l, page), url: l.href };
    const id = `${link.label} ${l.href}`;
    if (seen.has(id)) continue;
    seen.add(id);
    choices.push({ ...link, rank: (NEXT.test(link.label) ? 3 : 0) + (/next|[»›→>]/i.test(link.label + marks(l.el)) ? 2 : 0) + (link.label.length < 15 ? 1 : 0) });
  }
  const top = (a, b) => b.rank - a.rank;
  return { images: images.sort(top), lists: lists.sort((a, b) => b.count - a.count), links: choices.sort(top) };
}

// `not`: images known to be something else, because other chapters have them too.
export function extract(html, url, as, sizes = new Map(), rule = null, data = [], not = new Set()) {
  const page = parse(html, url);
  const all = links(page);
  const { title, site } = findTitle(page);
  const { doc, base } = page;
  const here = chapterBase(url);

  const told = rule?.chapter?.next && taughtNext(page, all, rule.chapter.next);
  const nexts = [...(told ? [told] : []), ...step(page, all, NEXT, 'next')];
  const prevs = step(page, all, PREV, 'prev');
  const everything = imageGroups(page, sizes, nexts);
  const groups = !not.size ? everything : everything.map((g) => Object.assign(g.filter((i) => !not.has(i.src)), { key: g.key })).filter((g) => g.length);
  const inScripts = scriptGroups(page).map((g) => new Set([...g].filter((src) => !not.has(src)))).filter((g) => g.size >= 3);
  const lists = linkGroups(page, all);

  // What someone pointed at on this site, if this page has it.
  const taughtImages = (want) => {
    if (!want) return [];
    const script = /^script:(\d+)$/.exec(want.key);
    const items = script ? [...(inScripts[script[1]] || [])].map((src) => ({ src, w: 0, h: 0 })) : groups.find((g) => g.key === want.key) || [];
    return want.nth == null ? [...items] : items.slice(want.nth, want.nth + 1);
  };
  const shown = taughtImages(rule?.chapter?.images);
  const listed = rule?.series && lists.get(rule.series.list.key);
  const covers = taughtCards(taughtImages(rule?.browse?.images), all, page);

  const fromDom = domPages(page, groups);
  const fromScript = scriptPages(url, inScripts, sizes);
  const fromData = dataPages(url, [...data, ...[...doc.scripts].filter((s) => /json/i.test(s.type) && !/ld\+json/i.test(s.type)).map((s) => s.textContent)])
    .filter((src) => !not.has(src)).map((src) => ({ src, w: 0, h: 0 }));
  const pages = shown.length ? shown : fromData.length > Math.max(fromScript.length, fromDom.items.length) ? fromData : fromScript.length > fromDom.items.length ? fromScript : fromDom.items;
  // What else the pages could be, best guess first, in case these turn out wrong.
  const rest = new Set(fromDom.items.map((i) => i.src));
  const second = domPages(page, groups.map((g) => Object.assign(g.filter((i) => !rest.has(i.src)), { key: g.key })));
  const others = [fromDom.items, fromData, ...inScripts.slice(0, 4).map((g) => [...g].map((src) => ({ src, w: 0, h: 0 }))), second.items]
    .filter((l) => l !== pages && l.length && l.map((i) => i.src).join() !== pages.map((i) => i.src).join());
  const big = pages === fromDom.items ? fromDom.big : pages.length;
  const cards = covers.length ? covers : findCards(page, all);
  const chapters = listed ? chapterList(listed, rule.series.list.newestFirst) : findChapters(lists, cards);

  let kind = as;
  if (!kind && rule) {
    const taught = taughtKind(rule, url);
    const has = { chapter: shown.length > 0, series: !!listed, browse: covers.length > 0 };
    if (taught.told) kind = taught.told;
    else if (has[taught.likely]) kind = taught.likely;
    else if (has.chapter !== has.series) kind = has.chapter ? 'chapter' : 'series';
  }
  if (!kind) {
    const root = new URL(url).pathname === '/' && !new URL(url).search;
    const listed = chapters.some((c) => chapterBase(c.url) === here) || inList(url, chapters);
    const steps = nexts.some((h) => chapterBase(h) !== here || h !== url) || prevs.length > 0;
    // Its chapters live under its own address: this is the series page.
    const folder = url.replace(/[?#].*$/, '').replace(/\/?$/, '/');
    const under = chapters.filter((c) => c.url.startsWith(folder) && chapterBase(c.url) !== here).length;
    if (chapters.length && !isChapterUrl(url) && livesElsewhere(url, chapters, cards)) kind = 'browse';
    else if (under >= 4 && under >= chapters.length * 0.7) kind = 'series';
    else if ((isChapterUrl(url) || listed) && !root && pages.length && (big || !chapters.length || listed)) kind = 'chapter';
    else if (chapters.length >= 4 || (chapters.length >= 2 && big < 3)) kind = 'series';
    else if (big >= 1 && (steps || cards.length < 3) && cards.length < 12) kind = 'chapter';
    else if (cards.length >= 3) kind = 'browse';
    else if (chapters.length) kind = 'series';
    else if (pages.length) kind = 'chapter';
    else kind = 'browse';
  }

  const follow = nexts.find((h) => chapters.some((c) => c.url === h));
  if (kind === 'chapter' && follow && !chapters.some((c) => chapterBase(c.url) === here)) {
    chapters.splice(chapters.findIndex((c) => c.url === follow), 0, { url, number: NaN, title });
  }
  const at = chapters.findIndex((c) => chapterBase(c.url) === here);
  // Webcomics that do not say "chapter" in the address: trust their next link.
  const plain = kind === 'chapter' && !isChapterUrl(url);
  const known = new Set(chapters.map((c) => c.url));
  const other = (list) => {
    const far = list.filter((h) => chapterBase(h) !== here && (plain || h === told || isChapterUrl(h)));
    if (told && far[0] === told) return told;
    return far.find((h) => known.has(h)) || far[0] || null;
  };
  // The neighbour in the chapter list, skipping other versions of this one.
  const beside = (dir) => {
    if (at < 0) return null;
    for (let i = at + dir; chapters[i]; i += dir) if (listed || chapters[i].number !== chapters[at].number) return chapters[i].url;
    return null;
  };
  const cover = abs(doc.querySelector('meta[property="og:image"], meta[name="og:image"]')?.getAttribute('content'), base);

  const asPages = (list) => list.map(({ src, w, h, policy }) => ({ src, w, h, policy: policy ?? page.policy.at(src) }));
  return {
    kind, url, title, site, cover, policy: page.policy.whole, big,
    sizesWanted: [...sizesWanted(groups), ...(isChapterUrl(url) ? inScripts.slice(0, 3) : []).flatMap((g) => samples([...g]))
      .filter((src) => !sizes.has(src)).map((src) => ({ src, policy: page.policy.at(src) }))],
    pages: asPages(pages), others: others.map(asPages), taught: shown.length > 0,
    images: everything.flat().map((i) => i.src),
    chapters, cards,
    series: findSeries(page, all),
    // Sites that show one image per page: where the next one is.
    nextPage: pages.length <= 2 ? nexts.find((h) => chapterBase(h) === here && h !== url) || null : null,
    nextChapter: other(nexts) || beside(1),
    prevChapter: other(prevs) || beside(-1),
    nextList: nexts.find((h) => !isChapterUrl(h)) || null,
    pager: findPager(url, all),
    search: findSearch(page),
    description: tidy(doc.querySelector('meta[property="og:description"], meta[name="description"]')?.getAttribute('content')).slice(0, 600),
  };
}
