// "Fix this site": shows everything found on a page and lets the reader point
// at the right part once. The choice is kept as a rule for the whole site.
import { candidates, isHumanCheck } from './core/extract.js';
import { hostOf, learn } from './core/rules.js';
import { net } from './net.js';
import { store, save } from './store.js';
import { h } from './dom.js';

const KINDS = [
  ['chapter', 'Pages to read'],
  ['series', 'The chapter list of one manga'],
  ['browse', 'A list of different manga'],
];

export async function fixView(view, url, { open, guess, current }) {
  const host = hostOf(url);
  let found = null;
  let rendered = false;
  let kind = guess || null;
  let image = null; // { group, nth }
  let list = null;
  let newestFirst = false;
  let next = null;

  const body = h('.fix-steps');
  view.replaceChildren(h('section',
    h('h1', `Fix ${host}`),
    h('p.empty', 'Point at the right thing once. Tanko remembers it for every page of this site.'),
    store.taught[host] && h('.actions', h('button', {
      onclick: () => { delete store.taught[host]; delete store.checked[host]; save(); open(); },
    }, 'Forget the fix for this site'))), body);

  async function read(render) {
    body.replaceChildren(h('p', render ? 'Opening the page in full. This takes a few seconds.' : 'Reading the page'));
    const r = await net.page(url, { render });
    if (!current()) return;
    if (isHumanCheck(r.html, r.status)) throw new Error('This site is checking for a human visitor, so it cannot be read here.');
    if (r.status >= 400) throw new Error(`The site answered with error ${r.status}.`);
    found = candidates(r.html, r.url);
    rendered = !!render;
    image = list = next = null;
    if (!render && !found.images.length && !found.lists.length) return read(true);
    draw();
  }

  const pick = (label, pressed, onclick, ...kids) => h('button.pick', { 'aria-pressed': String(pressed), 'aria-label': label, onclick }, kids);

  function kindStep() {
    return h('section', h('h2', 'What is this page?'),
      h('.actions', KINDS.map(([k, label]) => h('button', {
        'aria-pressed': String(kind === k),
        onclick: () => { kind = k; image = list = next = null; draw(); },
      }, label))));
  }

  function imageStep() {
    const groups = found.images.filter((g) => kind === 'chapter' || g.items.some((i) => i.to));
    const rows = groups.map((g) => {
      const row = h('.group');
      const pictures = g.items.slice(0, 8).map((i, n) => {
        const size = h('span.note');
        const img = h('img', { alt: '', loading: 'lazy', src: net.img(i.src, url, i.policy) });
        const b = pick(`Image ${n + 1}`, image?.group === g && (image.nth == null || image.nth === n),
          () => { image = { group: g, nth: null }; draw(); }, img, size);
        img.addEventListener('load', () => { size.textContent = `${img.naturalWidth} × ${img.naturalHeight}`; });
        img.addEventListener('error', () => b.remove());
        b.dataset.n = n;
        return b;
      });
      row.append(...pictures);
      if (g.items.length > 8) row.append(h('span.note', `and ${g.items.length - 8} more`));
      return row;
    });
    return h('section',
      h('h2', kind === 'chapter' ? 'Click one of the pages' : 'Click one of the covers'),
      h('p.note', 'Images that belong together are in one row. Choosing one chooses its row.'),
      rows.length ? rows : h('p.empty', 'No images found here.'),
      image && kind === 'chapter' && image.group.items.length > 1 && h('section.chosen',
        h('p', image.nth == null ? `Chosen: all ${image.group.items.length} images in the row.` : `Chosen: only image ${image.nth + 1} of the row.`),
        h('.actions', h('button', { 'aria-pressed': String(image.nth == null), onclick: () => { image.nth = null; draw(); } }, 'The whole row'),
          image.group.items.slice(0, 8).map((_, n) => h('button', {
            'aria-pressed': String(image.nth === n), onclick: () => { image.nth = n; draw(); },
          }, `Only image ${n + 1}`)))),
      fullButton());
  }

  function listStep() {
    return h('section',
      h('h2', 'Click the list of chapters'),
      found.lists.length
        ? h('.lists', found.lists.map((g) => pick(`List of ${g.count}`, list === g,
          () => { list = g; newestFirst = g.down; draw(); },
          h('strong', `${g.count} links`), g.sample.map((t) => h('span', t)))))
        : h('p.empty', 'No lists of links found here.'),
      list && h('section.chosen', h('p', `The first one in this list is “${list.sample[0]}”. It is`),
        h('.actions',
          h('button', { 'aria-pressed': String(!newestFirst), onclick: () => { newestFirst = false; draw(); } }, 'The first chapter'),
          h('button', { 'aria-pressed': String(newestFirst), onclick: () => { newestFirst = true; draw(); } }, 'The newest chapter'))),
      fullButton());
  }

  function nextStep() {
    const all = h('.links');
    const fill = (text = '') => all.replaceChildren(...found.links
      .filter((l) => `${l.label} ${l.url}`.toLowerCase().includes(text.toLowerCase())).slice(0, 40)
      .map((l) => pick(l.label || l.url, next === l, () => { next = next === l ? null : l; fill(text); },
        h('strong', l.label || 'No text'), h('span.note', l.url.replace(/^https?:\/\/[^/]+/, '')))));
    fill();
    return h('section',
      h('h2', 'Which link goes to the next page or chapter?'),
      h('p.note', 'Optional. Leave it unless “Next” went to the wrong place.'),
      h('input', { type: 'search', placeholder: 'Filter links', 'aria-label': 'Filter links', oninput: (e) => fill(e.target.value) }),
      all);
  }

  const fullButton = () => !rendered && h('.actions', h('button.quiet', { onclick: () => start(true) }, 'It is not here. Open the page in full'));

  function draw() {
    const y = scrollY;
    const sideways = [...body.querySelectorAll('.group')].map((g) => g.scrollLeft);
    const ready = kind === 'series' ? list : image;
    body.replaceChildren(...[
      kindStep(),
      kind === 'series' ? listStep() : kind && imageStep(),
      kind === 'chapter' && image && nextStep(),
      kind && h('.savebar', h('button.primary', { disabled: !ready, onclick: keep }, 'Save and open'),
        h('span.note', ready ? `Applies to every page of ${host} like this one.` : 'Choose something above first.')),
    ].filter(Boolean));
    body.querySelectorAll('.group').forEach((g, i) => { g.scrollLeft = sideways[i] || 0; });
    scrollTo(0, y);
  }

  function keep() {
    const lesson = { render: rendered };
    if (kind === 'series') lesson.list = { key: list.key, newestFirst };
    else lesson.images = { key: image.group.key, ...(image.nth != null && { nth: image.nth }) };
    if (next) lesson.next = { key: next.key, label: next.label };
    delete store.checked[host];
    store.taught[host] = learn(store.taught[host], url, kind, lesson);
    save();
    open();
  }

  function start(render) {
    read(render).catch((e) => {
      if (current()) body.replaceChildren(h('p', e.message), h('.actions', h('a', { href: url, target: '_blank', rel: 'noreferrer' }, 'Open the original page')));
    });
  }
  start(false);
}
