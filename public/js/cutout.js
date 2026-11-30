const MAX_EDGE = 1200;

async function loadBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      /* 回退到 Image 解码 */
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败，请换一张试试'));
    };
    image.src = url;
  });
}

function estimateBackground(data, width, height) {
  const buckets = new Int32Array(512);
  const add = (x, y) => {
    const offset = (y * width + x) << 2;
    if (data[offset + 3] < 10) return;
    const key =
      ((data[offset] >> 5) << 6) | ((data[offset + 1] >> 5) << 3) | (data[offset + 2] >> 5);
    buckets[key] += 1;
  };
  const step = Math.max(1, Math.floor(Math.min(width, height) / 200));
  for (let x = 0; x < width; x += step) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    add(0, y);
    add(width - 1, y);
  }
  let best = 0;
  let bestKey = 0;
  for (let key = 0; key < buckets.length; key += 1) {
    if (buckets[key] > best) {
      best = buckets[key];
      bestKey = key;
    }
  }
  return {
    r: (((bestKey >> 6) & 7) << 5) + 16,
    g: (((bestKey >> 3) & 7) << 5) + 16,
    b: ((bestKey & 7) << 5) + 16,
  };
}

function hasBackgroundNeighbor(isBackground, width, height, x, y) {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (!dx && !dy) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (isBackground[ny * width + nx]) return true;
    }
  }
  return false;
}

export function cutoutPixels(imageData, options = {}) {
  const { data, width, height } = imageData;
  if (!width || !height) return { removedRatio: 0, background: null };

  const threshold = Math.max(8, Number(options.threshold) || 52);
  const feather = Math.max(0, Number(options.feather) || 14);
  const thresholdSq = threshold * threshold;
  const total = width * height;
  const background = estimateBackground(data, width, height);

  const visited = new Uint8Array(total);
  const isBackground = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  let backgroundCount = 0;

  const tryPush = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    const offset = p << 2;
    const dr = data[offset] - background.r;
    const dg = data[offset + 1] - background.g;
    const db = data[offset + 2] - background.b;
    if (dr * dr + dg * dg + db * db <= thresholdSq) queue[tail++] = p;
  };

  for (let x = 0; x < width; x += 1) {
    tryPush(x, 0);
    tryPush(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    tryPush(0, y);
    tryPush(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    if (isBackground[p]) continue;
    isBackground[p] = 1;
    backgroundCount += 1;
    const x = p % width;
    const y = (p - x) / width;
    tryPush(x - 1, y);
    tryPush(x + 1, y);
    tryPush(x, y - 1);
    tryPush(x, y + 1);
  }

  for (let p = 0; p < total; p += 1) {
    if (isBackground[p]) data[(p << 2) + 3] = 0;
  }

  if (feather > 0) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x;
        if (isBackground[p]) continue;
        if (!hasBackgroundNeighbor(isBackground, width, height, x, y)) continue;
        const offset = p << 2;
        const dr = data[offset] - background.r;
        const dg = data[offset + 1] - background.g;
        const db = data[offset + 2] - background.b;
        const distance = Math.sqrt(dr * dr + dg * dg + db * db);
        const alpha = Math.round(Math.min(1, Math.max(0, (distance - threshold) / feather)) * 255);
        if (alpha < data[offset + 3]) data[offset + 3] = alpha;
      }
    }
  }

  return { removedRatio: total ? backgroundCount / total : 0, background };
}

function samplePalette(imageData) {
  const { data, width, height } = imageData;
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.ceil(width * 0.75);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.ceil(height * 0.75);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const offset = (y * width + x) << 2;
      if (data[offset + 3] < 100) continue;
      r += data[offset];
      g += data[offset + 1];
      b += data[offset + 2];
      count += 1;
    }
  }
  if (!count) return null;
  return {
    r: Math.round(r / count),
    g: Math.round(g / count),
    b: Math.round(b / count),
  };
}

export async function cutoutImage(file, options = {}) {
  if (!file) throw new Error('没有选择图片');
  if (!String(file.type || '').startsWith('image/')) throw new Error('请选择图片文件');

  const bitmap = await loadBitmap(file);
  const width = bitmap.width || bitmap.naturalWidth;
  const height = bitmap.height || bitmap.naturalHeight;
  if (!width || !height) throw new Error('图片尺寸异常');

  const limit = options.maxEdge || MAX_EDGE;
  const scale = Math.min(1, limit / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('浏览器不支持图片处理');
  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  if (typeof bitmap.close === 'function') bitmap.close();

  let cut = false;
  let removedRatio = 0;
  try {
    const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const result = cutoutPixels(imageData, options);
    removedRatio = result.removedRatio;
    cut = removedRatio >= 0.03 && removedRatio <= 0.97;
    if (cut) ctx.putImageData(imageData, 0, 0);
  } catch {
    cut = false;
  }

  const finalData = ctx.getImageData(0, 0, targetWidth, targetHeight);
  const palette = samplePalette(finalData);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    palette,
    width: targetWidth,
    height: targetHeight,
    cut,
    removedRatio,
  };
}