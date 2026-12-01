/* ------------------------------------------------------------------
   Front Belt — app icons and splash screens

   Builds the source images @capacitor/assets needs from the brand mark
   already used on the website (assets/icon-512.png), then writes them
   to mobile/assets/. Run `bun run icons` from mobile/.
-------------------------------------------------------------------*/
import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, '..');
const root = path.resolve(mobile, '..');
const out = path.join(mobile, 'assets');

const SOURCE = path.join(root, 'assets', 'icon-512.png');
const WARM = '#FFFAF7';
const DARK = '#0B1220';

/* The icon has rounded, transparent corners, so read the dominant opaque
   colour instead of one corner pixel. */
async function brandColour() {
  const { data, info } = await sharp(SOURCE).raw().toBuffer({ resolveWithObject: true });
  const counts = new Map();
  for (let i = 0; i < data.length; i += info.channels) {
    if (info.channels === 4 && data[i + 3] < 250) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const n = top ? top[0] : 0x0b1220;
  return '#' + n.toString(16).padStart(6, '0');
}

async function main() {
  await mkdir(out, { recursive: true });
  const navy = await brandColour();
  const icon = await readFile(SOURCE);

  /* The launcher icon itself: the mark at 1024×1024. */
  await sharp(icon).resize(1024, 1024, { kernel: 'lanczos3' }).png().toFile(path.join(out, 'icon-only.png'));

  /* A solid plate for Android's adaptive icon background. */
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: navy } })
    .png().toFile(path.join(out, 'icon-background.png'));

  /* The mark alone, inside the adaptive icon's safe zone. */
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await sharp(icon).resize(640, 640, { kernel: 'lanczos3' }).png().toBuffer(), gravity: 'centre' }])
    .png().toFile(path.join(out, 'icon-foreground.png'));

  const mark = await sharp(icon).resize(900, 900, { kernel: 'lanczos3' }).png().toBuffer();
  for (const [name, colour] of [['splash.png', WARM], ['splash-dark.png', DARK]]) {
    await sharp({ create: { width: 2732, height: 2732, channels: 4, background: colour } })
      .composite([{ input: mark, gravity: 'centre' }])
      .png().toFile(path.join(out, name));
  }

  console.log('Brand colour read from the logo: ' + navy);
  console.log('Wrote icon-only, icon-foreground, icon-background, splash and splash-dark to mobile/assets/.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
