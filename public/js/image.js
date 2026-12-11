const MAX_EDGE = 1400;
const QUALITY = 0.84;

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

function samplePalette(canvas) {
  const small = document.createElement('canvas');
  small.width = 24;
  small.height = 24;
  const ctx = small.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, 24, 24);
  let data;
  try {
    data = ctx.getImageData(0, 0, 24, 24).data;
  } catch {
    return null;
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = 6; y < 18; y += 1) {
    for (let x = 6; x < 18; x += 1) {
      const offset = (y * 24 + x) * 4;
      const alpha = data[offset + 3];
      if (alpha < 100) continue;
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

export async function prepareImage(file, { maxEdge = MAX_EDGE, quality = QUALITY, background = null } = {}) {
  if (!file) throw new Error('没有选择图片');
  const type = String(file.type || '').toLowerCase();
  if (type && !type.startsWith('image/')) throw new Error('请选择图片文件');
  const bitmap = await loadBitmap(file);
  const width = bitmap.width || bitmap.naturalWidth;
  const height = bitmap.height || bitmap.naturalHeight;
  if (!width || !height) throw new Error('图片尺寸异常');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持图片处理');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }
  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  if (typeof bitmap.close === 'function') bitmap.close();

  const palette = samplePalette(canvas);
  return {
    dataUrl: canvas.toDataURL('image/jpeg', quality),
    palette,
    width: targetWidth,
    height: targetHeight,
  };
}
