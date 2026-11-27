import { mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// Use the image encoder already declared by Next.js; no extra runtime service.
const sharp = createRequire(require.resolve('next/package.json'))('sharp');

const app = new URL('../apps/web/src/app/', import.meta.url);
const publicIcons = new URL('../apps/web/public/icons/', import.meta.url);
const source = await readFile(new URL('icon.svg', app));
const sourceText = source.toString('utf8');

const BRAND_BG = '#243d52';
// Scale inner emblem by 0.75 around (32, 32): furthest gold diamond miter tip is at
// r = 30.38 * 0.75 = 22.785 / 64 = 35.60% of canvas size (strictly inside 40% safe circle).
const MASKABLE_SCALE = 0.75;
const svgInner = sourceText
  .replace(/^[\s\S]*?<svg[^>]*>/i, '')
  .replace(/<\/svg>\s*$/i, '')
  .replace(/<rect\b[^>]*\/>/i, '')
  .trim();
if (!svgInner.includes('<path')) {
  throw new Error('Failed to extract inner emblem paths from icon.svg');
}
const maskableSource = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">`
    + `<rect width="64" height="64" fill="${BRAND_BG}"/>`
    + `<g transform="translate(32 32) scale(${MASKABLE_SCALE}) translate(-32 -32)">${svgInner}</g>`
    + `</svg>`,
);

// 2x supersampled SVG rasterization density for 64x64 viewBox (avoids upscaling 512px from 341px).
const densityFor = (size) => Math.max(384, Math.ceil((size * 2 * 72) / 64));

// 1. Preserve favicon.ico (16/32/48px embedded PNGs) without regression.
const sizes = [16, 32, 48];
const images = await Promise.all(
  sizes.map((size) => sharp(source, { density: 384 }).resize(size, size).png().toBuffer()),
);

// ICO supports embedded PNG images. Keep all three native tab/desktop sizes.
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
for (let i = 0; i < sizes.length; i++) {
  const entry = 6 + i * 16;
  header[entry] = sizes[i];
  header[entry + 1] = sizes[i];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(images[i].length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += images[i].length;
}
await writeFile(fileURLToPath(new URL('favicon.ico', app)), Buffer.concat([header, ...images]));

// 2. Preserve apple-icon.png (180x180 opaque #243d52 RGB PNG) without regression.
await sharp(source, { density: 384 })
  .resize(180, 180)
  .flatten({ background: BRAND_BG })
  .png()
  .toFile(fileURLToPath(new URL('apple-icon.png', app)));

// 3. Generate PWA manifest icons (any + maskable 192/512) into apps/web/public/icons/.
mkdirSync(fileURLToPath(publicIcons), { recursive: true });
const pwaSizes = [192, 512];
await Promise.all(
  pwaSizes.flatMap((size) => [
    // "any": crisp rounded-rect tile matching icon.svg (RGBA).
    sharp(source, { density: densityFor(size) })
      .resize(size, size)
      .png()
      .toFile(fileURLToPath(new URL(`icon-${size}.png`, publicIcons))),
    // "maskable": full-bleed opaque #243d52 RGB PNG (flatten strips alpha channel) with 80% safe-zone emblem.
    sharp(maskableSource, { density: densityFor(size) })
      .resize(size, size)
      .flatten({ background: BRAND_BG })
      .png()
      .toFile(fileURLToPath(new URL(`icon-${size}-maskable.png`, publicIcons))),
  ]),
);

console.log(
  'Generated favicon.ico (16/32/48px), apple-icon.png (180px), and PWA icons (192/512px any + maskable) from icon.svg',
);
