// node build.js test && node test/firefox.js <empty folder> [address of a real chapter or series]...
// Real Firefox with its own profile, with the extension, against made-up sites.
// TANKO_LIVE=1 takes the published website and the real extension, and only opens the addresses.
const live = !!process.env.TANKO_LIVE;
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [out, ...sites] = process.argv.slice(2);
mkdirSync(`${out}/profile`, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

// The website, as GitHub Pages will serve it. `?bare` is not needed: without the extension it is another profile's job.
const types = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', html: 'text/html' };
createServer(async (q, s) => {
  const p = new URL(q.url, 'http://x').pathname.replace(/^\/(tanko|other)\//, '') || 'index.html';
  const body = await readFile(new URL(`../docs/${p}`, import.meta.url)).catch(() => null);
  s.statusCode = body ? 200 : 404;
  s.setHeader('content-type', types[p.split('.').at(-1)] || 'text/plain');
  s.end(body);
}).listen(5281);

// A site on another address. Images need the right "Referer" and the cookie of the check.
const imageAsks = [];
let pops = 0;
const asks = {};
let bad = true;
let gone = ''; // what became of /gone/...: '', 'error' or 'front'
createServer((q, s) => {
  const u = new URL(q.url, 'http://127.0.0.1:5282');
  const passed = /passed=1/.test(q.headers.cookie || '');
  s.setHeader('content-type', 'text/html');
  if (u.pathname === '/pop') { pops++; return s.end('advert'); }
  if (u.pathname.startsWith('/img/')) {
    // A bad connection: page 2 comes the second time, the last page never.
    const times = (asks[u.pathname] = (asks[u.pathname] || 0) + 1);
    if (u.pathname === '/img/open-bad/1/2.svg' && times === 1 || u.pathname === '/img/open-bad/1/4.svg' && bad) { s.statusCode = 404; return s.end(); }
    const ok = (q.headers.referer || '').startsWith('http://127.0.0.1:5282/') && (passed || u.pathname.startsWith('/img/open'));
    imageAsks.push([q.url, q.headers.referer, ok]);
    s.setHeader('content-type', 'image/svg+xml');
    if (!ok) s.statusCode = 403;
    return s.end(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#cde"/><text x="60" y="300" font-size="120">${u.pathname}</text></svg>`);
  }
  if (u.pathname === '/') return s.end('<title>Fake site</title><img src="/img/open/9/1.svg"><img src="/img/open/9/2.svg"><a href="/about">About</a>');
  const kind = u.pathname.split('/')[1];
  if (kind === 'gone' && gone === 'error') { s.statusCode = 404; return s.end('<title>Not found</title>'); }
  if (kind === 'gone' && gone === 'front') { s.statusCode = 302; s.setHeader('location', '/'); return s.end(); }
  if (kind === 'gone') return s.end(`<title>Read Manga Online</title><div class="pages">${[1, 2, 3, 4].map((i) => `<img src="/img/open/${i}.svg">`).join('')}</div>`);
  const n = Number(/chapter-(\d)/.exec(u.pathname)?.[1] || 1);
  if (kind === 'guard' && !passed) {
    s.statusCode = 403;
    return s.end('<title>Just a moment...</title><button id=b onclick="document.cookie=\'passed=1;path=/\';location.reload()">I am a person</button>');
  }
  const pages = [1, 2, 3, 4].map((i) => `/img/${kind}/${n}/${i}.svg`);
  const next = n < 3 ? `<a rel="next" href="/${kind}/story/chapter-${n + 1}/">Next chapter</a>` : '';
  if (kind === 'late') {
    return s.end(`<title>Story chapter ${n}</title><div id="r"></div>${next}<script>window.open('/pop');setTimeout(()=>{r.className='pages';r.innerHTML=${JSON.stringify(pages)}.map(p=>'<img src="'+p.replace('late','open')+'">').join('')},300)</script>`);
  }
  return s.end(`<title>Story chapter ${n}</title><div class="pages">${pages.map((p) => `<img src="${p}">`).join('')}</div>${next}`);
}).listen(5282, '127.0.0.1');

const KEY = `github_pat_${'x'.repeat(40)}`;
let file = null;
const shaOf = (b) => createHash('sha1').update(b).digest('hex');
createServer(async (q, s) => {
  let body = '';
  for await (const c of q) body += c;
  const json = (o, code = 200) => { s.statusCode = code; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(o)); };
  if (q.headers.authorization !== `Bearer ${KEY}`) return json({}, 401);
  if (q.url === '/user') return json({ login: 'reader' });
  if (q.url === '/repos/reader/tanko-sync') return json({ private: true });
  if (q.method === 'GET') return file ? json({ sha: shaOf(file), encoding: 'base64', content: file.toString('base64') }) : json({}, 404);
  const b = JSON.parse(body);
  if (file && b.sha !== shaOf(file)) return json({}, 409);
  file = Buffer.from(b.content, 'base64');
  return json({});
}).listen(5283, '127.0.0.1');

writeFileSync(`${out}/profile/user.js`, ['app.update.enabled', 'app.normandy.enabled', 'datareporting.policy.dataSubmissionEnabled', 'browser.shell.checkDefaultBrowser', 'browser.aboutwelcome.enabled', 'datareporting.healthreport.uploadEnabled']
  .map((p) => `user_pref("${p}", false);`).join('\n'));
const fox = spawn('C:/Program Files/Mozilla Firefox/firefox.exe', ['--headless', '--no-remote', '--profile', `${out}/profile`.replaceAll('/', '\\'), '--remote-debugging-port=9333', '--width=1200', '--height=900'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await wait(500);
  ws = await new Promise((r) => { const w = new WebSocket('ws://127.0.0.1:9333/session'); w.onopen = () => r(w); w.onerror = () => r(null); });
}
const asked = new Map();
let id = 0;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'log.entryAdded' && m.params.level === 'error') console.log('   console:', m.params.text?.slice(0, 200));
  const a = asked.get(m.id);
  if (a) { asked.delete(m.id); if (m.type === 'error') a[1](new Error(m.message)); else a[0](m.result); }
};
const bidi = (method, params = {}) => new Promise((r, f) => { asked.set(++id, [r, f]); ws.send(JSON.stringify({ id, method, params })); });
const run = async (context, expression) => {
  const r = await bidi('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression}) ?? null))()`, target: { context }, awaitPromise: true, userActivation: true });
  if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
  return JSON.parse(r.result.value);
};
const tabs = async () => (await bidi('browsingContext.getTree')).contexts;
const picture = async (context, name) => writeFileSync(`${out}/${name}.png`, Buffer.from((await bidi('browsingContext.captureScreenshot', { context })).data, 'base64'));
const until = async (context, test, ms = 25000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await run(context, test).catch(() => false)) return true;
  return false;
};

try {
  await bidi('session.new', { capabilities: {} });
  await bidi('session.subscribe', { events: ['log.entryAdded'] });
  await bidi('webExtension.install', { extensionData: { type: 'path', path: fileURLToPath(new URL(live ? '../extension' : './build/extension', import.meta.url)) } });
  const t = (await bidi('browsingContext.create', { type: 'tab' })).context;
  const at = (hash) => run(t, `(location.hash = ${JSON.stringify(hash)}, 1)`);
  const open = (url) => at(`#/open/${encodeURIComponent(url)}`);
  const reader = `({ pages: document.querySelectorAll('.page').length, ready: document.querySelectorAll('.page.ready').length })`;

  if (live) {
    await bidi('browsingContext.navigate', { context: t, url: 'https://robertocantore126.github.io/tanko/', wait: 'complete' });
    is('the published website finds the extension', await run(t, `!!window.tankoWeb?.extension`), true);
  } else {
  await bidi('browsingContext.navigate', { context: t, url: 'http://localhost:5281/other/', wait: 'complete' });
  await open('http://127.0.0.1:5282/open/story/chapter-1/');
  await until(t, `!!document.querySelector('.failed h1')`);
  is('another address gets nothing from the extension, and says why', await run(t, `document.querySelector('.failed h1')?.textContent`), 'This browser does not have the Tanko extension.');

  await bidi('browsingContext.navigate', { context: t, url: 'http://localhost:5281/tanko/', wait: 'complete' });
  const many = (await tabs()).length;
  await open('http://127.0.0.1:5282/open/story/chapter-1/');
  is('an ordinary chapter opens', [await until(t, `document.querySelectorAll('.page.ready').length >= 1`), (await run(t, reader)).pages], [true, 4]);
  is('without opening a tab', (await tabs()).length, many);
  is('images get the site\'s own "Referer"', imageAsks.filter((x) => !x[2]), []);

  await open('http://127.0.0.1:5282/late/story/chapter-1/');
  is('pages made by scripts: a tab behind Tanko reads them', [await until(t, `document.querySelectorAll('.page.ready').length >= 1`), (await run(t, reader)).pages], [true, 4]);
  await wait(800);
  is('its pop-ups do not stay open', (await tabs()).length <= many + 1, true);

  await open('http://127.0.0.1:5282/guard/story/chapter-1/');
  is('a human check: Tanko says so', await until(t, `!!document.querySelector('.frontbar:not([hidden])')`), true);
  await picture(t, 'check');
  const site = (await tabs()).find((c) => c.url.includes(':5282/guard'));
  await wait(500);
  is('and the site comes forward', [await run(site.context, 'document.visibilityState'), await run(t, 'document.visibilityState')], ['visible', 'hidden']);
  await run(site.context, `(document.getElementById('b').click(), 1)`);
  is('passed by the person, the chapter opens', [await until(t, `document.querySelector('.page.ready img')?.src.includes('/img/guard/1/')`), (await run(t, reader)).pages], [true, 4]);
  is('and Tanko is in front again', await until(t, `document.visibilityState === 'visible'`, 3000), true);
  is('images get the site\'s cookie too', imageAsks.filter((x) => x[0].startsWith('/img/guard') && !x[2]), []);
  await run(t, `([...document.querySelectorAll('button')].find((b) => b.textContent === 'Next').click(), 1)`);
  is('the next chapter needs no new check', [await until(t, `document.querySelector('.page.ready img')?.src.includes('/img/guard/2/')`), await run(t, `!!document.querySelector('.frontbar:not([hidden])')`)], [true, false]);

  const place = () => run(t, `({ said: document.querySelector('.place')?.textContent, go: document.querySelector('.where .primary')?.textContent })`);
  const key = (k, n = 1) => run(t, `(() => { for (let i = 0; i < ${n}; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true })); return 1; })()`);
  await at('#/'); await wait(300);
  await open('http://127.0.0.1:5282/open-bad/story/chapter-1/');
  await until(t, `document.querySelector('.page.ready img')?.src.includes('/img/open-bad/1/')`);
  is('a page that failed once is asked for again', [await until(t, `document.querySelectorAll('.page.ready').length === 3`, 6000), asks['/img/open-bad/1/2.svg']], [true, 2]);
  await key('End'); await wait(3500);
  is('a page that never comes says so', await run(t, `document.querySelectorAll('.broken').length`), 1);
  await at('#/'); await wait(600);
  is('skipping to a last page that was never seen does not finish the chapter', await place(), { said: 'Story chapter 1, page 4 of 4', go: 'Continue' });
  bad = false;
  await run(t, `(document.querySelector('.where .primary').click(), 1)`);
  await until(t, `document.querySelector('.page.ready')`); await key('End'); await until(t, `document.querySelectorAll('.page.ready').length === 4`); await wait(800);
  await at('#/'); await wait(600);
  is('seeing it does', (await place()).go, 'Next chapter');
  await open('http://127.0.0.1:5282/open-bad/story/chapter-1/');
  await until(t, `document.querySelector('.page.ready')`); await wait(800); await at('#/'); await wait(600);
  is('opened again, it goes on from there', await place(), { said: 'Story chapter 1, page 1 of 4', go: 'Continue' });

  const lost = 'http://127.0.0.1:5282/gone/blue-fox-chapter-7/';
  const kept = () => run(t, `({ name: document.querySelector('.kept h2')?.textContent, at: document.querySelector('.kept p')?.textContent, web: decodeURIComponent(document.querySelector('.kept a[target]')?.href || '').split('q=')[1], dex: document.querySelector('.kept .primary')?.textContent })`);
  const wanted = { name: 'Blue fox', at: 'You were at: Blue fox chapter 7, page 3 of 4', web: 'Blue fox chapter 7 manga', dex: 'Search MangaDex' };
  await at('#/'); await wait(300); await open(lost);
  await until(t, `document.querySelector('.page.ready img')?.src.includes('/img/open/1')`); await key('ArrowLeft'); await wait(300);
  await run(t, `(() => { const s = document.querySelector('.lower input'); s.value = 2; s.dispatchEvent(new Event('input')); return 1; })()`); await wait(900);
  await at('#/'); await wait(600);
  is('a site with the same title everywhere: the address gives the name', await run(t, `[document.querySelector('.row .title').textContent, document.querySelector('.place').textContent]`), ['Blue fox', 'Blue fox chapter 7, page 3 of 4']);
  for (const how of ['error', 'front']) {
    gone = how;
    await at('#/'); await wait(300); await open(lost);
    await until(t, `!!document.querySelector('.failed h1')`);
    is(`gone (${how}): it still says where you were`, await kept(), wanted);
  }
  await picture(t, 'gone');
  await at('#/'); await wait(500);
  is('and home still lists it', await run(t, `document.querySelector('.place').textContent`), 'Blue fox chapter 7, page 3 of 4');

  await open('http://127.0.0.1:59999/x/');
  is('a site that is not there', [await until(t, `!!document.querySelector('.failed h1')`), await run(t, `document.querySelector('.failed h1').textContent`)], [true, 'The site could not be reached.']);

  await at('#/'); await wait(500);
  await run(t, `import('./store.js').then(({ store, save }) => { store.library['https://a.test/M'] = { url: 'https://a.test/M', title: 'Mieruko 見える子', site: 'A', hasSeries: false, chapters: [], addedAt: Date.now() }; save(); })`);
  await run(t, `(document.querySelector('button.sync').click(), document.querySelector('.connect input').value = '${KEY}', document.querySelector('.connect button.primary').click(), 1)`);
  is('sync', [await until(t, `document.getElementById('toast').textContent === 'Synced'`), !!file?.includes('Mieruko 見える子')], [true, true]);
  is('the key is not left in the page', await run(t, `JSON.stringify(localStorage).includes('github_pat')`), false);
  const f = JSON.parse(file); f.state.library['https://a.test/P'] = { ...f.state.library['https://a.test/M'], url: 'https://a.test/P', title: 'From the phone' }; f.times['library https://a.test/P'] = Date.now(); file = Buffer.from(JSON.stringify(f));
  await bidi('browsingContext.reload', { context: t, wait: 'complete' });
  await run(t, `(document.querySelector('button.sync').click(), 1)`);
  is('what the phone saved arrives', await until(t, `[...document.querySelectorAll('.title')].some((x) => x.textContent === 'From the phone')`), true);
  is('the page cannot make the extension do other things', await run(t, `Promise.all([window.tankoGitHub('github', { path: '/user/repos', method: 'GET' }), window.tankoGitHub('visit', { url: 'file:///C:/' }), window.tankoGitHub('run', { name: 'constructor', args: [] })].map((p) => p.then(() => 'done', (e) => e.message)))`),
    ['Not allowed.', 'Only web addresses can be opened.', 'The site could not be reached.']);

  }
  let n = 0;
  for (const u of sites) {
    const began = Date.now();
    await at('#/'); await wait(400); await open(u);
    await wait(300);
    const ok = await until(t, `!document.querySelector('.loading') && (document.querySelector('.page.ready') || document.querySelector('.chapters') || document.querySelector('.failed h1') || document.querySelector('.frontbar:not([hidden])')) && 1`, 45000);
    console.log(ok ? 'real' : 'NOTHING', u, Date.now() - began, 'ms', JSON.stringify(await run(t, `({ ...${reader}, chapters: document.querySelectorAll('.chapters li').length, said: document.querySelector('.failed h1, .frontbar:not([hidden]) p')?.textContent })`)));
    await wait(2500);
    console.log('     cover', await run(t, `document.querySelector('.series .art img')?.naturalWidth || 0`));
    await picture(t, `real${++n}`);
    if (await run(t, `!!document.querySelector('.chapters')`)) {
      await run(t, `([...document.querySelectorAll('.chapters li a')].at(-1).click(), 1)`); await wait(300);
      console.log('     first chapter', await until(t, `document.querySelectorAll('.page.ready').length >= 1`, 45000), JSON.stringify(await run(t, reader)));
      console.log('     image address', await run(t, `document.querySelector('.page.ready img').src.replace(/[0-9a-f]{20,}/g, '#').slice(0, 120)`));
      await wait(2500); await picture(t, `real${n}b`);
    }
  }
  await at('#/'); await wait(1500); await picture(t, 'home');
} catch (e) { failed++; console.log('FAIL', e.stack); }
await bidi('browser.close').catch(() => {});
setTimeout(() => { fox.kill(); console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0); }, 1500);
