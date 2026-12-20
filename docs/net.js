// The program's way to reach sites: a real browser view behind the window. It
// opens one page of a site, then asks for others the way the site itself does.
import { store } from './store.js';
import { h } from './dom.js';
import { referrerFor } from './core/asking.js';
import { isHumanCheck } from './core/extract.js';
import { look, take, get } from './site.js';

const invoke = (...a) => window.__TAURI__.core.invoke(...a).catch((e) => { throw e instanceof Error ? e : new Error(String(e)); });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (url) => url.replace(/#.*$/, '');
const originOf = (url) => new URL(url).origin;

// On the website an extension does the same work, with a tab instead of a hidden view
// (../tanko-web). It knows the functions of site.js and is only told their names.
const web = window.tankoWeb;
const viaWeb = (fn, args) => invoke('run', { name: fn.name, args });

// Run one of the functions of site.js in the website's page.
const ask = async (fn, ...args) => (web ? viaWeb(fn, args) : JSON.parse(await invoke('ask', { script: `(${fn})(${args.map((a) => JSON.stringify(a)).join()})` }) || 'null'));
let calls = 0;
async function run(fn, ...args) {
  if (web) return viaWeb(fn, args);
  const id = `c${++calls}`;
  await invoke('ask', { script: `(() => { const w = (window.__tanko ||= {}); w.${id} = 0; (${fn})(${args.map((a) => JSON.stringify(a)).join()}).then((v) => { w.${id} = { v }; }, (e) => { w.${id} = { e: String(e?.message || e) }; }); })()` });
  for (const end = Date.now() + 45000; Date.now() < end;) {
    const raw = await invoke('ask', { script: `(() => { const w = window.__tanko, r = w ? w.${id} : undefined; if (r) delete w.${id}; return r === undefined ? -1 : r; })()` });
    const r = JSON.parse(raw || 'null');
    if (r === -1) throw new Error('The site moved to another page while Tanko was reading it.');
    if (r) {
      if (r.e) throw new Error(r.e);
      return r.v;
    }
    await pause(40);
  }
  throw new Error('The site did not answer in time.');
}

// What to show above the website while it is in front.
let front = null;
const bar = h('.frontbar', { hidden: true });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`.frontbar:not([hidden]) { position: fixed; inset: 0; z-index: 9999; background: var(--ground); color: var(--ink); height: 100vh; }
.frontbar > div { min-height: 64px; box-sizing: border-box; display: flex; align-items: center; gap: .75rem; padding: .5rem 1rem; } .frontbar p { margin: 0; flex: 1; min-width: 0; }`);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
document.body.append(bar);
async function bringForward(text, buttons) {
  bar.replaceChildren(h('div', h('p', { role: 'status' }, text), buttons));
  bar.hidden = false;
  await invoke('show', { top: Math.ceil(bar.firstChild.getBoundingClientRect().height) });
}
async function sendBack() {
  front = null;
  bar.hidden = true;
  await invoke('show', { top: null });
}

// Only one page can be open at a time; fetches may share it.
let queue = Promise.resolve();
let busy = new Set();
let now = null; // { asked, landed, url }
const inTurn = (job) => {
  const mine = queue.then(job);
  queue = mine.catch(() => {});
  return mine;
};

async function visit(url) {
  if (front) await front();
  await Promise.allSettled(busy);
  now = null;
  await invoke('ask', { script: 'window.__tankoOld = 1' }).catch(() => {});
  await invoke('visit', { url });
  const began = Date.now();
  let checkSince = 0;
  let given = null;
  try {
    for (;;) {
      await pause(60);
      const s = await ask(look).catch((e) => { if (web && /could not be reached|was closed/.test(e.message)) given ||= e; return null; });
      if (given) throw given;
      if (s && !s.old && s.url !== 'about:blank') {
        if (s.failed) throw Object.assign(new Error('The site could not be reached.'), { hint: s.title && `${s.title}: ${s.why}` });
        if (s.check) {
          // Many checks pass by themselves. If not, it is the reader's turn.
          checkSince ||= Date.now();
          if (bar.hidden && Date.now() - checkSince > 3500) {
            await bringForward(`${new URL(url).host} wants to know that you are a person. Pass the check ${web ? 'in the tab that opened' : 'below'} and Tanko goes on by itself.`, [
              web && h('button.primary', { onclick: () => invoke('show', { top: 0 }) }, 'Go to the check'),
              h('button', { onclick: () => { given = Object.assign(new Error('The site is checking for a human visitor.'), { blocked: true, hint: 'Try again when you want to pass the check.' }); } }, 'Cancel')]);
          }
          continue;
        }
        if (s.ready !== 'loading') {
          now = { asked: new Set([originOf(url)]), landed: originOf(s.url), url: s.url, from: clean(url), status: s.status, type: s.type };
          return now;
        }
      }
      if (!checkSince && Date.now() - began > 30000) throw new Error('The site did not answer in time.');
    }
  } finally { if (!bar.hidden) await sendBack(); }
}

