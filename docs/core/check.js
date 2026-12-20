// Signs that Tanko guessed wrong. Pure functions: the loading code decides what to do about them.

export const isSmall = (w, h) => w > 0 && h > 0 && (Math.max(w, h) <= 330 || Math.min(w, h) < 90 || w / h >= 5);
export const isBig = (w, h) => w >= 400 && h >= 250 && w * h >= 180000 && w / h < 4;

// The first, middle and last of a list stand for the whole.
export const samples = (list) => [...new Set([list[0], list[list.length >> 1], list.at(-1)])].filter((x) => x !== undefined);

// `sizes` are [width, height, bytes] of the samples, null for one that did not load.
// 'dead'  nothing loads: gone, or refused
// 'same'  one picture for every page: a banner instead of the pages
// 'small' icons, not pages
export function verdict(sizes) {
  const known = sizes.filter(Boolean);
  if (!known.length) return 'dead';
  if (known.length >= 3 && known[0][2] > 0 && new Set(known.map(String)).size === 1) return 'same';
  if (known.every(([w, h]) => isSmall(w, h))) return 'small';
  return null;
}

// Runs of chapter numbers missing from a list: [[from, to], ...]. Only for lists
// that do count; years, dates and story names are not gaps.
export function holes(chapters) {
  const whole = [...new Set(chapters.map((c) => Math.floor(c.number)).filter((n) => Number.isFinite(n) && n >= 0))].sort((a, b) => a - b);
  if (whole.length < 4 || whole.at(-1) > 3000) return [];
  const steps = whole.slice(1).map((n, i) => n - whole[i]);
  if (steps.filter((d) => d === 1).length < steps.length * 0.8) return [];
  const found = whole[0] > 2 ? [[1, whole[0] - 1]] : [];
  steps.forEach((d, i) => { if (d > 3) found.push([whole[i] + 1, whole[i + 1] - 1]); });
  return found;
}
