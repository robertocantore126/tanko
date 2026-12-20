// These functions are sent to the website's own page and run there, so each must
// stand alone: nothing from this file or Tanko is within their reach.

export function look() {
  const d = document;
  return {
    old: !!window.__tankoOld, ready: d.readyState, url: location.href, title: d.title,
    failed: location.protocol === 'chrome-error:', why: location.protocol === 'chrome-error:' && d.body?.innerText.replace(/\s+/g, ' ').slice(0, 200),
    check: !!(window.wrappedJSObject || window)._cf_chl_opt || /^\s*(just a moment|attention required|ddos-guard)/i.test(d.title),
    status: performance.getEntriesByType('navigation')[0]?.responseStatus || 200,
    type: d.contentType,
  };
}

// The open page as it stands, with the real sizes of its images.
export async function take(full) {
  const d = document;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  if (full) {
    for (let i = 0; i < 40 && d.readyState !== 'complete'; i++) await pause(200);
    // Lazy images and late scripts: walk down the page once.
    const end = Date.now() + 6000;
    for (let y = 0; y < d.documentElement.scrollHeight && Date.now() < end; y += innerHeight * 0.9) { scrollTo(0, y); await pause(70); }
    await pause(600);
    scrollTo(0, 0);
  }
  if (!/html/.test(d.contentType)) return { html: d.body?.innerText || '', data: [] };
  const copy = d.documentElement.cloneNode(true);
  const real = [...d.querySelectorAll('img')];
  copy.querySelectorAll('img').forEach((img, i) => {
    const r = real[i];
    if (r?.naturalWidth) img.setAttribute('data-tanko-size', `${r.naturalWidth}x${r.naturalHeight}`);
    if (/^https?:/.test(r?.currentSrc)) img.setAttribute('data-tanko-src', r.currentSrc);
  });
  // Left on ordinary pages once a check is passed; they would be taken for the check itself.
  copy.querySelectorAll('script').forEach((x) => { if (/challenge-platform/.test(x.src + x.textContent)) x.remove(); });
  const data = [];
  if (full) {
    const files = new Set(performance.getEntriesByType('resource')
      .filter((e) => /fetch|xmlhttprequest/.test(e.initiatorType) && new URL(e.name).origin === location.origin).map((e) => e.name));
    await Promise.all([...files].slice(0, 12).map(async (url) => {
      try {
        const r = await Promise.race([(globalThis.content?.fetch || fetch)(url), pause(8000).then(() => { throw new Error('late'); })]);
        const text = /json/i.test(r.headers.get('content-type') || '') ? await r.text() : '';
        if (text && text.length < 8e6) data.push(text);
      } catch { /* not needed */ }
    }));
  }
  return { html: copy.outerHTML, data };
}

export async function get(url) {
  // In a Firefox extension only content.fetch asks the way the page itself would.
  const late = new Promise((_, fail) => setTimeout(() => fail(new Error('The site did not answer in time.')), 20000));
  const r = await Promise.race([(globalThis.content?.fetch || fetch)(url), late]);
  const policy = r.headers.get('referrer-policy');
  return { status: r.status, url: r.url, type: r.headers.get('content-type') || '', policy, html: (await r.text()).slice(0, 12e6) };
}
