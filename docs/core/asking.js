// Named so on purpose: ad blockers refuse any script called "referrer".
// What to tell an image server about the page that shows the image. A site can
// declare this itself, and many image servers send something else (a banner, an
// error) when they are told more than a browser would have told them.
const POLICIES = new Set(['no-referrer', 'no-referrer-when-downgrade', 'origin', 'origin-when-cross-origin',
  'same-origin', 'strict-origin', 'strict-origin-when-cross-origin', 'unsafe-url']);

const OLD_NAMES = { never: 'no-referrer', always: 'unsafe-url', default: '', 'origin-when-crossorigin': 'origin-when-cross-origin' };

// The last name we know wins, as in browsers. '' when nothing is declared.
export function policyOf(text) {
  const names = (text || '').toLowerCase().split(',').map((s) => s.trim()).map((s) => OLD_NAMES[s] ?? s);
  return names.filter((s) => POLICIES.has(s)).at(-1) || '';
}

export function referrerFor(image, from, policy) {
  if (!from) return '';
  const page = new URL(from);
  const to = new URL(image);
  const origin = `${page.origin}/`;
  page.hash = page.username = page.password = '';
  const same = page.origin === to.origin;
  const down = page.protocol === 'https:' && to.protocol === 'http:';
  switch (policy) {
    case 'no-referrer': return '';
    case 'unsafe-url': return page.href;
    case 'origin': return origin;
    case 'same-origin': return same ? page.href : '';
    case 'strict-origin': return down ? '' : origin;
    case 'origin-when-cross-origin': return same ? page.href : origin;
    case 'no-referrer-when-downgrade': return down ? '' : page.href;
    default: return same ? page.href : down ? '' : origin;
  }
}
