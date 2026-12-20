import { load, toAddress, searchUrl, verify } from './core/sources.js';
import { holes } from './core/check.js';
import { hostOf } from './core/rules.js';
import { net } from './net.js';
import { leftAtEnd, store, save, backup, restore } from './store.js';
import { chapterName, known, mangaName } from './place.js';
import { h, toast } from './dom.js';
import { openReader } from './reader.js';
import { fixView } from './fix.js';
import { startSync, syncControls } from './sync.js';

const view = document.getElementById('view');
const readerRoot = document.getElementById('reader');
const addressInput = document.getElementById('url');
const DEFAULT_SITES = [{ url: 'https://mangadex.org/', title: 'MangaDex' }];
const LANGUAGES = [['en', 'English'], ['it', 'Italiano'], ['es', 'Español'], ['fr', 'Français'],
  ['de', 'Deutsch'], ['pt-br', 'Português'], ['ja', '日本語']];
let reader = null;
let token = 0;
let lastKind = null;

const linkTo = (url, as = 'open') => `#/${as}/${encodeURIComponent(url)}`;

// Newsprint: manga magazines print each section on its own coloured paper.
function paper(text) {
  let n = 0;
  for (const c of text) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return `--paper: var(--paper-${n % 5})`;
}

function coverArt(title, cover, ref, policy) {
  const art = h('.art', { style: paper(title) }, h('span.name', title));
  if (cover) {
    const img = h('img', { alt: '', loading: 'lazy', src: net.img(cover, ref, policy) });
    img.addEventListener('error', () => img.remove());
    art.append(img);
  }
  return art;
}

function card({ url, title, cover, policy, note, badge }, ref = url) {
  const art = coverArt(title, cover, ref, policy);
  if (badge) art.append(h('span.badge', badge));
  return h('a.card', { href: linkTo(url), title }, art, h('span.title', title), note && h('span.note', note));
}

const atHome = () => location.hash.length < 3;

function resumePoint(chapters) {
  const at = (c) => store.progress[c.url]?.at || 0;
  let last = -1;
  chapters.forEach((c, i) => { if (at(c) && (last < 0 || at(c) > at(chapters[last]))) last = i; });
  if (last < 0) return chapters[0] && { chapter: chapters[0], label: 'Start reading' };
  const done = leftAtEnd(store.progress[chapters[last].url]);
  if (done && !chapters[last + 1]) return { chapter: chapters[last], label: 'Read again' };
  return { chapter: chapters[done ? last + 1 : last], label: 'Continue' };
}

// Note what is being read, favorite or not, so home can offer it again.
function noteReading(r) {
  const { reading } = store;
  // Without a link to its series, a chapter belongs with the one it follows.
  const followed = Object.keys(reading).find((k) => [reading[k].chapter, reading[k].next, reading[k].prev].includes(r.url));
  const key = r.series?.url || followed || r.url;
  const old = reading[key] || reading[followed];
  if (followed && followed !== key) {
    delete reading[followed];
    // A favorite known only by its chapter, whose series has now been found.
    const favorite = store.library[followed];
    if (favorite) {
      delete store.library[followed];
      store.library[key] ||= { ...favorite, url: key, hasSeries: !!r.series };
    }
  }
  const hasSeries = !!r.series || !!old?.hasSeries;
  const name = r.title.split(/[\s:,–-]*\b(?:chapter|episode|capitolo|episodio|cap[ií]tulo|chapitre|kapitel|ch\.|ep\.)/i)[0];
  const saved = store.library[key];
  const entry = {
    url: key, hasSeries, site: r.site, at: Date.now(),
    title: saved?.title || (old?.hasSeries === hasSeries && old.title) || r.series?.title || (name && name !== r.title ? name : r.site),
    cover: saved?.cover || old?.cover || null,
    policy: (saved?.cover ? saved : old)?.policy || '',
    chapter: r.url, chapterTitle: r.title, next: r.nextChapter, prev: r.prevChapter,
  };
  reading[key] = entry;
  for (const k of Object.keys(reading).filter((x) => !store.library[x]).sort((a, b) => reading[b].at - reading[a].at).slice(60)) delete reading[k];
  save();
  if (entry.cover) return entry;
  // The series page has the proper title and cover. Ask once, quietly.
  const light = {
    language: net.language, json: net.json, size: net.size, rule: net.rule,
    page: (url, o) => (o?.render ? Promise.reject(new Error('not worth a full render')) : net.page(url)),
  };
  (r.series ? load(r.series.url, light, { as: 'series' }) : Promise.reject(new Error('no series page')))
    .then((s) => { entry.title = s.title || entry.title; Object.assign(entry, { cover: s.cover, policy: s.policy }); })
    .catch(() => {})
    .finally(() => {
      if (!entry.cover) Object.assign(entry, r.cover ? { cover: r.cover, policy: r.policy } : { cover: r.pages[0].src, policy: r.pages[0].policy });
      // The chapter may have changed, or the entry been removed, in the meantime.
      const now = store.reading[key];
      if (!now) return;
      if (!now.cover) Object.assign(now, { cover: entry.cover, policy: entry.policy });
      now.title = entry.title;
      save();
    });
  return entry;
}

