function piece(id, name, category, colors, material, warmth, weatherproof = false) {
  return {
    id, name, category, colors, material, warmth, weatherproof,
    imageUrl: `/seed/catalog/${id}.${category === 'earrings' ? 'png' : 'jpg'}`,
  };
}

export const catalog = [
  piece('white-shirt', '白色棉衬衫', 'top', ['白色'], '棉府绸', 1),
  piece('gray-knit', '炭灰圆领针织衫', 'top', ['灰色'], '细针织', 3),
  piece('cream-tee', '奶油色纯棉短袖', 'top', ['米色'], '棉平纹', 0),
  piece('green-hoodie', '森林绿连帽卫衣', 'top', ['绿色'], '毛圈棉', 3),
  piece('stripe-knit', '海军蓝条纹针织衫', 'top', ['蓝色', '白色'], '棉针织', 2),
  piece('blue-linen', '浅蓝亚麻衬衫', 'top', ['蓝色'], '亚麻', 0),
  piece('black-trousers', '黑色直筒西裤', 'bottom', ['黑色'], '西装斜纹', 2),
  piece('blue-jeans', '蓝色直筒牛仔裤', 'bottom', ['蓝色'], '丹宁布', 2),
  piece('pleated-skirt', '炭灰百褶半裙', 'bottom', ['灰色'], '西装混纺', 1),
  piece('sand-chinos', '沙色阔腿休闲裤', 'bottom', ['卡其色'], '棉斜纹', 1),
  piece('sage-cargo', '鼠尾草绿工装裤', 'bottom', ['绿色'], '轻量梭织', 1),
  piece('linen-shorts', '奶油色亚麻短裤', 'bottom', ['米色'], '亚麻', 0),
  piece('beige-coat', '米色束腰风衣', 'outer', ['米色'], '风衣斜纹', 2),
  piece('denim-jacket', '靛蓝牛仔夹克', 'outer', ['蓝色'], '丹宁布', 2),
  piece('black-puffer', '炭黑连帽羽绒服', 'outer', ['黑色'], '哑光防风面料', 4),
  piece('cocoa-overcoat', '可可色羊毛大衣', 'outer', ['棕色'], '羊毛呢', 4),
  piece('olive-shell', '橄榄绿防水冲锋衣', 'outer', ['绿色'], '防水梭织', 1, true),
  piece('taupe-blazer', '灰褐色羊毛西装', 'outer', ['棕色'], '羊毛混纺', 2),
  piece('white-sneakers', '白色皮面板鞋', 'shoes', ['白色'], '粒面皮革', 1),
  piece('black-loafers', '黑色皮革乐福鞋', 'shoes', ['黑色'], '抛光皮革', 1),
  piece('suede-boots', '深棕麂皮短靴', 'shoes', ['棕色'], '麂皮', 3),
  piece('mesh-runners', '银灰网面跑鞋', 'shoes', ['灰色'], '透气网面', 1),
  piece('black-sandals', '黑色皮革凉鞋', 'shoes', ['黑色'], '粒面皮革', 0),
  piece('hiking-boots', '深橄榄防水登山靴', 'shoes', ['绿色'], '防水织物', 3, true),
  piece('pearl-stud', '珍珠耳钉', 'earrings', ['白色'], '珍珠', 0),
  piece('gold-stud', '金珠耳钉', 'earrings', ['金色'], '亮面金属', 0),
  piece('gold-hoop', '细金耳圈', 'earrings', ['金色'], '亮面金属', 0),
  piece('crystal-stud', '四爪水晶耳钉', 'earrings', ['银色'], '水晶与镀银金属', 0),
];

const byId = new Map(catalog.map((item) => [item.id, item]));
const byImage = new Map(catalog.map((item) => [item.imageUrl, item]));
const legacyImages = new Set([
  'white-shirt', 'gray-knit', 'black-trousers', 'blue-jeans', 'white-sneakers', 'beige-coat',
]);

export function findCatalogItem(id) {
  return byId.get(id) || null;
}

export function catalogImage(imageUrl) {
  const id = /^\/seed\/([a-z-]+)\.svg$/.exec(imageUrl)?.[1];
  return legacyImages.has(id) ? byId.get(id).imageUrl : imageUrl;
}

export function catalogItemForImage(imageUrl) {
  return byImage.get(catalogImage(imageUrl)) || null;
}
