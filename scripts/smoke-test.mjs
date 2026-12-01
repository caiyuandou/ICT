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
  cleanup = { candidateId, favoriteId: null, purchasedItemId: null, cartItemIds: [] };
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

  console.log('\n[10] 更多搭配：按外套推荐可购买商品');
  const rec = await request('/api/products/recommend', {
    method: 'POST',
    body: { anchor: { category: 'outer', colors: ['米色'] }, limit: 6 },
  });
  check(Array.isArray(rec.products) && rec.products.length >= 3, `推荐至少 3 件商品（实际 ${rec.products?.length} 件）`);
  check(rec.products.every((product) => product.id.startsWith('P-')), '商品编号以 P- 开头');
  check(
    rec.products.every((product) => product.imageUrl && product.price >= 0 && product.buyUrl),
    '商品带图片、价格与购买链接'
  );
  check(rec.products.every((product) => Boolean(product.reason)), '每件商品带推荐理由');

  console.log('\n[11] 加入购物车、改数量、结算、移除');
  const product = rec.products[rec.products.length - 1];
  const added = await request('/api/cart', { method: 'POST', body: { productId: product.id } });
  cleanup.cartItemIds.push(added.item.id);
  check(added.item.qty >= 1, '商品已加入购物车');
  const baseQty = added.item.qty;
  const addedAgain = await request('/api/cart', { method: 'POST', body: { productId: product.id } });
  check(addedAgain.item.qty === baseQty + 1, '同商品再加一次数量累加');
  const cart = await request('/api/cart');
  check(cart.items.length >= 1, '购物车可查询');
  check(cart.total.count >= 1 && cart.total.amount >= 0, '购物车合计正确');
  const patched = await request(`/api/cart/${added.item.id}`, {
    method: 'PATCH',
    body: { qty: 3 },
  });
  check(patched.item.qty === 3, '修改购物车数量生效');
  const checkout = await request('/api/cart/checkout', { method: 'POST' });
  check(checkout.buyUrls.length >= 1, '结算返回购买链接');
  const removed = await request(`/api/cart/${added.item.id}`, { method: 'DELETE' });
  check(removed.ok === true, '可从购物车移除');
  cleanup.cartItemIds = cleanup.cartItemIds.filter((id) => id !== added.item.id);

  console.log('\n[12] 虚拟试穿（演示模式）');
  const profileInfo = await request('/api/profile');
  check(
    Array.isArray(profileInfo.models) && profileInfo.models.length === 8,
    `提供 8 个体型模特（实际 ${profileInfo.models?.length} 个）`
  );
  if (profileInfo.tryon?.demo) {
    const weightOnly = await request('/api/profile/match', {
      method: 'POST', body: { gender: 'female', weightKg: 60 },
    });
    check(weightOnly.profile.heightCm === null && weightOnly.profile.referenceHeightCm === 165,
      '只填体重时明确使用参考身高');
    const withHeight = await request('/api/profile/match', {
      method: 'POST', body: { gender: 'female', weightKg: 60, heightCm: 150 },
    });
    check(weightOnly.profile.modelImageUrl !== withHeight.profile.modelImageUrl,
      '同体重补充身高后可以匹配另一体型');
    for (const model of profileInfo.models) {
      const photo = await fetch(BASE + model.imageUrl);
      check(photo.ok && photo.headers.get('content-type') === 'image/jpeg', '体型模特照片可加载');
    }
    const profileSaved = await request('/api/profile', {
      method: 'POST',
      body: { gender: 'female', heightCm: 168, weightKg: 55 },
    });
    check(Boolean(profileSaved.profile?.bmi), '保存身高体重后计算 BMI');
    check(
      typeof profileSaved.profile?.modelImageUrl === 'string' &&
        profileSaved.profile.modelImageUrl.startsWith('/seed/models/'),
      '匹配到体型模特图'
    );
    const studio = profileInfo.studio;
    check(studio.looks.length >= 2, '提供同一人物的两种上身效果');
    for (const look of studio.looks) {
      const { task } = await request('/api/virtual-tryon', {
        method: 'POST',
        body: { personImageUrl: studio.personImageUrl, garmentImageUrl: look.imageUrl,
          garmentCategory: look.category, garmentName: look.name },
      });
      check(task.demo && task.status === 'succeeded' && task.resultUrl === look.resultUrl, '示例返回对应款式');
      for (const url of [studio.personImageUrl, look.imageUrl, task.resultUrl]) {
        const image = await fetch(BASE + url);
        check(image.ok && image.headers.get('content-type') === 'image/jpeg', '照片可加载');
      }
      const reopened = await request(`/api/virtual-tryon/${task.id}`);
      check(reopened.task.resultUrl === task.resultUrl, '可再次查询试穿结果');
    }
    const custom = await fetch(BASE + '/api/virtual-tryon', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personImageUrl: upload.url, garmentImageUrl: studio.looks[0].imageUrl }),
    });
    check(custom.status === 503, '未配置服务时自选照片返回服务提示');
  } else {
    console.log('  skip 已配置真实试衣服务，跳过演示试穿用例');
  }

  console.log('\n[13] 试搭换一套（shuffle）');
  const shuffled = await request(`/api/tryon/${candidateId}/feedback`, {
    method: 'POST',
    body: { action: 'shuffle' },
  });
  check(Array.isArray(shuffled.outfits) && shuffled.outfits.length >= 1, '换一套后仍返回搭配');
  for (const outfit of shuffled.outfits) {
    check(outfit.itemIds.includes(candidateId), '换一套后仍包含候选商品');
    check(outfit.items.length === outfit.itemIds.length, '换一套后对回真实衣物');
  }
  const afterShuffle = await request(`/api/tryon/${candidateId}`);
  check(
    JSON.stringify(afterShuffle.outfits.map((o) => o.itemIds.join('-')).sort()) ===
      JSON.stringify(shuffled.outfits.map((o) => o.itemIds.join('-')).sort()),
    '换一套结果已持久化'
  );

  console.log('\n[14] 上传识别匹配商品库');
  const matched = await request('/api/products/match', {
    method: 'POST',
    body: { category: 'outer', colors: ['米色'], name: '米色风衣' },
  });
  check(Boolean(matched.product?.id), '匹配到商品库同款');
  check(matched.product?.buyUrl && matched.product?.price >= 0, '同款带价格与购买链接');
  const linkedItem = await request('/api/wardrobe', {
    method: 'POST',
    body: {
      name: '测试同款衣物',
      category: 'outer',
      colors: ['米色'],
      imageUrl: matched.product.imageUrl,
      productId: matched.product.id,
    },
  });
  check(linkedItem.item.productId === matched.product.id, '衣橱单品保存了同款编号');
  check(linkedItem.item.product?.price === matched.product.price, '衣橱单品带回同款价格');
  await request(`/api/wardrobe/${linkedItem.item.id}`, { method: 'DELETE' });

  console.log('\n[15] 成衣库和即看样片');
  check(boot0.catalog.length >= 28, '成衣库含服装、鞋子和耳饰');
  check(boot0.catalog.filter((item) => item.category === 'earrings').length >= 4, '耳饰可独立选择');
  check(profileInfo.studio.looks.length >= 6, '提供至少六款即看样片');
  check(boot0.weatherCities.some((city) => city.id === 'shanghai'), '页面可选择公开城市天气');
  for (const item of boot0.catalog) {
    const asset = await fetch(BASE + item.imageUrl);
    check(asset.ok && asset.headers.get('content-type') === (item.category === 'earrings' ? 'image/png' : 'image/jpeg'),
      `成衣素材可加载：${item.name}`);
  }
  const originalShirt = await request('/api/wardrobe', {
    method: 'POST', body: { catalogId: 'white-shirt' },
  });
  check(originalShirt.item.id === shirt.id, '已有旧种子图单品时复用衣橱编号');
  const [firstPreset, secondPreset] = await Promise.all([1, 2].map(() => request('/api/wardrobe', {
    method: 'POST', body: { catalogId: 'black-puffer' },
  })));
  try {
    check(firstPreset.item.id === secondPreset.item.id && firstPreset.item.catalogId === 'black-puffer', '重复加入成衣时只保存一件');
    check(firstPreset.item.imageUrl.endsWith('/black-puffer.jpg'), '成衣使用库内高清图片');
  } finally {
    if (!boot0.wardrobe.some((item) => item.id === firstPreset.item.id)) {
      await request(`/api/wardrobe/${firstPreset.item.id}`, { method: 'DELETE' });
    }
  }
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
  for (const cartId of cleanup.cartItemIds || []) {
    await safe(() => request(`/api/cart/${cartId}`, { method: 'DELETE' }));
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
