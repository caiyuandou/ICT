import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { decodeImage, inspectImage, imageLimit } from '../compare/images.js';

export async function productPhoto(path, id, { swatch = false } = {}) {
  const original = await readFile(path);
  if (original.length > Math.min(imageLimit, 6 * 1024 * 1024)) throw new Error('商品图最多 6 MB');
  let bytes = original;
  let swatchOriginal;
  if (swatch) {
    const image = sharp(original, { limitInputPixels: 2048 * 2048 });
    const { width, height, format, pages } = await image.metadata();
    if (['jpeg', 'png', 'webp'].includes(format) && !(pages > 1) && Math.min(width, height) < 256) {
      // A small color chip needs no interpolation or lossy re-encoding.
      const scale = Math.ceil(256 / Math.min(width, height));
      if (Math.max(width, height) * scale > 2048) throw new Error('面料色卡的宽高比超出可处理范围');
      bytes = await image.resize(width * scale, height * scale, { kernel: 'nearest' }).png().toBuffer();
      swatchOriginal = { width, height, digest: createHash('sha256').update(original).digest('hex') };
    }
  }
  const { width, height, contentType } = await inspectImage(bytes);
  return {
    id,
    dataUrl: 'data:' + contentType + ';base64,' + bytes.toString('base64'),
    evidence: {
      id,
      filename: basename(path),
      digest: createHash('sha256').update(bytes).digest('hex'),
      format: contentType,
      width,
      height,
      bytes: bytes.length,
      ...(swatchOriginal && { original: swatchOriginal }),
    },
  };
}

export async function loadColorImages(manifestPath) {
  const manifest = JSON.parse((await readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, ''));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('款色图清单应为以 A、B 为键的 JSON 对象');
  }
  const base = dirname(resolve(manifestPath));
  return Object.fromEntries(await Promise.all(Object.entries(manifest).map(async ([id, sources]) => {
    if (!sources || typeof sources !== 'object' || Array.isArray(sources)) throw new Error(id + ' 款色图来源无效');
    const images = await Promise.all(Object.entries(sources).map(async ([kind, entry]) => {
      if (!['swatch', 'officialMain'].includes(kind) || typeof entry?.path !== 'string' || !entry.path.trim()) {
        throw new Error(id + ' 款色图需要 swatch 或 officialMain 和本地 path');
      }
      const photo = await productPhoto(resolve(base, entry.path), id, { swatch: kind === 'swatch' });
      return [kind, { colorCode: entry.colorCode, sourceUrl: entry.sourceUrl, photo }];
    }));
    return [id, Object.fromEntries(images)];
  })));
}

export async function reviewPhoto(dataUrl, id) {
  const bytes = decodeImage(dataUrl);
  if (bytes.length > 6 * 1024 * 1024) throw new Error('商品图最多 6 MB');
  const { width, height, contentType } = await inspectImage(bytes);
  return {
    id,
    dataUrl: 'data:' + contentType + ';base64,' + bytes.toString('base64'),
    evidence: { id, width, height, digest: createHash('sha256').update(bytes).digest('hex') },
  };
}
