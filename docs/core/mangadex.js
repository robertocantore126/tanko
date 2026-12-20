// MangaDex has a public API for readers, so it is used instead of the website.
const API = 'https://api.mangadex.org';
const SITE = 'https://mangadex.org';
const RATING = 'contentRating[]=safe&contentRating[]=suggestive';

export const match = (url) => /^(www\.)?mangadex\.org$/.test(new URL(url).hostname);

const pick = (obj, lang) => obj?.[lang] || obj?.en || Object.values(obj || {})[0] || '';
const rel = (item, type) => item.relationships?.find((r) => r.type === type);

function coverOf(manga, size) {
  const file = rel(manga, 'cover_art')?.attributes?.fileName;
  return file ? `https://uploads.mangadex.org/covers/${manga.id}/${file}.${size}.jpg` : null;
}

function chapterItem(c, lang) {
  const a = c.attributes;
  const group = rel(c, 'scanlation_group')?.attributes?.name;
  const number = parseFloat(a.chapter);
  return {
    url: `${SITE}/chapter/${c.id}`, number,
    title: [a.chapter ? `Chapter ${a.chapter}` : 'Oneshot', a.title].filter(Boolean).join(': '),
    note: group || '', lang,
  };
}

async function feed(id, net) {
  const lang = net.language;
  const list = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const r = await net.json(`${API}/manga/${id}/feed?limit=500&offset=${offset}&translatedLanguage[]=${lang}` +
      `&order[volume]=asc&order[chapter]=asc&includes[]=scanlation_group&includeExternalUrl=0&${RATING}`);
    list.push(...r.data.filter((c) => c.attributes.pages > 0));
    if (offset + 500 >= r.total) break;
  }
  // Several groups may translate one chapter: keep the first.
  const seen = new Set();
  return list.filter((c) => {
    const n = c.attributes.chapter;
    if (n == null) return true;
    if (seen.has(n)) return false;
    seen.add(n);
    return true;
  }).map((c) => chapterItem(c, lang)).sort((a, b) => (a.number || 0) - (b.number || 0));
}

const blank = (url) => ({
  url, site: 'MangaDex', title: 'MangaDex', cover: null, description: '', pages: [], chapters: [], cards: [],
  series: null, nextPage: null, nextChapter: null, prevChapter: null, nextList: null,
  search: { action: `${SITE}/search`, param: 'q' },
});

async function loadSeries(id, net) {
  const { data } = await net.json(`${API}/manga/${id}?includes[]=cover_art`);
  return {
    ...blank(`${SITE}/title/${id}`), kind: 'series', title: pick(data.attributes.title, net.language),
    cover: coverOf(data, 512), description: pick(data.attributes.description, net.language).slice(0, 600),
    chapters: await feed(id, net),
  };
}

async function loadChapter(id, net) {
  const [{ data }, home] = await Promise.all([
    net.json(`${API}/chapter/${id}?includes[]=scanlation_group&includes[]=manga`),
    net.json(`${API}/at-home/server/${id}`),
  ]);
  const manga = rel(data, 'manga');
  const item = chapterItem(data, data.attributes.translatedLanguage);
  const chapters = manga ? await feed(manga.id, { ...net, json: net.json, language: item.lang }) : [];
  const at = chapters.findIndex((c) => c.url === item.url || c.number === item.number);
  return {
    ...blank(item.url), kind: 'chapter', title: item.title, note: item.note, chapters,
    pages: home.chapter.data.map((f) => ({ src: `${home.baseUrl}/data/${home.chapter.hash}/${f}`, w: 0, h: 0 })),
    series: manga && { url: `${SITE}/title/${manga.id}`, title: pick(manga.attributes?.title, net.language) },
    nextChapter: at >= 0 ? chapters[at + 1]?.url || null : null,
    prevChapter: at > 0 ? chapters[at - 1].url : null,
  };
}

async function browse(url, net) {
  const u = new URL(url);
  const q = u.searchParams.get('q') || '';
  const offset = Number(u.searchParams.get('offset')) || 0;
  const r = await net.json(`${API}/manga?limit=40&offset=${offset}&includes[]=cover_art&hasAvailableChapters=true` +
    `&availableTranslatedLanguage[]=${net.language}&${RATING}` +
    (q ? `&title=${encodeURIComponent(q)}&order[relevance]=desc` : '&order[followedCount]=desc'));
  const more = new URL(`${SITE}/search`);
  if (q) more.searchParams.set('q', q);
  more.searchParams.set('offset', offset + 40);
  return {
    ...blank(url), kind: 'browse', title: q ? `“${q}” on MangaDex` : 'Popular on MangaDex',
    cards: r.data.map((m) => ({
      url: `${SITE}/title/${m.id}`, title: pick(m.attributes.title, net.language), cover: coverOf(m, 256),
    })),
    nextList: offset + 40 < Math.min(r.total, 9900) ? more.href : null,
  };
}

export async function load(url, net) {
  const [, type, id] = /^\/(title|chapter)\/([0-9a-f-]{36})/.exec(new URL(url).pathname) || [];
  if (type === 'title') return loadSeries(id, net);
  if (type === 'chapter') return loadChapter(id, net);
  return browse(url, net);
}
