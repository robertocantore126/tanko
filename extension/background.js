// What a website may not do by itself, done for one website only: Tanko.
// Every message comes through bridge.js, which runs on Tanko's own address.
import { look, take, get } from './site.js';

const SITE = 'https://robertocantore126.github.io/tanko/';
const tools = { look, take, get };
const workers = new Map(); // Tanko's tab -> { tab, failed, front, timer }: the tab where a website is opened

const isWeb = (url) => /^https?:\/\//i.test(url);
function must(url) {
  if (!isWeb(url)) throw new Error('Only web addresses can be opened.');
  return url;
}

function rest(home, w) {
  clearTimeout(w.timer);
  w.timer = setTimeout(() => { if (w.front) rest(home, w); else if (w.tab != null) browser.tabs.remove(w.tab).catch(() => {}); }, 90000);
}

const actions = {
  async visit(home, { url }) {
    must(url);
    let w = workers.get(home);
    if (!w) workers.set(home, w = { tab: null });
    w.failed = null;
    if (w.tab != null) {
      // So that the page being left is not taken for the new one.
      await browser.tabs.executeScript(w.tab, { code: 'window.__tankoOld = 1', runAt: 'document_start' }).catch(() => {});
      w.failed = null;
      await browser.tabs.update(w.tab, { url }).catch(() => { w.tab = null; });
    }
    if (w.tab == null) w.tab = (await browser.tabs.create({ url, active: false })).id;
    rest(home, w);
  },

  // Run one of the functions of site.js in the website's page. Nothing else can be run there.
  async run(home, { name, args }) {
    const w = workers.get(home);
    if (w?.failed) throw new Error(w.failed);
    if (!w || w.tab == null || !Object.hasOwn(tools, name)) throw new Error('No site is open.');
    rest(home, w);
    const [value] = await browser.tabs.executeScript(w.tab, {
      code: `(${tools[name]})(${args.map((a) => JSON.stringify(a)).join()})`, runAt: 'document_start',
    });
    return value ?? null;
  },

  async show(home, { top }) {
    const w = workers.get(home);
    if (!w) return;
    if (top == null) {
      if (w.front) await browser.tabs.update(home, { active: true });
      w.front = false;
    } else if (w.tab != null) {
      w.front = true;
      await browser.tabs.update(w.tab, { active: true });
    }
  },

  // A page as the server sends it, without opening it.
  get: (home, { url }) => get(must(url)),

  // MangaDex has a public API for programs, and asks them to say what they are.
  async api(home, { url }) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'api.mangadex.org') throw new Error('Only MangaDex is asked this way.');
    const r = await fetch(url, { credentials: 'omit', headers: { 'User-Agent': 'Tanko/0.1' } }).catch(() => { throw new Error('MangaDex could not be reached.'); });
    if (!r.ok) throw new Error(`MangaDex answered with error ${r.status}.`);
    return r.text();
  },

  // Sync. The key stays here: Tanko's page gives it once and cannot read it back.
  async github(home, { key, path, method, body, accept }) {
    if (!/^\/(user|repos\/[\w-]+\/tanko-sync(\/(contents\/tanko\.json|git\/blobs\/\w+))?)$/.test(path)) throw new Error('Not allowed.');
    key ||= (await browser.storage.local.get('key')).key;
    const r = await fetch(`https://api.github.com${path}`, {
      method, body, cache: 'no-store', credentials: 'omit',
      headers: { accept, authorization: `Bearer ${key}`, 'x-github-api-version': '2022-11-28' },
    });
    return { status: r.status, text: await r.text() };
  },
  keep: (home, { key }) => (key ? browser.storage.local.set({ key }) : browser.storage.local.remove('key')),
};

browser.runtime.onMessage.addListener((m, sender) => {
  if (sender.id !== browser.runtime.id || sender.frameId !== 0 || !sender.tab || !Object.hasOwn(actions, m.what)) return undefined;
  // Errors lose their shape on the way, so send the words.
  return Promise.resolve().then(() => actions[m.what](sender.tab.id, m.args || {}))
    .then((value) => ({ ok: true, value }), (e) => ({ ok: false, value: String(e?.message || e) }));
});

const ownerOf = (tab) => [...workers].find(([, w]) => w.tab === tab);
browser.tabs.onRemoved.addListener((tab) => {
  const mine = workers.get(tab);
  if (mine) {
    clearTimeout(mine.timer);
    workers.delete(tab);
    if (mine.tab != null) browser.tabs.remove(mine.tab).catch(() => {});
  }
  const owner = ownerOf(tab);
  if (owner) Object.assign(owner[1], { tab: null, failed: 'The tab of the site was closed.', front: false });
});
browser.webNavigation.onErrorOccurred.addListener((e) => {
  const owner = e.frameId === 0 && ownerOf(e.tabId);
  // Stopped because another page was asked for: not a failure.
  if (owner && !/ABORT|2152398850/i.test(e.error)) owner[1].failed = 'The site could not be reached.';
});
// Pop-ups of a site that is only being read in the background.
browser.tabs.onCreated.addListener((t) => {
  const owner = t.openerTabId != null && ownerOf(t.openerTabId);
  if (owner && !owner[1].front) browser.tabs.remove(t.id).catch(() => {});
});

// Image servers look at which page asks. Tanko marks each image with the page it
// belongs to (tkref); the mark comes off here and becomes the "Referer" that the
// site's own page would send, with the site's own cookies.
const marked = new Map();
const homes = browser.runtime.getManifest().content_scripts[0].matches.map((m) => m.replace(/\*$/, ''));
const fromTanko = (d) => homes.some((m) => (d.documentUrl || '').replace(/^(http:\/\/localhost):\d+/, '$1').startsWith(m));
const images = { urls: ['<all_urls>'], types: ['image', 'imageset'] };
browser.webRequest.onBeforeRequest.addListener((d) => {
  const at = d.url.lastIndexOf('tkref=');
  if (at < 1 || !fromTanko(d)) return {};
  marked.set(d.requestId, decodeURIComponent(d.url.slice(at + 6)));
  return { redirectUrl: d.url.slice(0, at - 1) };
}, images, ['blocking']);
browser.webRequest.onBeforeSendHeaders.addListener(async (d) => {
  if (!marked.has(d.requestId)) return {};
  const referer = marked.get(d.requestId);
  const headers = d.requestHeaders.filter((h) => !/^(referer|cookie)$/i.test(h.name));
  if (referer) headers.push({ name: 'Referer', value: referer });
  if (/^https:\/\/([\w-]+\.)*mangadex\.org\//.test(d.url)) {
    return { requestHeaders: [...headers.filter((h) => !/^user-agent$/i.test(h.name)), { name: 'User-Agent', value: 'Tanko/0.1' }] };
  }
  const cookies = await browser.cookies.getAll({ url: d.url, firstPartyDomain: null, partitionKey: {} }).catch(() => []);
  if (cookies.length) headers.push({ name: 'Cookie', value: cookies.map((c) => `${c.name}=${c.value}`).join('; ') });
  return { requestHeaders: headers };
}, images, ['blocking', 'requestHeaders']);
for (const end of ['onCompleted', 'onErrorOccurred']) browser.webRequest[end].addListener((d) => { marked.delete(d.requestId); }, images);

browser.browserAction.onClicked.addListener(() => browser.tabs.create({ url: SITE }));
browser.runtime.onInstalled.addListener(({ reason, temporary }) => { if (reason === 'install' && !temporary) browser.tabs.create({ url: SITE }); });
