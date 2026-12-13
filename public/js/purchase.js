// A styling opinion cannot override a buyer's verified requirements.
export function purchaseAdvice({ requirement, activation, critic, otherColor }) {
  if (requirement === 'conflict') return ['暂不购买', '你确认这件商品不符合必备条件。即使试穿好看，也建议换款。'];
  if (requirement === 'unknown') return ['先问商家', '请先确认所需的尺码、材质或防水说明。生成图无法证明这些属性。'];
  if (activation?.duplicates?.length) return ['先比较旧衣', '衣橱中已有相近单品。请比较用途和版型，再决定是否有必要添置。'];
  if (!activation) return ['先查衣橱', '测算旧衣能搭出几套，再判断这件衣服是否值得添置。'];
  if (!activation.outfitCount) return ['先找搭配', '暂未找到可用组合，请核对衣橱是否录入完整。'];
  if (!critic?.scores || critic.demo) return ['外观待确认', '已有搭配方案，尚无有效视觉评分。请自行对照效果图。'];
  if (otherColor) return ['再比较款色', '本次外观复审更偏好另一款，切换后请重新测算衣橱。'];
  if (critic.verdict !== '推荐购入') return ['再看搭配风险', '请查看视觉复审中的版型、配色和场合意见。'];
  return ['可列入备选', '已找到 ' + activation.outfitCount + ' 套组合。请核对实物尺寸和预算后再下单。'];
}