// Some sites mix http and https for the same images: one image, one address.
const secure = (html, url) => (url.startsWith('https:')
  ? html.replace(/((?:src|href)=["']?)http:\/\/([^/"'\s>]+)/gi, (all, a, host) => (a.toLowerCase().startsWith('src') || host === new URL(url).host ? `${a}https://${host}` : all))
  : html);
const withPolicy = (html, policy) => (policy ? `<meta name="referrer" content="${policy.replace(/[^\w, -]/g, '')}">${html}` : html);

async function open(url, full) {
  url = clean(url);
  return inTurn(async () => {
    const at = now && full && (now.from === url || now.url === url) && await ask(look).catch(() => null);
    if (!at || clean(at.url) !== clean(now.url)) await visit(url);
    const page = now;
    if (!full && /html/.test(page.type)) {
      // As the server sent it, which is what Tanko reads best; scripts may be halfway through the open page.
      const r = await run(get, clean(page.url)).catch(() => null);
      if (r && r.status < 400 && !isHumanCheck(r.html, r.status)) return { ...r, html: withPolicy(secure(r.html, r.url), r.policy) };
    }
    const { html, data } = await run(take, !!full);
    return { status: page.status, url: clean(page.url), type: page.type, html: secure(html, page.url), data };
  });
}

// MangaDex has a public API for programs, so the program asks it directly.
const isMangaDex = (url) => /^https:\/\/([\w.-]+\.)?mangadex\.(org|network)([:/]|$)/.test(url);
async function json(url) {
  if (isMangaDex(url)) return JSON.parse(await invoke('api', { url }));
  const r = await page(url);
  if (r.status >= 400) throw new Error(`The site answered with error ${r.status}.`);
  return JSON.parse(r.html);
}

// Another page of the site that is already open.
async function quick(url) {
  const there = now;
  const u = new URL(url);
  const same = new URL(u.pathname + u.search, there.landed).href;
  const job = run(get, same);
  busy.add(job);
  try {
    const r = await job;
    return { ...r, html: withPolicy(secure(r.html, r.url), r.policy) };
  } finally { busy.delete(job); }
}

const guarded = new Set(); // sites that answer only to a page that is open
async function page(url, { render } = {}) {
  url = clean(url);
  if (!render) {
    // Wait for a page that is being opened: it may be the same site.
    await queue;
    const o = originOf(url);
    if (now && (now.landed === o || now.asked.has(o))) {
      const r = await quick(url).catch(() => null);
      if (r && !isHumanCheck(r.html, r.status) && r.status !== 403) return r;
    } else if (web && !guarded.has(o)) {
      // Most sites answer without being opened in a tab.
      if (!web.extension) await invoke('get', { url });
      const r = await invoke('get', { url }).catch(() => null);
      if (r && !isHumanCheck(r.html, r.status) && ![403, 429, 503].includes(r.status)) return { ...r, html: withPolicy(secure(r.html, r.url), r.policy) };
      guarded.add(o);
    }
  }
  return open(url, render);
}

const sizeOf = (src) => new Promise((done) => {
  const img = new Image();
  const timer = setTimeout(() => done(null), 9000);
  const end = (v) => { clearTimeout(timer); done(v); };
  img.onload = () => end([img.naturalWidth, img.naturalHeight, 0]);
  img.onerror = () => end(null);
  img.src = src;
});

// The program takes the mark off again and sends the right "Referer" with the request.
function img(url, from, policy) {
  if (!/^https?:/.test(url)) return url;
  if (isMangaDex(url)) {
    if (!web) return `http://mangadex.localhost/${encodeURIComponent(url)}`;
    // Its page servers want nothing special and refuse an address with anything added.
    if (/\.network$/.test(new URL(url).hostname)) return url;
    policy = 'no-referrer';
  }
  const u = clean(url);
  return `${u}${u.includes('?') ? '&' : '?'}tkref=${encodeURIComponent(referrerFor(url, from, policy))}`;
}

export const net = {
  get language() { return store.settings.language; },
  rule: (host) => store.taught[host] || null,
  page,
  json,
  size: (url, from, policy) => sizeOf(img(url, from, policy)),
  img,
};

// "Full screen" fills the window; the window has to fill the screen as well.
if (!web) document.addEventListener('fullscreenchange', () => invoke('full', { on: !!document.fullscreenElement }));

// "Open the original page": the site itself, to log in or look around.
// GitHub's own pages, in the reader's normal browser.
if (!web) window.tankoOutside = (url) => invoke('outside', { url });
if (!web) window.tankoSite = (url) => {
  let leave;
  const left = new Promise((r) => { leave = r; });
  inTurn(async () => {
    await invoke('visit', { url });
    const close = async () => { if (front === close) { await sendBack(); now = null; leave(); } };
    front = close;
    await bringForward('This is the site itself.', [
      h('button.primary', { onclick: async () => {
        const s = await ask(look).catch(() => null);
        await close();
        if (s) location.hash = `#/open/${encodeURIComponent(clean(s.url))}`;
      } }, 'Read this page'),
      h('button', { onclick: () => invoke('ask', { script: 'history.back()' }) }, 'Back'),
      h('button', { onclick: close }, 'Close')]);
    now = null;
  });
  return left;
};
