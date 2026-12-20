// If part of Tanko does not load, or it fails before drawing anything, say so
// instead of leaving an empty page. Kept apart from the app so it always runs.
(() => {
  const explain = (what, hint) => {
    const view = document.getElementById('view');
    if (!view || view.children.length || !document.getElementById('reader').hidden) return;
    const box = document.createElement('section');
    box.className = 'failed';
    const title = document.createElement('h1');
    title.textContent = what;
    const text = document.createElement('p');
    text.textContent = hint;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const again = document.createElement('button');
    again.textContent = 'Reload';
    again.onclick = () => location.reload();
    actions.append(again);
    box.append(title, text, actions);
    view.append(box);
  };
  addEventListener('error', (e) => {
    if (e.target?.tagName === 'SCRIPT') {
      explain('Part of Tanko did not load.', `An ad blocker may have stopped it. Allow ${location.host} in your ad blocker, then reload.`);
    } else if (e.message) explain('Tanko could not start.', `What went wrong: ${e.message}`);
  }, true);
  addEventListener('unhandledrejection', (e) => explain('Tanko could not start.', `What went wrong: ${e.reason?.message || e.reason}`));
})();
