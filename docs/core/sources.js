// load(address) -> one result shape, whatever the site. `net` is the only
// platform-specific part: the browser app uses the local helper, an Android
// build would pass native requests and a WebView instead.
import { chapterBase, extract, isHumanCheck, pagerUrl } from './extract.js';
import { holes, isBig, samples, verdict } from './check.js';
import { hostOf, taughtKind } from './rules.js';
import * as mangadex from './mangadex.js';

const SPECIAL = [mangadex];

export class ReadError extends Error {
  constructor(message, hint) { super(message); this.hint = hint; }
}

export function toAddress(text) {
  const t = text.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[^\s/]+\.[a-z]{2,}([/?#:]\S*)?$/i.test(t)) return `https://${t}`;
  return null;
}

const useful = (r, as) => {
  if (as === 'chapter') return r.pages.length > 0;
  if (as === 'series') return r.chapters.length > 0;
  if (as === 'browse') return r.cards.length > 0;
  return r.kind === 'chapter' ? r.pages.length > 0 : r.kind === 'series' ? r.chapters.length > 0 : r.cards.length > 0;
};

// Sizes already asked for; the same images are looked at more than once.
const sizes = new Map();
function sizeOf(net, { src, policy }, from) {
  const key = `${policy || ''} ${src}`;
  if (!sizes.has(key)) {
    if (sizes.size > 600) sizes.clear();
    sizes.set(key, net.size(src, from, policy).catch(() => null));
  }
  return sizes.get(key);
}

// Read a page and measure the few images that decide what it is.
async function measure(r, net, as, not) {
  const rule = net.rule(hostOf(r.url));
  const first = extract(r.html, r.url, as, undefined, rule, r.data, not);
  if (!first.sizesWanted.length) return first;
  const known = new Map();
  await Promise.all(first.sizesWanted.map(async (image) => {
    const size = await sizeOf(net, image, r.url);
    if (size) known.set(image.src, size);
  }));
  return extract(r.html, r.url, as, known, rule, r.data, not);
}

async function read(r, net, as) {
  const again = async (not) => settle(await measure(r, net, as || 'chapter', not), net);
  const result = await settle(await measure(r, net, as), net);
  return result.kind === 'chapter' ? { ...result, again } : result;
}

const judge = async (pages, from, net) => verdict(await Promise.all(samples(pages).map((p) => sizeOf(net, p, from))));

async function surelyPages(pages, from, net) {
  const known = (await Promise.all(samples(pages).map((p) => sizeOf(net, p, from)))).filter(Boolean);
  return known.length > 0 && !verdict(known) && known.filter(([w, h]) => isBig(w, h)).length > known.length / 2;
}

// Look at the pages before anyone sees them. If they cannot be right, take the next best guess.
async function settle(result, net) {
  if (result.kind !== 'chapter' || !result.pages.length || result.taught) return result;
  const { pages, others, url } = result;
  const bad = await judge(pages, url, net);
  if (!bad) return result;
  // A server that dislikes how it is asked refuses, or sends the same picture every time.
  if (bad !== 'small' && !pages[0].policy) {
    const quiet = pages.map((p) => ({ ...p, policy: 'no-referrer' }));
    if (!await judge(quiet, url, net)) return { ...result, pages: quiet };
  }
  // Missing images are the site's problem: something else on the page would be worse.
  if (bad === 'dead') return result;
  for (const other of others) {
    if (await surelyPages(other, url, net)) return { ...result, pages: other, nextPage: other.length > 2 ? null : result.nextPage };
  }
  return { ...result, doubt: bad };
}

// Chapters read lately, for going back and forth and for comparing one with the next.
const recent = new Map();
const recentKey = (url, net) => `${url} ${JSON.stringify(net.rule(hostOf(url)))}`;
function rememberChapter(result, net, asked = result.url) {
  const entry = { result, at: Date.now() };
  for (const url of new Set([asked, result.url])) {
    recent.delete(recentKey(url, net));
    recent.set(recentKey(url, net), entry);
  }
  for (const k of [...recent.keys()].slice(0, Math.max(0, recent.size - 12))) recent.delete(k);
}

// Compare a chapter with its neighbour. Pages belong to one chapter: an image
// that is in both is an advert, and if they all are, the guess was wrong.
// Loading the neighbour is not wasted, it is usually what gets opened next.
export async function verify(result, net, { near = false } = {}) {
  if (!result.again || result.taught || result.nextPage || !result.pages.length) return result;
  const have = (url) => recent.get(recentKey(url, net))?.result;
  const beside = [result.nextChapter, result.prevChapter].filter((u) => u && chapterBase(u) !== chapterBase(result.url));
  if (near) beside.sort((a, b) => !!have(b) - !!have(a));
  const neighbours = [];
  const another = async () => {
    while (beside.length) {
      const url = beside.shift();
      const n = have(url) || await load(url, net, { as: 'chapter' }).catch(() => null);
      if (n?.pages.length && chapterBase(n.url) !== chapterBase(result.url)) { neighbours.push(n); return n; }
    }
    return null;
  };
  const apart = (n) => {
    // As it was found, before anything was taken out of it.
    const theirs = new Set([...n.pages, ...(n.whole?.pages || [])].map((p) => p.src));
    return result.pages.filter((p) => !theirs.has(p.src));
  };
  const done = (change) => {
    const out = { ...result, ...change, whole: result.whole || result };
    rememberChapter(out, net);
    return out;
  };
  const one = await another();
  if (!one) return { ...result, alone: true }; // nothing to compare with: this says nothing about the site
  const own = apart(one);
  if (own.length === result.pages.length) return result;
  if (own.length && await judge(own, result.url, net) !== 'small') {
    return done({ pages: own, skipped: (result.skipped || 0) + result.pages.length - own.length });
  }
  // Nothing is its own. Ask the other neighbour too: this one may be the same chapter under another address.
  // At the start or end of a series there is only one side to look at, so look further that way.
  const met = new Set([result, one].map((c) => chapterBase(c.url)));
  beside.push(...[one.nextChapter, one.prevChapter].filter((u) => u && !met.has(chapterBase(u))));
  const two = await another();
  if (two && apart(two).length === result.pages.length) return result;
  const not = new Set(neighbours.flatMap((n) => [...n.pages.map((p) => p.src), ...(n.whole?.pages || []).map((p) => p.src), ...(n.images || [])]));
  const better = await result.again(not);
  // What is left is this chapter's alone, which says more than its size does.
  if (better.pages.length && !await judge(better.pages, result.url, net)) return done({ pages: better.pages, corrected: true, doubt: null });
  return done({ doubt: 'repeated' });
}

const listOn = (r, net) => extract(r.html, r.url, 'series', undefined, net.rule(hostOf(r.url)), r.data);

// A list that counts but skips a stretch may be filled in by a script.
const filled = new Map();
async function fillHoles(result, net) {
  const before = holes(result.chapters);
  if (result.kind !== 'series' || result.rendered || !before.length) return result;
  if (!filled.has(result.url)) {
    let chapters = null;
    try {
      const r = await net.page(result.url, { render: true });
      const full = await completeList({ ...extract(r.html, r.url, 'series', undefined, net.rule(hostOf(r.url)), r.data), rendered: true }, net);
      const urls = new Set(full.chapters.map((c) => c.url));
      const kept = result.chapters.filter((c) => urls.has(c.url)).length;
      if (full.chapters.length > result.chapters.length && kept >= result.chapters.length * 0.9) ({ chapters } = full);
    } catch { /* the short list is better than none */ }
    filled.set(result.url, chapters);
  }
  const chapters = filled.get(result.url);
  return chapters ? { ...result, chapters } : result;
}

// Long lists are often split over several pages.
async function completeList(result, net) {
  if (result.kind !== 'series' || !result.chapters.length) return result;
  const { pager } = result;
  const numbers = result.chapters.map((c) => c.number).filter(Number.isFinite);
  const gaps = Math.max(0, ...numbers) > result.chapters.length * 1.5 + 3;
  if (!pager && !result.nextList && !gaps) return result;

  // Some sites link every chapter from each chapter: one request instead of many.
  let { chapters } = result;
  try {
    const more = listOn(await net.page(chapters.at(-1).url), net).chapters;
    const urls = new Set(more.map((c) => c.url));
    if (more.length > chapters.length && chapters.some((c) => urls.has(c.url))) chapters = more;
  } catch { /* keep the shorter list */ }
  const expected = pager ? result.chapters.length * (pager.last - 1) : 0;
  if (!pager || (chapters !== result.chapters && chapters.length > expected)) return { ...result, chapters };

  return { ...result, chapters: await everyPart(result, net) };
}

async function everyPart(result, net) {
  const { pager, rendered } = result;
  const parts = new Map([[pager.at, result.chapters]]);
  const known = new Set(result.chapters.map((c) => c.url));
  let { last } = pager;
  let barren = false;
  const take = async (n) => {
    const r = await net.page(pagerUrl(pager, n), { render: rendered });
    if (r.status >= 400) return;
    const found = listOn(r, net);
    const fresh = found.chapters.filter((c) => !known.has(c.url));
    fresh.forEach((c) => known.add(c.url));
    if (fresh.length) parts.set(n, fresh); else barren = true;
    last = Math.max(last, found.pager?.last || 0);
  };
  const most = rendered ? 12 : 100;
  for (let n = 1; n <= Math.min(last, most) && !barren;) {
    const batch = [];
    // The first extra part goes alone: if it brings nothing new, this was not a split list.
    while (n <= Math.min(last, most) && batch.length < (parts.size > 1 ? 4 : 1)) {
      if (n !== pager.at) batch.push(n);
      n++;
    }
    await Promise.all(batch.map((b) => take(b).catch(() => {})));
  }
  // Each part is already in reading order; newest-first sites put the last chapters on part 1.
  const order = [...parts.keys()].sort((a, b) => a - b);
  const middle = (n) => {
    const list = parts.get(n).map((c) => c.number).filter(Number.isFinite).sort((a, b) => a - b);
    return list[list.length >> 1];
  };
  if (order.length > 1 && middle(order[0]) > middle(order.at(-1))) order.reverse();
  return order.flatMap((n) => parts.get(n));
}

// A chapter that links to no list: its series is usually one or two steps up the address.
// Lists gathered since Tanko was opened, so reading on does not gather them again.
const gathered = [];
function keep(list) {
  const old = gathered.findIndex((l) => l.url === list.url);
  if (old >= 0) gathered.splice(old, 1);
  gathered.unshift({ url: list.url, title: list.title, chapters: list.chapters });
  gathered.length = Math.min(gathered.length, 20);
}

function within(result, list) {
  const i = list.chapters.findIndex((c) => chapterBase(c.url) === chapterBase(result.url));
  return i < 0 ? null : {
    ...result, chapters: [...list.chapters], title: list.chapters[i].title, series: { url: list.url, title: list.title },
    nextChapter: list.chapters[i + 1]?.url || null, prevChapter: list.chapters[i - 1]?.url || null,
  };
}

const noSeries = new Set(); // sites where looking for the series page was no use
async function findList(result, net) {
  if (result.kind === 'series' && result.chapters.length) keep(result);
  if (result.kind !== 'chapter') return result;
  // The series page knows best: the list inside a chapter can be shortened or out of date.
  for (const list of gathered) {
    const found = list.chapters.length > result.chapters.length && within(result, list);
    if (found) return found;
  }
  const at0 = chapterBase(result.url);
  const inIt = result.chapters.some((c) => chapterBase(c.url) === at0);
  // A list without the chapter being read belongs to something else.
  if ((result.nextChapter && (inIt || !result.chapters.length)) || result.nextPage || noSeries.has(hostOf(result.url))) return result;
  const at = new URL(result.url);
  const parts = at.pathname.split('/').filter(Boolean);
  const above = [1, 2].filter((up) => parts.length > up).map((up) => `${at.origin}/${parts.slice(0, -up).join('/')}`);
  for (const address of above.flatMap((a) => [`${a}/`, a])) {
    try {
      const r = await net.page(address);
      if (r.status >= 400) continue;
      const s = await completeList(extract(r.html, r.url, undefined, undefined, net.rule(hostOf(r.url))), net);
      const found = within(result, s);
      if (!found || s.chapters.length < result.chapters.length) continue;
      keep(s);
      return found;
    } catch { /* try the next address */ }
  }
  noSeries.add(hostOf(result.url));
  return result;
}

const underWay = new Map();
export async function load(url, net, options = {}) {
  const key = recentKey(url, net);
  const known = recent.get(key);
  // Without a next chapter it may be the newest one, and that can change.
  if (known?.result.nextChapter && (!options.as || options.as === 'chapter') && Date.now() - known.at < 9e5) return { ...known.result };
  if (options.as !== 'chapter') return fetchPage(url, net, options);
  if (!underWay.has(key)) underWay.set(key, fetchPage(url, net, options).finally(() => underWay.delete(key)));
  return { ...await underWay.get(key) };
}

async function fetchPage(url, net, { as, render } = {}) {
  const complete = async (r) => {
    const result = await findList(await fillHoles(await completeList(r, net), net), net);
    if (result.kind === 'chapter' && result.pages.length) rememberChapter(result, net, url);
    return result;
  };
  const special = SPECIAL.find((s) => s.match(url));
  if (special) return special.load(url, net);
  const rule = net.rule(hostOf(url));
  render ||= !!rule?.[as || taughtKind(rule, url).likely]?.render;

  let result = null;
  let doubtful = null;
  let blocked = false;
  let status = 0;
  if (!render) {
    const r = await net.page(url);
    status = r.status;
    blocked = isHumanCheck(r.html, r.status);
    if (!blocked && r.status < 400) result = await read(r, net, as);
    if (result && useful(result, as)) {
      if (!result.doubt || result.pages.length < 3) return complete(result);
      doubtful = result; // perhaps the page looks different once its scripts have run
    }
  }
  if (!blocked) {
    const r = await net.page(url, { render: true });
    status = r.status;
    blocked = isHumanCheck(r.html, r.status);
    if (!blocked && r.status < 400) {
      result = { ...await read(r, net, as), rendered: true };
      if (!doubtful || (useful(result, as) && !result.doubt)) return complete(result);
    }
  }
  if (doubtful) return complete(doubtful);
  if (blocked) {
    throw Object.assign(new ReadError('This site is checking for a human visitor.',
      'Tanko does not get around those checks, so this site cannot be read here.'), { blocked: true });
  }
  throw new ReadError(`The site answered with error ${status}.`,
    status === 404 ? 'The page may have moved. Check the address.' : 'It may be down, or it may not allow readers like this one.');
}

// Sites with one image per page: walk to the end of the chapter, politely.
export async function* morePages(result, net, signal) {
  const seen = new Set([result.url]);
  const images = new Set(result.pages.map((p) => p.src));
  let next = result.nextPage;
  for (let i = 0; next && !seen.has(next) && i < 300 && !signal.aborted; i++) {
    seen.add(next);
    await new Promise((r) => setTimeout(r, 250));
    if (signal.aborted) return;
    const r = await net.page(next, { render: result.rendered });
    if (r.status >= 400) throw new ReadError(`Stopped at page ${images.size + 1}: error ${r.status}.`);
    const found = await read(r, net, 'chapter');
    const fresh = found.pages.filter((p) => !images.has(p.src));
    fresh.forEach((p) => images.add(p.src));
    yield { pages: fresh, nextChapter: found.nextChapter };
    next = found.nextPage;
  }
}

export function searchUrl(search, text) {
  const u = new URL(search.action);
  u.searchParams.set(search.param, text);
  return u.href;
}
