// What a person taught Tanko about one site. A rule never holds an address to
// fetch, only how to recognise the right things on that site's pages:
// { kinds: { <address or its shape>: kind },
//   chapter: { images: { key, nth? }, next?: { key, label }, render },
//   series:  { list: { key, newestFirst }, render },
//   browse:  { images: { key }, render } }

export const hostOf = (url) => new URL(url).host.replace(/^www\./, '');

const exact = (url) => {
  const u = new URL(url);
  return `=${u.pathname}${u.search}`;
};

// "/read/blue-fox/12?s=1" and "/read/red-owl/7?s=3" have the same shape.
const shape = (url) => {
  const u = new URL(url);
  const parts = u.pathname.split('/').filter(Boolean);
  return `${parts.map((p, i) => (i === 0 && parts.length > 1 ? p : /\d/.test(p) ? '#' : '*')).join('/')}?${[...u.searchParams.keys()].sort()}`;
};

// What this address was taught to be: told for this very page, or for one like it.
export function taughtKind(rule, url) {
  if (!rule) return {};
  const told = rule.kinds[exact(url)];
  return { told, likely: told || rule.kinds[shape(url)] };
}

export function learn(old, url, kind, lesson) {
  const rule = { ...old, kinds: { ...old?.kinds } };
  rule.kinds[exact(url)] = kind;
  if (new URL(url).pathname !== '/' || new URL(url).search) rule.kinds[shape(url)] = kind;
  rule[kind] = lesson;
  return rule;
}
