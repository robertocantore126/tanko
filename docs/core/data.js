// Many sites send an empty page plus a data file. This finds the list of image
// addresses in such data that belongs to the chapter being opened.
const IMAGE = /\.(jpe?g|png|webp|avif|gif)(?=$|[?#])/i;
const FIELDS = ['url', 'src', 'image', 'img', 'path', 'link', 'original', 'full'];
const NAMES = /^(id|hid|slug|number|num|chap|chapter|chapter_?(id|number|num|slug)|chapterId|chapterNumber)$/i;

const plain = (s) => String(s).toLowerCase().replace(/^(\d+)-(\d+)$/, '$1.$2');

function address(item) {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return null;
  const key = FIELDS.find((f) => typeof item[f] === 'string');
  return key ? item[key] : null;
}

// Every list made only of addresses, with the names found on the way down to it.
function lists(node, names, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14 || out.length > 20000) return;
  if (Array.isArray(node)) {
    const urls = node.map(address);
    if (node.length && urls.every((u) => u && /^(https?:)?\/{1,2}[^/\s]/.test(u) && !/\s/.test(u))) {
      out.push({ urls, names });
      return;
    }
    for (const x of node) lists(x, names, out, depth + 1);
    return;
  }
  const own = Object.entries(node).filter(([k, v]) => NAMES.test(k) && (typeof v === 'string' || typeof v === 'number')).map(([, v]) => plain(v));
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') lists(v, [...names, ...own, plain(k)], out, depth + 1);
}

export function dataPages(url, texts) {
  const found = [];
  for (const text of texts) {
    try { lists(JSON.parse(text), [], found); } catch { /* not data */ }
  }
  if (!found.length) return [];
  const u = new URL(url);
  const parts = [...u.pathname.split('/').filter(Boolean), ...u.searchParams.values()].map((p) => plain(decodeURIComponent(p)));
  // "/230/1": the chapter comes before the page, so earlier parts weigh more.
  const score = (l) => parts.reduce((n, p, i) => n + (l.names.includes(p) ? 2 ** (parts.length - i) : 0), 0);
  const ranked = found.map((l) => ({ ...l, score: score(l), images: l.urls.filter((x) => IMAGE.test(x)).length / l.urls.length }))
    .sort((a, b) => b.score - a.score || b.images - a.images || b.urls.length - a.urls.length);
  const [best, second] = ranked;
  // Without a match, only a list that is alone and clearly images will do.
  const sure = best.score > 0 ? best.score > (second?.score || 0) || best.images > 0.5 || found.length === 1
    : best.images > 0.8 && best.urls.length >= 3 && !(second?.images > 0.8 && second.urls.length >= 3);
  return sure ? [...new Set(best.urls.map((x) => new URL(x, url).href))] : [];
}