// The star: kept in store.library, which older versions called the library.
function favorite(s, on) {
  if (on) {
    store.library[s.url] = { url: s.url, title: s.title, cover: s.cover, policy: s.policy, site: s.site,
      hasSeries: s.hasSeries !== false, chapters: s.chapters || [], addedAt: Date.now() };
  } else delete store.library[s.url];
  save();
  toast(on ? 'Added to favorites' : 'Removed from favorites');
}

function star(s, after) {
  const on = !!store.library[s.url];
  const label = `${on ? 'Remove' : 'Add'} ${s.title} ${on ? 'from' : 'to'} favorites`;
  return h('button.star', { 'aria-label': label, title: on ? 'Remove from favorites' : 'Add to favorites', 'aria-pressed': String(on),
    onclick: () => { favorite(s, !on); after(); } }, on ? '★' : '☆');
}

// In words: "Ch. 1, page 27 of 43".
function placeText(s) {
  const p = store.progress[s.chapter];
  if (!s.chapter) return 'Not started';
  if (!p) return chapterName(s);
  return leftAtEnd(p) ? `Finished ${chapterName(s)}` : `${chapterName(s)}, page ${p.page + 1} of ${p.total}`;
}

// One manga on the home screen. `s` says where it was left; a favorite also knows its chapters.
function readingRow(s) {
  const saved = store.library[s.url];
  const chapters = saved?.chapters || [];
  const p = store.progress[s.chapter];
  const at = chapters.findIndex((c) => c.url === s.chapter);
  const next = s.next || chapters[at + 1 || chapters.length]?.url;
  const over = leftAtEnd(p);
  const onward = over && next;
  const place = placeText(s);
  const name = mangaName(s);
  const link = (!s.hasSeries && s.chapter) || s.url;
  const go = s.chapter ? linkTo(onward ? next : s.chapter, 'chapter') : linkTo(s.url, 'series');
  const read = chapters.filter((c) => store.progress[c.url]?.done).length;
  return h('li.row',
    h('a.thumb', { href: go, tabIndex: -1, 'aria-hidden': 'true' }, coverArt(name, s.cover, s.chapter || s.url, s.policy)),
    h('.where',
      h('.named', h('a.title', { href: go }, name), star(s, () => {
        home();
        // Its chapters, so new ones can be noticed later.
        if (store.library[s.url] && s.hasSeries && !chapters.length) {
          load(s.url, net, { as: 'series' }).then((r) => { remember(r, s.url); if (atHome()) home(); }).catch(() => {});
        }
      })),
      h('span.place', place),
      chapters.length > 1 && h('span.note', `${read} of ${chapters.length} chapters read`),
      h('a.note', { href: link, target: '_blank', rel: 'noreferrer', title: link }, link.replace(/^https?:\/\/(www\.)?/, '')),
      h('.actions',
        h('a.primary', { href: go }, onward ? 'Next chapter' : over ? 'Read again' : p || store.reading[s.url] ? 'Continue' : 'Start reading'),
        s.hasSeries && h('a', { href: linkTo(s.url, 'series') }, 'Chapters'),
        !saved && h('button.quiet', {
          'aria-label': `Remove ${s.title} from this list`,
          onclick: () => { delete store.reading[s.url]; save(); home(); },
        }, 'Remove'))));
}

