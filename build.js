// node build.js          makes docs/ (the website) and tanko-extension.zip
// node build.js test     makes test/build/extension, which listens to localhost
// The pages are the same as in the Windows program; web.js connects them to the extension.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = (p) => new URL(p, import.meta.url);
const path = (p) => fileURLToPath(at(p));
execFileSync(process.execPath, [path('../tanko-browser/build-ui.js')]);
await rm(at('./docs/'), { recursive: true, force: true });
await cp(at('../tanko-browser/ui/'), at('./docs/'), { recursive: true });
await cp(at('./web.js'), at('./docs/web.js'));
await rm(at('./docs/manifest.webmanifest'), { force: true });
const html = await readFile(at('./docs/index.html'), 'utf8');
const out = html.replace('<script src="start.js">', '<script src="web.js"></script>\n<script src="start.js">');
if (out === html) throw new Error('index.html has changed');
await writeFile(at('./docs/index.html'), out);
await writeFile(at('./docs/.nojekyll'), '');

await cp(at('../tanko-browser/app/site.js'), at('./extension/site.js'));
await cp(at('../tanko/public/icon.svg'), at('./extension/icon.svg'));
if (process.argv[2] === 'test') {
  await rm(at('./test/build/'), { recursive: true, force: true });
  await mkdir(at('./test/build/'), { recursive: true });
  await cp(at('./extension/'), at('./test/build/extension/'), { recursive: true });
  const manifest = JSON.parse(await readFile(at('./extension/manifest.json'), 'utf8'));
  manifest.content_scripts[0].matches.unshift('http://localhost/tanko/*');
  // The made-up GitHub of the test.
  const background = await readFile(at('./extension/background.js'), 'utf8');
  if (!background.includes('https://api.github.com')) throw new Error('background.js has changed');
  await writeFile(at('./test/build/extension/background.js'), background.replace('https://api.github.com', 'http://127.0.0.1:5283'));
  await writeFile(at('./test/build/extension/manifest.json'), JSON.stringify(manifest));
} else {
  await rm(at('./tanko-extension.zip'), { force: true });
  execFileSync('python', ['-I', '-c', `
import sys, zipfile, os
with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as z:
    for n in sorted(os.listdir(sys.argv[1])): z.write(os.path.join(sys.argv[1], n), n)
`, path('./extension'), path('./tanko-extension.zip')]);
}
console.log('docs/ and the extension are ready');
