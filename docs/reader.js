import { morePages } from './core/sources.js';
import { net } from './net.js';
import { store, save, setProgress } from './store.js';
import { h, toast } from './dom.js';

const LAYOUTS = [['strip', 'Long strip'], ['single', 'One page'], ['double', 'Two pages']];
const DIRECTIONS = [['rtl', 'Right to left'], ['ltr', 'Left to right']];
const FITS = [['height', 'Whole page'], ['width', 'Full width']];
const GAPS = [[false, 'No gap'], [true, 'Gap']];

const MAX_ZOOM = 5;
let stripZoom = 1; // a long strip keeps its size from one chapter to the next

export function openReader(root, chapter, { open, exit, foundNext, fix, trust, reopen }) {
  const stop = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: stop.signal });
  const host = new URL(chapter.url).host;
  const modeKey = chapter.series?.url || host;
  const { layout, direction, fit, gap } = store.settings;
  const mode = { layout, direction, fit, gap, ...store.modes[modeKey] };
  const hidden = new Set(store.hidden[host] || []);

  let pages = [];
  let current = 0;
  let nextChapter = chapter.nextChapter;
  let complete = !chapter.nextPage;
  let atEnd = false;
  let frame = 0;
  let hudTimer;
  let goal = null;
  let zoom = 1;
  let clickTimer;
  let aim = null;
  let fromCorner = false; // a page was turned zoomed in, and nobody has moved it yet

  const stage = h('.stage', { tabIndex: -1 });
  const slider = h('input', { type: 'range', min: 0, 'aria-label': 'Page' });
  const count = h('span.count');
  const picker = h('select', { 'aria-label': 'Chapter', onchange: () => open(picker.value) },
    chapter.chapters.map((c) => h('option', { value: c.url, selected: c.url === chapter.url }, c.title)));
  const panel = h('.panel', { hidden: true });
  const zoomLabel = h('button.level', { onclick: () => zoomTo(1), title: 'Back to normal size ( 0 )' }, '100%');
  const hud = h('.hud',
    h('.bar.upper',
      h('button', { onclick: exit, title: 'Leave the reader (Esc)' }, 'Back'),
      h('.names', h('strong', chapter.series?.title || chapter.title), chapter.note && h('span.note', chapter.note)),
      chapter.chapters.some((c) => c.url === chapter.url) && picker),
    h('.bar.lower',
      h('button', { disabled: !chapter.prevChapter, onclick: () => open(chapter.prevChapter), title: 'Previous chapter ( [ )' }, 'Previous'),
      count, slider,
      h('.zoom', { role: 'group', 'aria-label': 'Zoom' },
        h('button', { onclick: () => zoomTo(zoom / 1.25), title: 'Zoom out ( - )', 'aria-label': 'Zoom out' }, '−'),
        zoomLabel,
        h('button', { onclick: () => zoomTo(zoom * 1.25), title: 'Zoom in ( + )', 'aria-label': 'Zoom in' }, '+')),
      h('button.full', { onclick: toggleFull, title: 'Full screen (F)' }, 'Full screen'),
      h('button', { onclick: () => { panel.hidden = !panel.hidden; } }, 'Layout'),
      h('button', { onclick: goNext, title: 'Next chapter ( ] )' }, 'Next')),
    panel);
  const doubts = {
    same: 'Every page here is the same picture, so these may not be the real pages.',
    small: 'These images are very small, so they may not be the real pages.',
    repeated: 'Another chapter has these same images, so they may not be the real pages.',
  };
  const warning = doubts[chapter.doubt] && h('.warning', { role: 'alert' }, h('p', doubts[chapter.doubt]),
    h('.actions', fix && h('button.primary', { onclick: fix }, 'Fix this site'),
      h('button', { onclick: () => { trust(); warning.remove(); } }, 'They are right')));
  let skipped = chapter.skipped || 0;
  root.replaceChildren(...[stage, hud, warning].filter(Boolean));

  function choices(label, key, options) {
    return h('fieldset', h('legend', label), options.map(([v, text]) => h('button', {
      'aria-pressed': String(mode[key] === v),
      onclick: () => {
        mode[key] = v;
        setZoom(mode.layout === 'strip' ? stripZoom : 1);
        store.modes[modeKey] = { ...mode };
        Object.assign(store.settings, mode);
        save();
        drawPanel();
        draw();
      },
    }, text)));
  }

  function drawPanel() {
    const strip = mode.layout === 'strip';
    panel.replaceChildren(...[
      choices('Layout', 'layout', LAYOUTS),
      strip ? choices('Between pages', 'gap', GAPS) : choices('Direction', 'direction', DIRECTIONS),
      !strip && choices('Size', 'fit', FITS),
      h('button.quiet', { onclick: hideCurrent }, 'Never show this image again'),
      skipped > 0 && h('button.quiet', { onclick: () => { trust(); reopen(); } },
        `Show ${skipped === 1 ? 'the image' : `the ${skipped} images`} also found in other chapters`),
      fix && h('button.quiet', { onclick: fix }, 'Wrong pages? Fix this site'),
    ].filter(Boolean));
  }

  function makePage(p) {
    const page = { ...p };
    page.box = h('.page');
    page.img = h('img', { alt: '' });
    page.box.append(page.img);
    if (p.w && p.h) page.box.style.aspectRatio = `${p.w} / ${p.h}`;
    // The same address: some servers refuse one with anything added.
    const again = () => { page.img.removeAttribute('src'); page.load(); };
    page.load = () => { if (!page.img.src) page.img.src = net.img(page.src, chapter.url, page.policy); };
    on(page.img, 'load', () => {
      page.w = page.img.naturalWidth;
      page.h = page.img.naturalHeight;
      page.box.classList.add('ready');
      page.box.style.aspectRatio = '';
      // Tracking pixels and icons that slipped through.
      if (page.w < 130 && page.h < 130) return drop(page);
      if (mode.layout === 'double' && !atEnd) draw();
      if (fromCorner) corner();
      if (pages[spread(current).at(-1)] === page) tell();
    });
    on(page.img, 'error', () => {
      if (page.box.querySelector('.broken')) return;
      // Phones lose a request now and then: ask once more before saying so.
      if (!page.again) { page.again = true; setTimeout(again, 1200); return; }
      page.box.append(h('.broken', h('p', 'This page did not load.'), h('button', {
        onclick: () => {
          page.box.querySelector('.broken').remove();
          again();
        },
      }, 'Try again'), h('a', { href: chapter.url, target: '_blank', rel: 'noreferrer' }, 'See if it loads on the site')));
    });
    return page;
  }

  function drop(page) {
    const i = pages.indexOf(page);
    if (i < 0) return;
    pages.splice(i, 1);
    page.box.remove();
    if (i < current) current--;
    current = Math.max(0, Math.min(current, pages.length - 1));
    if (mode.layout === 'strip') tell(); else draw();
  }

  function hideCurrent() {
    const page = pages[current];
    if (!page) return;
    (store.hidden[host] ||= []).push(page.src);
    save();
    drop(page);
    toast('Hidden on this site from now on');
  }

  function add(list) {
    const fresh = list.filter((p) => !hidden.has(p.src)).map(makePage);
    pages.push(...fresh);
    if (mode.layout !== 'strip') return draw();
    for (const p of fresh) {
      stage.insertBefore(p.box, stage.lastChild);
      near.observe(p.box);
    }
    tell();
  }

  // Strip: start loading pages well before they scroll into view.
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) pages.find((p) => p.box === e.target)?.load();
  }, { root: stage, rootMargin: '250% 0px' });

  function endCard() {
    if (!complete) return h('.end', h('p', 'Finding more pages'));
    return h('.end',
      h('p', `End of ${chapter.title}`),
      nextChapter ? h('button.primary', { onclick: goNext }, 'Next chapter') : h('p.note', 'No next chapter found.'),
      h('button', { onclick: exit }, chapter.series ? 'Back to the series' : 'Back to home'));
  }

  // The pages on screen together: wide spreads and the first page stand alone.
  function spread(i) {
    if (mode.layout !== 'double') return [i];
    const wide = (k) => pages[k].w > pages[k].h;
    for (let k = 0; k < pages.length;) {
      const pair = k > 0 && !wide(k) && k + 1 < pages.length && !wide(k + 1);
      if (i <= k + (pair ? 1 : 0)) return pair ? [k, k + 1] : [k];
      k += pair ? 2 : 1;
    }
    return [i];
  }

  function draw() {
    Object.assign(root.dataset, { layout: mode.layout, fit: mode.fit, dir: mode.direction, gap: mode.gap });
    slider.dir = mode.layout === 'strip' ? 'ltr' : mode.direction;
    near.disconnect();
    if (mode.layout === 'strip') {
      stage.replaceChildren(...pages.map((p) => p.box), endCard());
      pages[current]?.load();
      jump(current);
      pages.forEach((p) => near.observe(p.box));
    } else if (atEnd) {
      stage.replaceChildren(endCard());
    } else {
      const shown = spread(current);
      stage.replaceChildren(...shown.map((i) => pages[i]?.box).filter(Boolean));
      for (let i = shown[0] - 1; i <= shown.at(-1) + 4; i++) pages[i]?.load();
    }
    tell();
  }

  function tell() {
    const last = spread(current).at(-1);
    slider.max = Math.max(0, pages.length - 1);
    slider.value = current;
    count.textContent = `${last === current ? current + 1 : `${current + 1}–${last + 1}`} / ${pages.length}${complete ? '' : '+'}`;
    // While pages are still being found, the last one is not known yet.
    if (pages.length) setProgress(chapter.url, last, complete ? pages.length : pages.length + 1, pages[last].box.classList.contains('ready'));
  }

  function jump(i) {
    current = Math.max(0, Math.min(i, pages.length - 1));
    atEnd = false;
    goal = null;
    stage.scrollTop = mode.layout === 'strip' && current ? pages[current].box.offsetTop : 0;
  }

  function setZoom(z) {
    zoom = Math.abs(z - 1) < 0.02 ? 1 : Math.max(1, Math.min(z, MAX_ZOOM));
    if (mode.layout === 'strip') stripZoom = zoom;
    stage.style.setProperty('--zoom', zoom);
    stage.classList.toggle('zoomed', zoom > 1);
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  }

  // Change the size and keep the point at (x, y) of the screen where it is.
  function zoomTo(z, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    if (atEnd && mode.layout !== 'strip') return;
    const boxes = mode.layout === 'strip' ? pages.map((p) => p.box) : [...stage.querySelectorAll('.page')];
    const gapTo = (r) => Math.max(r.top - y, 0, y - r.bottom) + Math.max(r.left - x, 0, x - r.right);
    // Still zooming at the same spot: keep the first aim. A page smaller than the
    // screen is centred, so it cannot follow the mouse until it has grown.
    const same = aim?.box.isConnected && Math.hypot(aim.x - x, aim.y - y) < 3 &&
      Math.abs(aim.left - stage.scrollLeft) < 2 && Math.abs(aim.top - stage.scrollTop) < 2;
    if (!same) {
      let was;
      aim = null;
      for (const b of boxes) {
        const r = b.getBoundingClientRect();
        if (!aim || gapTo(r) < gapTo(was)) [aim, was] = [{ box: b }, r];
      }
      if (aim) Object.assign(aim, { x, y, across: (x - was.left) / was.width, down: (y - was.top) / was.height });
    }
    goal = null;
    setZoom(z);
    if (!aim) return;
    const now = aim.box.getBoundingClientRect();
    stage.scrollTo({
      left: stage.scrollLeft + now.left + aim.across * now.width - x,
      top: stage.scrollTop + now.top + aim.down * now.height - y,
      behavior: 'instant',
    });
    Object.assign(aim, { left: stage.scrollLeft, top: stage.scrollTop });
  }

  // Zoomed in: look around the page first, turn it only from its edge.
  function sideways(dir) {
    const left = stage.scrollLeft;
    const limit = stage.scrollWidth - stage.clientWidth;
    if (zoom > 1 && (dir > 0 ? left < limit - 2 : left > 2)) return stage.scrollBy({ left: dir * 200 });
    const rtl = mode.direction === 'rtl' && mode.layout !== 'strip';
    move(rtl ? -dir : dir);
  }

  // Where reading a page begins: its top right, or top left.
  function corner() {
    stage.scrollTo({ left: mode.direction === 'rtl' ? stage.scrollWidth : 0, top: 0, behavior: 'instant' });
  }

  function goTo(i, keepZoom) {
    if (mode.layout !== 'strip' && !keepZoom) setZoom(1);
    jump(spread(i)[0]);
    if (mode.layout === 'strip') tell(); else draw();
    fromCorner = !!keepZoom && zoom > 1;
    if (fromCorner) corner();
  }

  function move(dir, keepZoom) {
    if (mode.layout === 'strip') {
      // Pressed again mid-scroll: continue from where that scroll was heading.
      const limit = stage.scrollHeight - stage.clientHeight;
      goal = Math.max(0, Math.min((goal ?? stage.scrollTop) + dir * stage.clientHeight * 0.85, limit));
      return stage.scrollTo({ top: goal, behavior: 'smooth' });
    }
    if (atEnd) {
      if (dir > 0) return complete && goNext();
      atEnd = false;
      return draw();
    }
    const shown = spread(current);
    const to = dir > 0 ? shown.at(-1) + 1 : shown[0] - 1;
    if (to < 0) return;
    if (to >= pages.length) { atEnd = true; setZoom(1); return draw(); }
    goTo(to, keepZoom);
  }

  function goNext() {
    if (nextChapter) open(nextChapter); else toast('No next chapter found');
  }

  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  function showHud(show) {
    clearTimeout(hudTimer);
    hud.classList.toggle('off', !show);
    if (!show) panel.hidden = true;
  }

  on(stage, 'scroll', () => {
    if (mode.layout !== 'strip' || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const line = stage.scrollTop + stage.clientHeight / 2;
      let i = pages.findIndex((p) => p.box.offsetTop + p.box.offsetHeight > line);
      const bottom = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4;
      if (i < 0 || bottom) i = pages.length - 1;
      if (i !== current) { current = i; tell(); }
    });
  });

  for (const type of ['scrollend', 'wheel', 'pointerdown']) on(stage, type, () => { goal = null; if (type !== 'scrollend') fromCorner = false; });

  // Ctrl and the wheel, which is also what a trackpad pinch sends.
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const step = Math.max(-60, Math.min(60, e.deltaMode ? e.deltaY * 30 : e.deltaY));
    zoomTo(zoom * Math.exp(-step / 260), e.clientX, e.clientY);
  }, { passive: false, signal: stop.signal });

  // Two fingers.
  let pinch = null;
  const fingers = ([a, b]) => ({ far: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  on(stage, 'touchstart', (e) => { pinch = e.touches.length === 2 ? { ...fingers(e.touches), zoom } : null; });
  on(stage, 'touchend', () => { pinch = null; });
  stage.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const at = fingers(e.touches);
    stage.scrollBy({ left: pinch.x - at.x, top: pinch.y - at.y, behavior: 'instant' });
    Object.assign(pinch, { x: at.x, y: at.y });
    zoomTo(pinch.zoom * at.far / pinch.far, at.x, at.y);
  }, { passive: false, signal: stop.signal });

  // Drag a zoomed page with the mouse. Fingers already scroll it.
  let drag = null;
  on(stage, 'dragstart', (e) => e.preventDefault()); // the browser's own "drag this picture"
  let dragged = false;
  on(stage, 'pointerdown', (e) => {
    dragged = false;
    const onBar = e.clientX >= stage.clientWidth || e.clientY >= stage.clientHeight;
    if (zoom === 1 || e.pointerType === 'touch' || e.button || onBar || e.target.closest('button, a')) return;
    drag = { x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
  });
  on(stage, 'pointermove', (e) => {
    if (!drag) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    if (!dragged) {
      dragged = true;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
    }
    stage.scrollTo({ left: drag.left - dx, top: drag.top - dy, behavior: 'instant' });
  });
  for (const type of ['pointerup', 'pointercancel']) {
    on(stage, type, () => { drag = null; stage.classList.remove('dragging'); });
  }

  on(stage, 'click', (e) => {
    if (dragged || e.target.closest('button, a')) return;
    const x = e.clientX / stage.clientWidth;
    // Zoomed in, a finger on the side still turns the page. With a mouse it would
    // get in the way of the double click that zooms out.
    const stay = zoom > 1 && e.pointerType !== 'touch';
    if (mode.layout === 'strip' || stay || (x > 0.3 && x < 0.7)) {
      // Wait a moment: a second click means zoom, not the bars.
      clearTimeout(clickTimer);
      if (e.detail > 1) {
        if (e.detail === 2) zoomTo(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY);
        return;
      }
      clickTimer = setTimeout(() => showHud(hud.classList.contains('off')), 230);
      return;
    }
    const forward = mode.direction === 'rtl' ? x < 0.5 : x > 0.5;
    move(forward ? 1 : -1, true);
  });

  on(slider, 'input', () => goTo(Number(slider.value)));

  on(document, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'SELECT') return;
    if (e.target === slider && e.key.startsWith('Arrow')) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return;
    const act = {
      ArrowRight: () => sideways(1), ArrowLeft: () => sideways(-1),
      '+': () => zoomTo(zoom * 1.25), '=': () => zoomTo(zoom * 1.25), '-': () => zoomTo(zoom / 1.25), 0: () => zoomTo(1),
      ArrowDown: () => stage.scrollBy({ top: 160 }), ArrowUp: () => stage.scrollBy({ top: -160 }),
      ' ': () => move(e.shiftKey ? -1 : 1), PageDown: () => move(1), PageUp: () => move(-1),
      Home: () => goTo(0), End: () => goTo(pages.length - 1),
      ']': goNext, '[': () => chapter.prevChapter && open(chapter.prevChapter),
      f: toggleFull, m: () => showHud(hud.classList.contains('off')),
      Escape: () => {
        if (!panel.hidden) panel.hidden = true;
        else if (zoom > 1 && mode.layout !== 'strip') zoomTo(1);
        else exit();
      },
    }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  });

  const saved = store.progress[chapter.url];
  pages = chapter.pages.filter((p) => !hidden.has(p.src)).map(makePage);
  current = saved && saved.page < saved.total - 1 ? Math.max(0, Math.min(saved.page, pages.length - 1)) : 0;
  drawPanel();
  if (mode.layout === 'strip') setZoom(stripZoom);
  draw();
  stage.focus();
  hudTimer = setTimeout(() => { if (panel.hidden) showHud(false); }, 2600);

  if (!complete) {
    (async () => {
      try {
        for await (const more of morePages(chapter, net, stop.signal)) {
          if (stop.signal.aborted) return;
          nextChapter = more.nextChapter || nextChapter;
          foundNext(nextChapter);
          add(more.pages);
        }
      } catch (e) { if (!stop.signal.aborted) toast(e.message); }
      if (stop.signal.aborted) return;
      complete = true;
      if (mode.layout === 'strip') { stage.lastChild.replaceWith(endCard()); tell(); } else draw();
    })();
  }

  return {
    busy() { root.classList.add('busy'); },
    skip(test) {
      const gone = pages.filter(test);
      skipped += gone.length;
      gone.forEach(drop);
      drawPanel();
    },
    close() {
      stop.abort();
      near.disconnect();
      clearTimeout(hudTimer);
      clearTimeout(clickTimer);
      cancelAnimationFrame(frame);
      root.classList.remove('busy');
      root.replaceChildren();
    },
  };
}