// Where a favorite was left, or its first chapter if it was never opened.
function placeOf(s) {
  const noted = store.reading[s.url];
  if (noted) return { ...noted, title: s.title, cover: s.cover || noted.cover, policy: s.cover ? s.policy : noted.policy };
  const resume = resumePoint(s.chapters);
  return { ...s, hasSeries: s.hasSeries !== false, chapter: resume?.chapter.url, chapterTitle: resume?.chapter.title };
}

function favoritesSection() {
  const when = (s) => Math.max(store.reading[s.url]?.at || 0, s.readAt || 0, s.addedAt || 0);
  const list = Object.values(store.library).sort((a, b) => when(b) - when(a));
  return h('section',
    h('.heading', h('h1', 'Favorites'),
      list.length > 0 && h('button.quiet', { onclick: (e) => checkAll(e.currentTarget) }, 'Check for new chapters')),
    list.length ? h('ul.rows', list.map((s) => readingRow(placeOf(s))))
      : h('p.empty', Object.keys(store.reading).length
        ? 'Nothing here yet. Press ☆ on anything you mean to read to the end.'
        : 'Nothing here yet. Paste an address above, or open a site below, then press ☆ on anything you mean to read to the end.'));
}

function readingSection() {
  // Favorites have their own list just above.
  const all = Object.values(store.reading).filter((s) => !store.library[s.url]).sort((a, b) => b.at - a.at);
  if (!all.length) return null;
  const list = h('ul.rows', all.slice(0, 6).map(readingRow));
  const more = all.length > 6 && h('button.quiet', {
    onclick: () => { list.append(...all.slice(6).map(readingRow)); more.remove(); },
  }, `Show all ${all.length}`);
  return h('section', h('.heading', h('h1', 'Continue reading'), more), list);
}

function home() {
  document.title = 'Tanko';
  addressInput.value = '';
  const sites = [...store.sites, ...DEFAULT_SITES.filter((d) => !store.sites.some((s) => s.url === d.url))];

  const file = h('input', {
    type: 'file', accept: '.json', hidden: true,
    onchange: async () => {
      try { restore(await file.files[0].text()); toast('Backup restored'); home(); } catch (e) { toast(e.message); }
    },
  });
  const language = h('select', { onchange: () => { store.settings.language = language.value; save(); } },
    LANGUAGES.map(([v, t]) => h('option', { value: v, selected: v === store.settings.language }, t)));

  view.replaceChildren(
    favoritesSection(),
    readingSection() || '',
    h('section',
      h('h2', 'Sites'),
      h('.sites', sites.map((s) => h('span.site', { style: paper(s.title) },
        h('a', { href: linkTo(s.url, 'browse') }, s.title),
        store.sites.includes(s) && h('button', {
          title: `Forget ${s.title}`, 'aria-label': `Forget ${s.title}`,
          onclick: () => { store.sites = store.sites.filter((x) => x !== s); save(); home(); },
        }, '×'))))),
    h('section.options',
      h('div', { id: 'sync' }, syncControls()),
      h('label', 'MangaDex language ', language),
      h('button.quiet', { onclick: download }, 'Save a backup'),
      h('button.quiet', { onclick: () => file.click() }, 'Restore a backup'), file),
  );
}

