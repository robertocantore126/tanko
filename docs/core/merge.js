// One reading life on several devices. Every entry (a favorite, a chapter's
// progress, a setting) carries the time it last changed here, and when two
// copies meet the later one wins. Removals leave their time behind, so a
// favorite removed on the phone does not come back from the PC.
// The result does not depend on who syncs first or how often.

const MAPS = ['library', 'reading', 'progress', 'hidden', 'taught', 'checked', 'modes', 'settings'];
const KEEP_REMOVALS = 180 * 864e5;

function* entries(state) {
  for (const m of MAPS) for (const [k, v] of Object.entries(state[m] || {})) if (v != null) yield [`${m} ${k}`, v];
  for (const s of state.sites || []) yield [`sites ${s.url}`, s];
}

// Short fingerprint, to notice what changed without keeping a second copy.
function print(value) {
  const text = JSON.stringify(value);
  let n = 2166136261;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${text.length}.${n.toString(36)}`;
}

// A time must be a number: texts and lists have an `at` of their own, a function.
// Early copies were saved with such times, so they are also left out when read.
const dated = (value) => [value?.at, value?.readAt, value?.addedAt].find((t) => Number.isFinite(t) && t > 0) || 1;
const clean = (times) => Object.fromEntries(Object.entries(times || {}).filter(([, t]) => Number.isFinite(t)));

// When did each entry change? `record` is what this returned last time, or null
// on a device that has never synced: then nothing counts as removed, and
// entries without a date of their own give way to the other copy.
export function stamp(state, record, now = Date.now()) {
  const times = clean(record?.times);
  const prints = {};
  for (const [key, value] of entries(state)) {
    prints[key] = print(value);
    if (!record) times[key] = dated(value);
    else if (record.prints[key] !== prints[key]) times[key] = now;
    else times[key] ||= 1;
  }
  for (const key of Object.keys(record?.prints || {})) if (!(key in prints)) times[key] = now;
  for (const [key, t] of Object.entries(times)) if (!(key in prints) && t < now - KEEP_REMOVALS) delete times[key];
  return { times, prints };
}

// Returns the merged { state, times }. Entries that did not change keep their identity.
export function merge(mine, theirs) {
  mine = { state: mine.state, times: clean(mine.times) };
  theirs = { state: theirs.state, times: clean(theirs.times) };
  const a = new Map(entries(mine.state));
  const b = new Map(entries(theirs.state));
  const state = { ...mine.state, sites: [] };
  for (const m of MAPS) state[m] = {};
  const times = {};
  const put = (key, value) => {
    const at = key.indexOf(' ');
    const map = key.slice(0, at);
    if (map === 'sites') state.sites.push(value); else if (MAPS.includes(map)) state[map][key.slice(at + 1)] = value;
  };
  for (const key of new Set([...a.keys(), ...b.keys(), ...Object.keys(mine.times), ...Object.keys(theirs.times)])) {
    const ta = mine.times[key] || 0;
    const tb = theirs.times[key] || 0;
    times[key] = Math.max(ta, tb);
    const va = a.get(key);
    const vb = b.get(key);
    const same = JSON.stringify(va) === JSON.stringify(vb);
    let value = same || ta > tb || (ta === tb && (JSON.stringify(va) || '') > (JSON.stringify(vb) || '')) ? va : vb;
    // Read once is read, even if the chapter was opened again elsewhere.
    if (key.startsWith('progress ') && value && !value.done && (va?.done || vb?.done)) value = { ...value, done: true };
    if (value !== undefined) put(key, value);
  }
  return { state, times };
}

export const sameState = (x, y) => {
  const b = new Map(entries(y));
  let n = 0;
  for (const [key, value] of entries(x)) {
    n++;
    if (JSON.stringify(b.get(key)) !== JSON.stringify(value)) return false;
  }
  return n === b.size;
};
