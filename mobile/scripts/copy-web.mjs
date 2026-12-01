/* ------------------------------------------------------------------
   Front Belt — build the app's web bundle from the site

   The app is the website, so there is only ever one copy of the code.
   This copies index.html, manifest.webmanifest and assets/ from the
   repo root into mobile/www, which is what Capacitor packages into the
   Android and iOS apps. Run it through `bun run sync`.

   Nothing here touches the live site.
-------------------------------------------------------------------*/
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, '..');
const root = path.resolve(mobile, '..');
const www = path.join(mobile, 'www');

const SITE_FILES = ['index.html', 'manifest.webmanifest'];

async function main() {
  for (const file of SITE_FILES) {
    if (!existsSync(path.join(root, file))) {
      throw new Error('Missing ' + file + ' at the repo root — run this from the Front Belt folder.');
    }
  }

  await rm(www, { recursive: true, force: true });
  await mkdir(www, { recursive: true });

  for (const file of SITE_FILES) {
    await cp(path.join(root, file), path.join(www, file));
  }
  await cp(path.join(root, 'assets'), path.join(www, 'assets'), { recursive: true });
  await cp(path.join(here, 'native-links.js'), path.join(www, 'assets', 'native-links.js'));

  const index = await readFile(path.join(www, 'index.html'), 'utf8');
  if (!index.includes('native-links.js')) {
    const tag = '<script src="assets/native-links.js?v=1" defer></script>\n</body>';
    if (!index.includes('</body>')) throw new Error('index.html has no </body> to add the app script to.');
    await writeFile(path.join(www, 'index.html'), index.replace('</body>', tag), 'utf8');
  }

  console.log('Copied the site into mobile/www (index.html, manifest.webmanifest, assets/).');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