function download() {
  const href = URL.createObjectURL(new Blob([backup()], { type: 'application/json' }));
  h('a', { href, download: 'tanko-backup.json' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

async function checkAll(button) {
  button.disabled = true;
  let added = 0;
  let failures = 0;
  for (const s of Object.values(store.library).filter((x) => x.hasSeries !== false)) {
    button.textContent = `Checking ${s.title}`;
    try {
      added += remember(await load(s.url, net, { as: 'series' }), s.url);
    } catch { failures++; }
  }
  toast((added ? `New chapters: ${added}` : 'No new chapters') + (failures ? `. Series that could not be checked: ${failures}` : ''));
  if (atHome()) home();
}

// Refresh a saved series with what the site shows now. Returns how many chapters are new.
function remember(r, key = r.url) {
  const s = store.library[key];
  if (!s || !r.chapters.length) return 0;
  const known = new Set(s.chapters.map((c) => c.url));
  const added = known.size ? r.chapters.filter((c) => !known.has(c.url)).length : 0;
  s.chapters = r.chapters;
  if (!s.cover) Object.assign(s, { cover: r.cover, policy: r.policy });
  save();
  return added;
}

function rememberSite(r) {
  const url = new URL(r.url).origin + '/';
  if (store.sites[0]?.url === url) return;
  store.sites = [{ url, title: r.site }, ...store.sites.filter((s) => s.url !== url)].slice(0, 12);
  save();
}

function switcher(r) {
  const kinds = [['chapter', 'pages', r.pages.length], ['series', 'chapters', r.chapters.length], ['browse', 'series', r.cards.length]]
    .filter(([k, , n]) => k !== r.kind && n);
  return h('p.switcher',
    kinds.length > 0 && ['Not what you expected? Show the ',
      kinds.map(([k, label, n], i) => [i ? ' or ' : '', h('a', { href: linkTo(r.url, k) }, `${n} ${label}`)]), ' found here instead. '],
    r.site !== 'MangaDex' && [h('a', { href: linkTo(r.url, 'fix') }, 'Fix this site'), ' or '],
    h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, 'open the original page'), '.');
}

function gapNote(chapters) {
  const found = holes(chapters);
  if (!found.length) return null;
  const names = found.slice(0, 4).map(([a, b]) => (a === b ? String(a) : `${a} to ${b}`));
  return h('p.note', `This list has no chapter ${names.join(', ')}${found.length > 4 ? ' and others' : ''}. If the site has them, Tanko could not find them.`);
}

function seriesView(r) {
  remember(r);
  const noted = store.reading[r.url];
  if (noted) {
    Object.assign(noted, { title: r.title }, r.cover && { cover: r.cover, policy: r.policy });
    save();
  }
  const resume = resumePoint(r.chapters);
  const add = h('button', {
    onclick: () => { favorite({ ...r, hasSeries: true }, !store.library[r.url]); label(); },
  });
  const label = () => { add.textContent = store.library[r.url] ? '★ Remove from favorites' : '☆ Add to favorites'; };
  label();

  let newest = true;
  const list = h('ol.chapters');
  const fill = () => list.replaceChildren(...(newest ? [...r.chapters].reverse() : r.chapters).map((c) => {
    const p = store.progress[c.url];
    const state = p && (p.done ? 'Read' : `Page ${p.page + 1} of ${p.total}`);
    return h('li', h(`a${p?.done ? '.done' : ''}`, { href: linkTo(c.url, 'chapter') },
      h('span', c.title), h('span.note', [c.note, state].filter(Boolean).join(' · '))));
  }));
  fill();

  view.replaceChildren(
    h('section.series', coverArt(r.title, r.cover, r.url, r.policy), h('.about',
      h('p.note', r.site), h('h1', r.title),
      h('.actions', resume && h('a.primary', { href: linkTo(resume.chapter.url, 'chapter') }, `${resume.label}: ${resume.chapter.title}`), add),
      r.description && h('p.description', r.description))),
    h('section',
      h('.heading', h('h2', r.chapters.length === 1 ? '1 chapter' : `${r.chapters.length} chapters`), h('button.quiet', {
        onclick: (e) => { newest = !newest; e.currentTarget.textContent = newest ? 'Show oldest first' : 'Show newest first'; fill(); },
      }, 'Show oldest first')),
      gapNote(r.chapters),
      r.chapters.length ? list : h('p.empty', r.site === 'MangaDex'
        ? 'MangaDex hosts no chapters of this in the chosen language. You can change the language at the bottom of the home page.'
        : 'No chapters found on this page.')),
    switcher(r));
}

function browseView(r) {
  const input = h('input', { type: 'search', placeholder: `Search ${r.site}`, 'aria-label': `Search ${r.site}` });
  const grid = h('.grid', r.cards.map((c) => card(c, r.url)));
  const shown = new Set(r.cards.map((c) => c.url));
  let next = r.nextList;
  const more = h('button', {
    hidden: !next,
    onclick: async () => {
      more.disabled = true;
      more.textContent = 'Loading';
      try {
        const n = await load(next, net, { as: 'browse', render: r.rendered });
        const fresh = n.cards.filter((c) => !shown.has(c.url));
        fresh.forEach((c) => shown.add(c.url));
        grid.append(...fresh.map((c) => card(c, r.url)));
        next = fresh.length ? n.nextList : null;
      } catch (e) { toast(e.message); }
      more.disabled = false;
      more.textContent = 'Show more';
      more.hidden = !next;
    },
  }, 'Show more');
  view.replaceChildren(
    h('section',
      h('.heading', h('h1', r.title), r.search && h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          const text = input.value.trim();
          if (text) location.hash = linkTo(searchUrl(r.search, text), 'browse');
        },
      }, input)),
      r.cards.length ? grid : h('p.empty', 'No series found on this page. Try the address of a series or a chapter from this site.'),
      h('.more', more)),
    switcher(r));
}

