// Connects the website to the Tanko extension, if this browser has it.
(() => {
  const extension = document.documentElement.dataset.tanko || null;
  const waiting = new Map();
  let n = 0;
  addEventListener('message', (e) => {
    const a = e.data?.tankoAnswer;
    if (e.source !== window || !a || !waiting.has(a.id)) return;
    const [done, fail] = waiting.get(a.id);
    waiting.delete(a.id);
    if (a.ok) done(a.value); else fail(new Error(a.value));
  });
  const invoke = (what, args = {}) => new Promise((done, fail) => {
    if (!extension) {
      fail(Object.assign(new Error('This browser does not have the Tanko extension.'), {
        blocked: true, hint: 'Your list can still be synced and looked at here, but reading sites can only be opened with the extension, in Firefox.',
      }));
      return;
    }
    waiting.set(++n, [done, fail]);
    postMessage({ tankoAsk: { id: n, what, args } }, location.origin);
  });
  window.tankoWeb = { extension };
  window.__TAURI__ = { core: { invoke } };
  if (extension) window.tankoGitHub = invoke; // the extension keeps the key for sync
})();
