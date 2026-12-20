// One small file, tanko.json, in the reader's own private GitHub repository.
// The key they paste can open that repository and nothing else. It stays on this
// device, apart from everything that is synced or saved in a backup.
const API = 'https://api.github.com';
const KEPT = 'tanko-github'; // { key, owner }
export const REPOSITORY = 'tanko-sync';
export const PAGES = {
  repository: `https://github.com/new?name=${REPOSITORY}&visibility=private`,
  key: 'https://github.com/settings/personal-access-tokens/new?name=Tanko&expires_in=365&contents=write',
};

const account = () => { try { return JSON.parse(localStorage.getItem(KEPT)); } catch { return null; } };
let sha = null; // the version of the file that was read last

async function ask(key, path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
  let r;
  const held = window.tankoGitHub; // the website's extension keeps the key and asks for us
  if (held) {
    const got = await held('github', { key, path, method, body: body && JSON.stringify(body), accept }).catch(() => { throw new Error('GitHub could not be reached.'); });
    r = { status: got.status, ok: got.status < 400, json: async () => JSON.parse(got.text), text: async () => got.text };
  } else try {
    r = await fetch(API + path, {
      method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { accept, authorization: `Bearer ${key}`, 'x-github-api-version': '2022-11-28' },
    });
  } catch { throw new Error('GitHub could not be reached.'); }
  if (r.status === 401) {
    cloud.disconnect();
    throw new Error('GitHub does not accept this key. It may have expired.');
  }
  return r;
}
const failed = (r) => new Error(`GitHub answered with error ${r.status}.`);

function encode(text) {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const decode = (text) => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

export const cloud = {
  connected: () => !!account() && !!(account().key || window.tankoGitHub),
  async connect(key) {
    if (!/^[\w-]{20,}$/.test(key)) throw new Error('That does not look like a GitHub key.');
    const who = await ask(key, '/user');
    if (!who.ok) throw failed(who);
    const owner = (await who.json()).login;
    const r = await ask(key, `/repos/${owner}/${REPOSITORY}`);
    if (r.status === 404 || r.status === 403) throw new Error(`The key works, but it cannot open a repository called ${REPOSITORY}.`);
    if (!r.ok) throw failed(r);
    if (!(await r.json()).private) throw new Error(`${REPOSITORY} is public: anyone could see what you read. Make it private first.`);
    const held = window.tankoGitHub;
    if (held) await held('keep', { key });
    localStorage.setItem(KEPT, JSON.stringify(held ? { owner } : { key, owner }));
  },
  disconnect() {
    localStorage.removeItem(KEPT);
    window.tankoGitHub?.('keep', {}).catch(() => {});
  },
  async read() {
    const { key, owner } = account();
    const at = `/repos/${owner}/${REPOSITORY}`;
    const r = await ask(key, `${at}/contents/tanko.json`);
    sha = null;
    if (r.status === 404) return null; // nothing saved yet
    if (!r.ok) throw failed(r);
    const file = await r.json();
    sha = file.sha;
    if (file.encoding === 'base64') return decode(file.content);
    // GitHub leaves out the content of files over 1 MB.
    const big = await ask(key, `${at}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' });
    if (!big.ok) throw failed(big);
    return big.text();
  },
  // False: another device saved something since read().
  async write(text) {
    const { key, owner } = account();
    const r = await ask(key, `/repos/${owner}/${REPOSITORY}/contents/tanko.json`, {
      method: 'PUT', body: { message: 'Sync', content: encode(text), ...(sha && { sha }) },
    });
    if (r.status === 409 || r.status === 422) return false;
    if (r.status === 403 || r.status === 404) throw new Error(`The key cannot save in ${REPOSITORY}. It needs the permission "Contents: Read and write".`);
    if (!r.ok) throw failed(r);
    return true;
  },
};