// The site may be gone, but what was being read there is not: enough to find it elsewhere.
function whereYouWere(url) {
  const found = known(url);
  if (!found) return null;
  const s = placeOf(found);
  const name = mangaName(s);
  const wanted = url !== s.chapter && url !== s.url && chapterName({ ...s, chapter: url, chapterTitle: '' });
  const looked = (wanted && /\d/.test(wanted) ? wanted : s.chapter ? chapterName(s) : '').match(/\d+(?:\.\d+)?/)?.[0];
  return h('.kept',
    h('h2', name),
    h('p', store.progress[s.chapter] ? `You were at: ${placeText(s)}` : placeText(s)),
    wanted && h('p', `You were opening: ${wanted}`),
    h('.actions',
      s.site !== 'MangaDex' && h('a.primary', { href: linkTo(searchUrl({ action: 'https://mangadex.org/search', param: 'q' }, name), 'browse') }, 'Search MangaDex'),
      h('a', { href: `https://duckduckgo.com/?q=${encodeURIComponent([name, looked && `chapter ${looked}`, 'manga'].filter(Boolean).join(' '))}`, target: '_blank', rel: 'noreferrer' }, 'Search the web')));
}

function failedView(url, e) {
  const kept = whereYouWere(url);
  view.replaceChildren(h('section.failed',
    h('h1', e.message), e.hint && h('p', e.hint), kept,
    h('.actions', !e.blocked && h(kept ? 'a' : 'a.primary', { href: linkTo(url, 'fix') }, 'Fix this site'),
      h('button', { onclick: go }, 'Try again'),
      h('a', { href: url, target: '_blank', rel: 'noreferrer' }, 'Open the original page'))));
}

function closeReader() {
  reader?.close();
  reader = null;
  readerRoot.hidden = true;
  document.body.classList.remove('reading');
}

async function go() {
  const mine = ++token;
  const [, as, encoded] = /^#\/(\w+)\/(.+)$/.exec(location.hash) || [];
  let url;
  try { url = encoded && new URL(decodeURIComponent(encoded)).href; } catch { /* shows home */ }
  if (!url) { closeReader(); return home(); }
  addressInput.value = url;
  if (as === 'fix') {
    closeReader();
    scrollTo(0, 0);
    document.title = 'Fix this site · Tanko';
    return fixView(view, url, {
      guess: lastKind?.url === url ? lastKind.kind : null,
      current: () => mine === token,
      open: () => location.replace(linkTo(url)),
    });
  }
  if (reader) reader.busy();
  else {
    view.replaceChildren(h('section.loading',
      h('p', `Reading ${new URL(url).hostname.replace(/^www\./, '')}`),
      h('p.note', 'Sites that build their pages with scripts take a few seconds longer.')));
  }
  try {
    let r = await load(url, net, { as: as === 'open' ? undefined : as });
    if (mine !== token) return;
    if (r.kind === 'chapter' && r.again && r.pages.length) {
      r = await checkFirst(r);
      if (mine !== token) return;
    }
    lastKind = { url: r.url, kind: r.kind };
    if (r.kind === 'chapter' && !r.pages.length) {
      throw Object.assign(new Error('No pages found at this address.'), {
        hint: 'It may be a paid or locked chapter, or a kind of reader Tanko does not understand yet.',
      });
    }
    if (known(url)) {
      // Sites that drop a page often send everyone to their front page instead.
      const front = (u) => new URL(u).pathname === '/' && !new URL(u).search;
      const gone = (front(r.url) && !front(url)) || (r.kind === 'series' && !r.chapters.length) || (as !== 'open' && r.kind === 'browse' && !r.cards.length);
      if (gone) throw Object.assign(new Error('This page is no longer on the site.'), { hint: 'It sent Tanko somewhere else, or shows nothing to read.' });
    }
    rememberSite(r);
    closeReader();
    document.title = `${r.title} · Tanko`;
    if (r.kind === 'chapter') return openChapter(r);
    scrollTo(0, 0);
    (r.kind === 'series' ? seriesView : browseView)(r);
  } catch (e) {
    if (mine !== token) return;
    console.error(e);
    closeReader();
    failedView(url, e);
  }
}

