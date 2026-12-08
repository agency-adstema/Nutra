#!/usr/bin/env node
/**
 * Pretvara keširane slike proizvoda (public/catalog-products/*.png|jpg) u WebP
 * i ažurira src/data/catalog-image-manifest.json. Pokreće se u buildu posle
 * scripts/cache-catalog-images.py. Original se briše tek kad WebP uspešno nastane.
 */
import { copyFile, readFile, writeFile, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';

const ROOT = new URL('..', import.meta.url).pathname;
const MANIFEST = join(ROOT, 'src/data/catalog-image-manifest.json');
const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
let converted = 0;
for (const [key, path] of Object.entries(manifest)) {
  if (!/\.(png|jpe?g)$/i.test(path)) continue;
  const src = join(ROOT, 'public', path);
  const outPath = path.replace(/\.(png|jpe?g)$/i, '.webp');
  try {
    await sharp(src).resize({ width: 1000, withoutEnlargement: true }).webp({ quality: 82 }).toFile(join(ROOT, 'public', outPath));
    let manifestPath = outPath;
    // Cloudflare and browsers may still serve old bytes under an unchanged URL.
    // Give every generated BA image a content-versioned URL; retain the original
    // file for any existing direct links. Other markets keep their current URLs.
    if (key.startsWith('BA/')) {
      const image = await readFile(join(ROOT, 'public', outPath));
      const hash = createHash('sha256').update(image).digest('hex').slice(0, 12);
      manifestPath = outPath.replace(/\.webp$/, `-${hash}.webp`);
      await copyFile(join(ROOT, 'public', outPath), join(ROOT, 'public', manifestPath));
    }
    await unlink(src);
    manifest[key] = manifestPath;
    converted++;
  } catch (e) {
    console.log(`WebP nije napravljen za ${key}: ${e.message} (ostaje original)`);
  }
}
await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`WebP: ${converted} slika proizvoda pretvoreno`);
