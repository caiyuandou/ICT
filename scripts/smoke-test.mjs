const BASE = process.env.BASE_URL || 'http://localhost:3000';

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let failures = 0;
let cleanup = null;

function check(condition, message, detail) {
  if (condition) {
    console.log(`  ok  ${message}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${message}`);
  if (detail !== undefined) console.error('       ', detail);
}

async function request(path, { method = 'GET', body } = {}) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status} ${data?.error || text}`);
  }
  return data;
}

async function main() {
  console.log(`目标服务：${BASE}`);

  console.log('\n[1] 初始化示例衣橱');
  const boot0 = await request('/api/bootstrap');
  check(boot0.wardrobe.length >= 5, `示例衣橱至少 5 件（实际 ${boot0.wardrobe.length} 件）`);
  check(boot0.demoMode === true, '未配置模型时 demoMode 为 true');
  const jeans = boot0.wardrobe.find((item) => item.name.includes('牛仔裤'));
  const shirt = boot0.wardrobe.find((item) => item.name.includes('白色衬衫'));
  const blackTrousers = boot0.wardrobe.find((item) => item.name.includes('黑色长裤'));
  check(Boolean(jeans), '存在蓝色牛仔裤示例');
  check(Boolean(shirt), '存在白色衬衫示例');
  check(Boolean(blackTrousers), '存在黑色长裤示例');

  console.log('\n[2] 上传商品图 + 演示识别');
  const upload = await request('/api/uploads', {
    method: 'POST',
    body: { dataUrl: `data:image/png;base64,${PNG_1PX}` },
  });
  check(upload.url.startsWith('/uploads/'), '图片已保存到 uploads');
  const recognition = await request('/api/recognize', {
    method: 'POST',
    body: { imageUrl: upload.url, palette: { r: 198, g: 176, b: 138 } },
  });
  check(recognition.demo === true, '演示模式识别结果标记为演示数据');
  check(typeof recognition.name === 'string' && recognition.name.length > 0, '演示识别返回建议名称');

  console.log('\n[3] 创建想买的卡其色外套候选');
  const tryon = await request('/api/tryon', {
    method: 'POST',
    body: {
      imageUrl: upload.url,
      name: '卡其色外套（验收）',
      category: 'outer',
      colors: ['卡其色'],
    },
  });
  const candidateId = tryon.candidate.id;
  cleanup = { candidateId, favoriteId: null, purchasedItemId: null };
  check(candidateId.startsWith('CD-'), `候选商品有唯一编号 ${candidateId}`);
  check(tryon.outfits.length >= 1 && tryon.outfits.length <= 3, `最多 3 套（实际 ${tryon.outfits.length} 套）`);
  check(tryon.demo === true, '未配置模型时搭配标记为演示数据');
  for (const outfit of tryon.outfits) {
    check(outfit.itemIds.includes(candidateId), `搭配包含想买的外套 ${outfit.id}`);
    check(outfit.items.length === outfit.itemIds.length, '每个编号都能对回真实衣物');
    check(outfit.items.every((item) => item.imageUrl), '搭配单品带真实图片地址');
    check(Boolean(outfit.reason), '每套都有一句理由');
  }
  const withJeans = tryon.outfits.find((outfit) => outfit.itemIds.includes(jeans.id));
  check(Boolean(withJeans), '有一套装包含蓝色牛仔裤');

  console.log('\n[4] 点「不想配牛仔裤」后换一套');
  const feedback = await request(`/api/tryon/${candidateId}/feedback`, {
    method: 'POST',
    body: {
      action: 'dislike',
      outfitItemIds: withJeans.itemIds,
      dislikedItemIds: [jeans.id],
    },
  });
  check(feedback.excludedItemIds.includes(jeans.id), '牛仔裤已被排除');
  check(feedback.outfits.length >= 1, `仍能搭出 ${feedback.outfits.length} 套`);
  for (const outfit of feedback.outfits) {
    check(outfit.itemIds.includes(candidateId), '新结果保留卡其色外套');
    check(!outfit.itemIds.includes(jeans.id), '新结果已排除牛仔裤');
    check(outfit.items.length === outfit.itemIds.length, '新结果仍对回真实衣物');
  }
  const allHaveBlack = feedback.outfits.every((outfit) => outfit.itemIds.includes(blackTrousers.id));
  check(allHaveBlack, '剩余的搭配使用黑色长裤');

  console.log('\n[5] 收藏一套搭配');
  const first = feedback.outfits[0];
  const loved = await request(`/api/tryon/${candidateId}/feedback`, {
    method: 'POST',
    body: {
      action: 'love',
      outfitItemIds: first.itemIds,
      reason: first.reason,
      demo: feedback.demo,
    },
  });
  check(Boolean(loved.favorite), '「愿意穿」写入收藏');
  cleanup.favoriteId = loved.favorite?.id || null;

  console.log('\n[6] 刷新后数据仍在');
  const boot1 = await request('/api/bootstrap');
  const storedCandidate = boot1.candidates.find((entry) => entry.id === candidateId);
  check(Boolean(storedCandidate), '候选商品已持久化');
  check(storedCandidate.excludedItemIds.includes(jeans.id), '排除状态已持久化');
  check(boot1.favorites.length >= 1, '收藏已持久化');
  check(boot1.wardrobe.length === boot0.wardrobe.length, '衣橱数量未因候选而增加');

  const reopened = await request(`/api/tryon/${candidateId}`);
  check(
    reopened.outfits.every((outfit) => !outfit.itemIds.includes(jeans.id)),
    '重新打开试搭仍排除牛仔裤'
  );

  console.log('\n[7] 今天怎么穿');
  const today = await request('/api/outfits/today', {
    method: 'POST',
    body: { occasion: '通勤', note: '想穿白色衬衫', excludedItemIds: [] },
  });
  check(today.outfits.length >= 1 && today.outfits.length <= 3, `返回不超过 3 套（实际 ${today.outfits.length} 套）`);
  check(today.demo === true, '未配置模型时标记为演示数据');
  for (const outfit of today.outfits) {
    check(outfit.items.length === outfit.itemIds.length, '今天搭配对回真实衣物');
    const categories = outfit.items.map((item) => item.category);
    check(categories.includes('bottom'), '今天搭配包含下装');
    check(categories.includes('top') || categories.includes('outer'), '今天搭配包含上装或外套');
  }

  console.log('\n[8] 只上传外套和裤子时的缺类别提示');
  const sparse = await request('/api/outfits/today', {
    method: 'POST',
    body: {
      occasion: '上课',
      note: '',
      excludedItemIds: boot1.wardrobe
        .filter((item) => item.category === 'top' || item.category === 'shoes')
        .map((item) => item.id),
    },
  });
  check(sparse.missing.some((entry) => entry.category === 'top'), '提示缺少上装');
  check(sparse.missing.some((entry) => entry.category === 'shoes'), '提示缺少鞋子');

  console.log('\n[9] 点击「已购入」进入衣橱');
  const purchase = await request(`/api/tryon/${candidateId}/purchase`, { method: 'POST' });
  cleanup.purchasedItemId = purchase.item.id;
  check(purchase.item.source === 'purchased', '已购入的衣物进入衣橱');
  const boot2 = await request('/api/bootstrap');
  check(
    boot2.wardrobe.some((item) => item.id === purchase.item.id),
    '衣橱里出现已购入的卡其外套'
  );
  check(
    boot2.candidates.find((entry) => entry.id === candidateId)?.status === 'purchased',
    '候选记录标记为已购入'
  );
  check(boot2.wardrobe.length === boot0.wardrobe.length + 1, '衣橱数量 +1');
}

async function runCleanup() {
  if (!cleanup) return;
  console.log('\n[清理] 恢复演示数据');
  const safe = async (fn) => {
    try {
      await fn();
    } catch (err) {
      console.warn('清理失败：', err.message);
    }
  };
  if (cleanup.favoriteId) await safe(() => request(`/api/favorites/${cleanup.favoriteId}`, { method: 'DELETE' }));
  if (cleanup.purchasedItemId) {
    await safe(() => request(`/api/wardrobe/${cleanup.purchasedItemId}`, { method: 'DELETE' }));
  }
  if (cleanup.candidateId) {
    await safe(() => request(`/api/candidates/${cleanup.candidateId}`, { method: 'DELETE' }));
  }
}

main()
  .then(async () => {
    await runCleanup();
    if (failures) {
      console.error(`\n验收失败：${failures} 项未通过`);
      process.exitCode = 1;
    } else {
      console.log('\n全部验收通过');
    }
  })
  .catch(async (err) => {
    console.error('\n验收中断：', err.message);
    await runCleanup();
    process.exitCode = 1;
  });