const changed = (r) => !!(r.skipped || r.corrected || r.doubt);

// The first chapter from a site, and every one from a site that has fooled Tanko,
// is compared with its neighbour before it is shown.
async function checkFirst(r) {
  const host = hostOf(r.url);
  const before = store.checked[host];
  if (before?.keep) return { ...(r.whole || r), doubt: null };
  if (before && !before.careful) return r;
  const note = view.querySelector('.loading p');
  if (note) note.textContent = 'Checking the pages';
  const out = await Promise.race([
    verify(r, net, { near: true }).catch(() => r),
    new Promise((done) => setTimeout(() => done(null), 8000)),
  ]);
  if (out && !out.alone) { store.checked[host] = { careful: !!before?.careful || changed(out) }; save(); }
  return out || r;
}

// Compare while it is being read. This also gets the next chapter ready.
async function checkLater(r, mine) {
  const host = hostOf(r.url);
  if (!r.again || store.checked[host]?.keep) return;
  const out = await verify(r, net).catch(() => r);
  if (store.checked[host]?.keep) return;
  const same = out.pages.length === r.pages.length && out.pages.every((p, i) => p.src === r.pages[i].src) && !out.doubt === !r.doubt;
  if (!same) { store.checked[host] = { careful: true }; save(); }
  if (same || mine !== token || !reader) return;
  if (out.skipped && !out.corrected) {
    const own = new Set(out.pages.map((p) => p.src));
    reader.skip((p) => !own.has(p.src));
  } else go();
}

function openChapter(r) {
  // Prefer the saved series: its chapter list is complete.
  const saved = Object.values(store.library).find((s) => s.url === r.series?.url || s.chapters.some((c) => c.url === r.url));
  if (saved) {
    saved.readAt = Date.now();
    save();
    const at = saved.chapters.findIndex((c) => c.url === r.url);
    if (at >= 0) {
      r.chapters = saved.chapters;
      r.nextChapter = saved.chapters[at + 1]?.url || r.nextChapter;
      r.prevChapter = saved.chapters[at - 1]?.url || r.prevChapter;
    }
    r.series = { url: saved.url, title: saved.title };
  }
  const noted = noteReading(r);
  view.replaceChildren();
  readerRoot.hidden = false;
  document.body.classList.add('reading');
  reader = openReader(readerRoot, r, {
    open: (url) => location.replace(linkTo(url, 'chapter')),
    foundNext: (url) => {
      const entry = store.reading[noted.url];
      if (entry?.chapter === r.url && url && entry.next !== url) { entry.next = url; save(); }
    },
    // "These are right": leave the pages of this site alone from now on.
    trust: () => { store.checked[hostOf(r.url)] = { keep: true }; save(); },
    reopen: go,
    fix: r.site !== 'MangaDex' && (() => { location.hash = linkTo(r.url, 'fix'); }),
    exit: () => { location.hash = r.series ? linkTo(r.series.url, 'series') : '#/'; },
  });
  checkLater(r, token);
}

document.getElementById('address').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = toAddress(addressInput.value);
  if (!url) return toast('That does not look like an address. Paste one that starts with https://');
  if (location.hash === linkTo(url)) go(); else location.hash = linkTo(url);
});
addEventListener('hashchange', go);
go();
startSync((changed) => {
  if (!atHome()) return;
  const typed = addressInput.value;
  if (changed) home(); else document.getElementById('sync')?.replaceChildren(syncControls() || '');
  addressInput.value = typed;
});
