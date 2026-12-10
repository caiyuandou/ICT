import { ChatInputError, outfitSlots, previousCard } from './chat.js';

const periods = ['上午', '下午', '晚上'];
const officeTop = /衬衫|针织|polo/i;
const officeBottom = /西裤|斜纹|卡其|西装|半裙/;
const officeShoes = /德比|乐福|牛津|正装|皮鞋|切尔西/;
const rainShoes = /防泼水|防水|雨靴/;
const waterproofShoes = /防水|雨靴/;
const suitJacket = /西装外套|西服|成套西装/;

const scenes = {
  'client-casual': { label: '见客户 · 商务休闲', note: '按允许商务休闲安排。素色内搭配利落下装，见面前整理领口。',
    rules: { top: officeTop, bottom: officeBottom, shoes: officeShoes } },
  'client-formal': { label: '见客户 · 要求成套西装', note: '请用成套西装及正装鞋，核对上衣和下装是否同套。',
    rules: { outerwear: suitJacket, top: /正装衬衫/, bottom: /成套西装裤/, shoes: /牛津|正装皮鞋/ } },
  rain: { label: '雨天短途步行', note: '按普通降雨安排。鞋要核对防泼水和湿地抓地说明，外套用伞遮雨。',
    rules: { shoes: rainShoes }, carry: '带折叠伞，通勤短途尽量避开积水。' },
  'heavy-rain': { label: '大雨 · 必须穿防水鞋', note: '出门前确认该鞋款有明确防水说明及湿地抓地信息。',
    rules: { shoes: waterproofShoes }, carry: '带雨具，尽量避开积水路线。' },
  date: { label: '休闲约会', note: '按咖啡馆或休闲餐厅安排。外套可以敞开穿，露出浅色内搭。', rules: {} },
  casual: { label: '日常休闲', note: '沿用当前的搭配，按室内外体感调整外套开合。', rules: {} },
};

export const dayScenes = Object.entries(scenes).map(([id, { label }]) => ({ id, label }));

const defaults = {
  top: [
    ['浅米色细针织圆领衫', '用浅色衬出深色外套，领口保持清爽。'],
    ['白色正装衬衫', '成套西装场合用素色衬衫，检查领口平整。'],
  ],
  bottom: [
    ['深灰直筒西裤', '裤脚略离地，进室内更利落。'],
    ['成套西装裤', '与正装外套一起确认面料和颜色。'],
  ],
  shoes: [
    ['干净的黑色德比鞋', '适合商务休闲和日常餐厅。'],
    ['黑色防泼水德比鞋', '购买前核对防泼水和湿地抓地说明，按普通雨天使用。'],
    ['黑色防水步行鞋', '挑商家明确标注防水和湿地抓地信息的款。'],
    ['黑色牛津正装皮鞋', '适合需要成套商务西装的会面。'],
  ],
  bag: [['深棕简洁斜挎包', '保留一个能装手机、证件和折叠伞的尺寸。']],
  accessories: [['简约手表和深色细皮带', '保持低调，皮带和鞋走同一深色系。']],
};

function accepted(entry, scene) {
  const rule = scenes[scene].rules[entry.slot];
  return !rule || rule.test(entry.item);
}

export function readDayPlanInput(body) {
  const sceneIds = body?.scenes;
  if (!Array.isArray(sceneIds) || sceneIds.length !== periods.length ||
      sceneIds.some(id => typeof id !== 'string' || !Object.hasOwn(scenes, id))) {
    throw new ChatInputError('请为上午、下午和晚上各选一个场合。');
  }
  const prior = previousCard(body.card);
  if (body.anchor !== undefined && typeof body.anchor !== 'string') throw new ChatInputError('锁定外套的名称无效。');
  const anchor = body.anchor?.trim().replace(/\s+/g, ' ') || prior.get('outerwear')?.item;
  if (!anchor || anchor.length > 120) throw new ChatInputError('请填写要全天保留的外套名称及款色。');
  return { sceneIds, prior, anchor };
}

function recommendedPaths(choices, seed, sceneIds) {
  let paths = [{ items: [], cost: 0, timing: '' }];
  for (const scene of sceneIds) {
    const eligible = choices.filter(entry => accepted(entry, scene));
    // Locked items and the suit requirement can make a slot unsatisfiable.
    paths = (eligible.length ? eligible : choices).map(entry => paths.map(path => {
      const previous = path.items.at(-1) ?? seed;
      const changed = Boolean(previous && previous.item !== entry.item);
      return { items: [...path.items, entry], cost: path.cost + Number(changed), timing: path.timing + Number(changed) };
    }).sort(comparePaths)[0]);
  }
  return paths.sort(comparePaths)[0].items;
}

function comparePaths(a, b) {
  return a.cost - b.cost || a.timing.localeCompare(b.timing);
}

export function planOutfitDay({ sceneIds, prior, anchor }) {
  const current = new Map(prior);
  const previousOuterwear = current.get('outerwear');
  const paths = new Map(outfitSlots.map(([slot, label]) => {
    const seed = current.get(slot);
    if (slot === 'outerwear') {
      const outerwear = { slot, label, item: anchor, fixed: true,
        tip: previousOuterwear?.item === anchor ? previousOuterwear.tip : '按已确认的商品及款色全天保留。' };
      return [slot, sceneIds.map(() => outerwear)];
    }
    const choices = seed?.fixed ? [seed] : [seed, ...defaults[slot].map(([item, tip]) => ({
      slot, label, item, tip, fixed: false,
    }))].filter(Boolean);
    return [slot, recommendedPaths(choices, seed, sceneIds)];
  }));
  const stages = sceneIds.map((scene, index) => {
    const profile = scenes[scene];
    const card = outfitSlots.map(([slot]) => paths.get(slot)[index]);
    const changes = card.flatMap(entry => {
      const previous = index === 0 ? prior.get(entry.slot) : paths.get(entry.slot)[index - 1];
      return previous && previous.item !== entry.item
        ? [{ slot: entry.slot, label: entry.label, from: previous.item, to: entry.item }] : [];
    });
    const conflicts = card.filter(entry => !accepted(entry, scene)).map(({ slot, label }) =>
      slot === 'outerwear' ? '锁定外套无法满足成套西装要求，请确认着装要求或解锁更换。' :
        '保留的' + label + '无法满足本段要求，请核对条件或取消锁定。');
    return { period: periods[index], scene, label: profile.label, note: profile.note, carry: profile.carry || '', card, changes, conflicts };
  });
  const locked = stages[0].card.filter(entry => entry.fixed);
  const totalChanges = stages.reduce((sum, stage) => sum + stage.changes.length, 0);
  return { locked, totalChanges, usesCurrentCard: prior.size > 0, stages };
}
