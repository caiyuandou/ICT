function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('海报图片加载失败'));
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCoverImage(ctx, img, x, y, w, h, r = 16) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.clip();
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + Math.min(0, (h - dh) * 0.25); // bias slightly top to preserve head
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const chars = Array.from(String(text || ''));
  let line = '';
  let drawn = 0;
  for (let i = 0; i < chars.length; i++) {
    const test = line + chars[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + drawn * lineHeight);
      drawn++;
      if (drawn >= maxLines) return drawn;
      line = chars[i];
    } else {
      line = test;
    }
  }
  if (line && drawn < maxLines) {
    ctx.fillText(line, x, y + drawn * lineHeight);
    drawn++;
  }
  return drawn;
}

export async function generateDecisionPoster({
  leftUrl,
  rightUrl,
  leftLabel,
  rightLabel,
  title,
  scene,
  priceYuan,
  advice,
  critic,
  activation,
  sizeSummary,
}) {
  const W = 900;
  const H = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Warm editorial paper backdrop
  ctx.fillStyle = '#f6f2ea';
  ctx.fillRect(0, 0, W, H);

  // Top header band
  ctx.fillStyle = '#181511';
  drawRoundedRect(ctx, 40, 36, W - 80, 118, 24);
  ctx.fill();

  ctx.fillStyle = '#f1522d';
  drawRoundedRect(ctx, 68, 62, 136, 32, 16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 16px "Microsoft YaHei", sans-serif';
  ctx.fillText('搭了么 Daleme', 84, 83);

  ctx.fillStyle = '#f6f2ea';
  ctx.font = 'bold 28px "Microsoft YaHei", sans-serif';
  ctx.fillText(title || '买前真人上身决策对比卡', 220, 88);

  ctx.fillStyle = '#c5bdb0';
  ctx.font = '16px "Microsoft YaHei", sans-serif';
  const dateStr = new Date().toLocaleDateString('zh-CN');
  ctx.fillText(`华为云 MaaS + FASHN VTON v1.5 · 场景：${scene || '日常通勤'} · ${dateStr}`, 68, 128);

  // Side-by-side comparison photos
  const [imgL, imgR] = await Promise.all([loadImg(leftUrl), loadImg(rightUrl)]);
  const photoY = 180;
  const photoW = 398;
  const photoH = 560;
  drawCoverImage(ctx, imgL, 40, photoY, photoW, photoH, 20);
  drawCoverImage(ctx, imgR, 462, photoY, photoW, photoH, 20);

  // Photo corner labels
  for (const [lx, txt, accent] of [
    [56, leftLabel || '人物原照', false],
    [478, rightLabel || '真人上身效果', true],
  ]) {
    ctx.fillStyle = accent ? 'rgba(241, 82, 45, 0.92)' : 'rgba(24, 21, 17, 0.78)';
    drawRoundedRect(ctx, lx, photoY + 18, 176, 36, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px "Microsoft YaHei", sans-serif';
    ctx.fillText(txt.slice(0, 12), lx + 16, photoY + 42);
  }

  // Metrics card
  const cardY = 766;
  ctx.fillStyle = '#fffdf8';
  drawRoundedRect(ctx, 40, cardY, W - 80, 404, 24);
  ctx.fill();
  ctx.strokeStyle = '#e5dfd3';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Verdict + Price pills
  const verdict = advice?.[0] || critic?.verdict || activation?.grade || '试穿效果参考';
  ctx.fillStyle = '#fef0ec';
  drawRoundedRect(ctx, 68, cardY + 28, 250, 42, 21);
  ctx.fill();
  ctx.fillStyle = '#d13d1b';
  ctx.font = 'bold 19px "Microsoft YaHei", sans-serif';
  ctx.fillText(`AI 建议：${verdict.slice(0, 10)}`, 86, cardY + 56);

  if (priceYuan) {
    ctx.fillStyle = '#f2ede3';
    drawRoundedRect(ctx, 332, cardY + 28, 176, 42, 21);
    ctx.fill();
    ctx.fillStyle = '#181511';
    ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
    ctx.fillText(`标价 ¥${priceYuan}`, 356, cardY + 56);
  }

  // 3 KPI tiles
  const kpis = [
    {
      v: critic?.scores ? `${Math.round((critic.scores.fit + critic.scores.colorHarmony + critic.scores.sceneFit) / 3)} 分` : '未评分',
      k: 'AI 上身综合分',
    },
    {
      v: activation ? `${activation.activationRate}%` : '未测算',
      k: activation ? `激活衣橱 ${activation.activatedCount}/${activation.totalWardrobe} 件` : '衣橱激活指数',
    },
    {
      v: activation?.costPerWear ? `¥${activation.costPerWear}/次` : activation?.duplicates?.length ? `撞衫 ${activation.duplicates[0].similarity}%` : activation ? '未触发' : '未测算',
      k: activation?.costPerWear ? '预估单次穿着成本' : '防重复购买雷达',
    },
  ];
  kpis.forEach((item, i) => {
    const kx = 68 + i * 260;
    const ky = cardY + 92;
    ctx.fillStyle = '#f6f2ea';
    drawRoundedRect(ctx, kx, ky, 244, 96, 16);
    ctx.fill();
    ctx.fillStyle = '#181511';
    ctx.font = 'bold 30px "Microsoft YaHei", sans-serif';
    ctx.fillText(item.v, kx + 20, ky + 48);
    ctx.fillStyle = '#686255';
    ctx.font = '15px "Microsoft YaHei", sans-serif';
    ctx.fillText(item.k, kx + 20, ky + 78);
  });

  // Summary text + Size line + Duplication warning
  ctx.fillStyle = '#181511';
  ctx.font = 'bold 19px "Microsoft YaHei", sans-serif';
  ctx.fillText('买前复盘要点', 68, cardY + 228);

  ctx.fillStyle = '#3e3931';
  ctx.font = '17px "Microsoft YaHei", sans-serif';
  const summaryText = advice?.[1] || critic?.summary || activation?.tip || '试穿图供外观参考，请核对实物尺码与穿着要求。';
  wrapText(ctx, summaryText, 68, cardY + 260, W - 136, 28, 2);

  if (sizeSummary) {
    ctx.fillStyle = '#0e6b4f';
    ctx.font = 'bold 17px "Microsoft YaHei", sans-serif';
    ctx.fillText(`尺码几何标尺：${sizeSummary}`, 68, cardY + 334);
  }
  const dupLine = activation?.duplicates?.length
    ? `⚠️ 撞衫预警：衣橱已有「${activation.duplicates[0].name}」（规则匹配 ${activation.duplicates[0].similarity} 分）`
    : activation ? '本次未触发重复预警，建议核对已有款式。' : '尚未核对衣橱。';
  ctx.fillStyle = activation?.duplicates?.length ? '#c63616' : '#555046';
  ctx.font = '16px "Microsoft YaHei", sans-serif';
  ctx.fillText(dupLine.slice(0, 48), 68, cardY + 372);

  // Footer
  ctx.fillStyle = '#7e7669';
  ctx.font = '15px "Microsoft YaHei", sans-serif';
  ctx.fillText('转发给闺蜜/朋友帮选色 · 由「搭了么」AI 理性购衣决策引擎生成', 40, H - 46);

  return canvas.toDataURL('image/png');
}
