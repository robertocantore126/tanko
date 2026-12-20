// Makes this device and the others alike when the reader presses Sync, and only
// then. The shared copy is a small file in their own GitHub (see cloud.js).
import { cloud, PAGES, REPOSITORY } from './cloud.js';
import { merge, sameState, stamp } from './core/merge.js';
import { complete, save, store } from './store.js';
import { h, toast } from './dom.js';

const RECORD = 'tanko-sync'; // { times, prints, at: last sync, unsent: something changed since }
const readRecord = () => { try { return JSON.parse(localStorage.getItem(RECORD)); } catch { return null; } };
const writeRecord = (r) => localStorage.setItem(RECORD, JSON.stringify(r));
const sorted = (times) => JSON.stringify(Object.entries(times).sort());

let onChange = () => {};
let running = null;
let applying = false;
let timer = null;
const button = h('button.sync', { type: 'button', onclick: () => (cloud.connected() ? sync() : askForKey()) }, 'Sync');

// Note when things change, on this device only: the later change wins when two
// devices meet, so the time must be that of the change and not of the sync.
function note() {
  clearTimeout(timer);
  timer = null;
  const before = readRecord();
  const now = { ...stamp(store, before), at: before?.at };
  now.unsent = !!before && (before.unsent || Object.keys(now.times).some((k) => now.times[k] !== before.times[k]));
  if (before) writeRecord(now);
  return now;
}

async function once() {
  for (let tries = 0; tries < 4; tries++) {
    const text = await cloud.read();
    const theirs = text ? JSON.parse(text) : { version: 1, state: {}, times: {} };
    if (theirs.version !== 1) throw new Error('The saved data comes from a newer Tanko. Update this one.');
    const both = merge({ state: store, times: note().times }, theirs);
    both.state = complete(both.state);
    const { version, ...state } = both.state;
    const news = !sameState(theirs.state, both.state) || sorted(theirs.times) !== sorted(both.times);
    // Another device saved in between: look again.
    if (news && !await cloud.write(JSON.stringify({ version: 1, state, times: both.times }))) continue;
    // What changed here while GitHub was answering must not be undone.
    const late = merge({ state: store, times: note().times }, both);
    late.state = complete(late.state);
    const changed = !sameState(store, late.state);
    if (changed) {
      applying = true;
      Object.assign(store, late.state);
      try { save(); } finally { applying = false; }
    }
    writeRecord({ times: late.times, prints: stamp(store, null).prints, at: Date.now(), unsent: sorted(late.times) !== sorted(both.times) });
    return changed;
  }
  throw new Error('Another device is syncing. Try again.');
}

function sync() {
  running ||= (async () => {
    draw();
    let changed = false;
    try {
      changed = await once();
      toast('Synced');
    } catch (e) {
      toast(`Not synced. ${e?.message || e}`);
      if (!cloud.connected()) askForKey(e?.message);
    }
    running = null;
    draw();
    onChange(changed);
  })();
  return running;
}

// Filled in while something here has not been sent yet.
function draw() {
  const unsent = cloud.connected() && !!readRecord()?.unsent;
  button.disabled = !!running;
  button.textContent = running ? 'Syncing' : 'Sync';
  button.classList.toggle('primary', unsent);
  button.title = unsent ? 'Changes on this device have not been synced' : '';
}

function askForKey(problem) {
  const outside = (url) => () => (window.tankoOutside || window.open)(url);
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'GitHub key', placeholder: 'Paste the key' });
  const said = h('p.note', { role: 'status' }, problem || '');
  const go = h('button.primary', 'Connect and sync');
  const box = h('dialog.connect', { onclose: () => box.remove() },
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        go.disabled = true;
        said.textContent = 'Asking GitHub';
        try {
          await cloud.connect(key.value.trim());
          box.close();
          await sync();
        } catch (x) { said.textContent = x?.message || String(x); }
        go.disabled = false;
      },
    },
    h('h2', 'Sync through your GitHub'),
    h('ol',
      h('li', h('p', `Only once: create a private repository called ${REPOSITORY}.`), h('button', { type: 'button', onclick: outside(PAGES.repository) }, 'Open GitHub: new repository')),
      h('li', h('p', `Create a key. Under "Repository access" choose "Only select repositories" and pick ${REPOSITORY}. Check that "Contents" says "Read and write".`), h('button', { type: 'button', onclick: outside(PAGES.key) }, 'Open GitHub: new key')),
      h('li', h('p', 'Copy the key and paste it here. It stays on this device.'), key)),
    said,
    h('.actions', go, h('button', { type: 'button', onclick: () => box.close() }, 'Cancel'))));
  document.body.append(box);
  box.showModal();
}

// `changed(bool)` is called after a sync, and when the state shown below differs.
export function startSync(changed) {
  onChange = changed;
  document.querySelector('.top').append(button);
  addEventListener('tanko-saved', () => {
    if (applying) return;
    clearTimeout(timer);
    timer = setTimeout(() => { note(); draw(); }, 1500);
  });
  const now = () => { if (timer) { note(); draw(); } };
  document.addEventListener('visibilitychange', now);
  addEventListener('pagehide', now);
  if (cloud.connected()) note();
  draw();
}

export function syncControls() {
  if (!cloud.connected()) return null;
  const at = readRecord()?.at;
  const when = at && new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return h('.actions',
    h('span.note', when ? `Last synced ${when}` : 'Not synced yet'),
    h('button.quiet', { onclick: () => { cloud.disconnect(); localStorage.removeItem(RECORD); draw(); onChange(false); } }, 'Disconnect GitHub'));
}
