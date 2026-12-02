/* ------------------------------------------------------------------
   Front Belt — build the app's web bundle from the site

   The app is the website, so there is only ever one copy of the code.
   This copies index.html, manifest.webmanifest and assets/ from the
   repo root into mobile/www, which is what Capacitor packages into the
   Android and iOS apps. Run it through `bun run sync`.

   Two files ship only inside the app and are added to the pages here:
     native-links.js — hands Call, WhatsApp and Directions to the phone
     live-sync.js    — reloads the app from the live site when the site
                       has a newer version and that page is whole, so a
                       change to the website reaches an installed app
                       without a new build, and a broken deploy does not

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
  await cp(path.join(here, 'live-sync.js'), path.join(www, 'assets', 'live-sync.js'));

  let index = await readFile(path.join(www, 'index.html'), 'utf8');
  if (!index.includes('</head>')) throw new Error('index.html has no </head> to add the app script to.');
  if (!index.includes('</body>')) throw new Error('index.html has no </body> to add the app script to.');

  /* Early, so the app can hand itself over to the live site before it
     draws the copy it was installed with. */
  if (!index.includes('live-sync.js')) {
    index = index.replace('</head>', '<script src="assets/live-sync.js?v=3"></script>\n</head>');
  }
  if (!index.includes('native-links.js')) {
    index = index.replace('</body>', '<script src="assets/native-links.js?v=2" defer></script>\n</body>');
  }

  await writeFile(path.join(www, 'index.html'), index, 'utf8');

  console.log('Copied the site into mobile/www (index.html, manifest.webmanifest, assets/).');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
