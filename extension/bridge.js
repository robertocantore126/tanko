// Runs on Tanko's own address and carries its questions to background.js.
document.documentElement.dataset.tanko = browser.runtime.getManifest().version;
addEventListener('message', async (e) => {
  const m = e.data?.tankoAsk;
  if (e.source !== window || e.origin !== location.origin || !m) return;
  let answer;
  try {
    answer = await browser.runtime.sendMessage({ what: m.what, args: m.args });
  } catch {
    answer = { ok: false, value: 'The Tanko extension was updated. Reload this page.' };
  }
  postMessage({ tankoAnswer: { id: m.id, ...(answer || { ok: false, value: 'The Tanko extension does not know this. Update it.' }) } }, location.origin);
});
