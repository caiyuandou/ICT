import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkColor, readReview, reviewGarments } from '../server/outfit-assistant/workflow.js';
import { evaluateDeterministicConstraints, verifyDeterministicConsistency } from '../server/outfit-assistant/constraints.js';
import { validateModelOutfits } from '../server/recommend.js';
import { purchaseAdvice } from '../public/js/purchase.js';
import { readEvidence } from '../server/evidence.js';
import { registerOutfitAssistant } from '../server/outfit-assistant/routes.js';

// Fixed, synthetic boundary checks. No inference, user data or test-set accuracy.
test('100 offline cases', async t => {
  const colors = ['黑','蓝','黄','紫','绿','白','粉','橙','棕','红'];
  for (const [i,color] of colors.entries()) {
    for (const conflict of [false,true]) {
      await t.test('color '+color+' '+conflict, () => assert.equal(
        checkColor(color, conflict ? colors[(i+1)%colors.length] : color), conflict ? 'review' : 'aligned'));
    }
  }
  const wardrobe = ['top','bottom','outer','shoes','invalid'].map((category,i) => ({ id:String(i), category }));
  const sets = ['01','12','013','012','123','0123','10','21','310','321',
    '05','02','03','11','014','1234','01234','01x','13','23'];
  for (const [i,ids] of sets.entries()) {
    await t.test('wardrobe '+ids, () => assert.equal(validateModelOutfits(
      [{itemIds:[...ids],reason:'test'}], {wardrobe}).length, i<10 ? 1 : 0));
  }
  for (const id of ['A','B','C','D']) {
    for (const ref of ['valid','missing-image','missing-rule','unknown','wrong-color']) {
      await t.test('reference '+id+' '+ref, () => {
        const references = ['image:'+id,'kb:k'];
        if (ref==='missing-image') references.shift();
        if (ref==='missing-rule') references.pop();
        if (ref==='unknown') references.push('kb:invented');
        const options = [{ recommendedIds: [ref==='wrong-color' ? 'X' : id], reason:'r', pairing:'p' }];
        const parse = () => readReview({summary:'s', byScene:{client:{options,references}}},
          [{id:'client',label:'会面',knowledgeIds:['k']}],[{id,label:id}],new Set(['image:'+id,'kb:k']));
        if (ref==='valid') assert.doesNotThrow(parse);
        else assert.throws(parse);
      });
    }
  }
  const critics = [null, {demo:true}, {scores:{}, verdict:'推荐购入'}, {scores:{},verdict:'慎买或换款'}];
  const activations = [null,{outfitCount:0},{outfitCount:1},{outfitCount:3},{outfitCount:4,duplicates:[{}]}];
  for (const [i,critic] of critics.entries()) {
    for (const [j,activation] of activations.entries()) {
      await t.test('requirement '+i+' '+j, () => {
        for (const [requirement,label] of [['unknown','先问商家'],['conflict','暂不购买']]) {
          assert.equal(purchaseAdvice({requirement,activation,critic})[0], label);
        }
      });
      await t.test('reuse '+i+' '+j, () => {
        const expected = ['先查衣橱','先找搭配',null,null,'先比较旧衣'][j] ??
          ['外观待确认','外观待确认','可列入备选','再看搭配风险'][i];
        assert.equal(purchaseAdvice({requirement:'met',activation,critic})[0], expected);
      });
    }
  }
});

test('evidence reads records, ignores aggregate claims and handles missing or broken runs', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(),'daleme-eval-'));
  assert.equal(readEvidence(tmp,tmp).tryonStress,null);
  const folder = path.join(tmp,'outfit-assistant','tryon-stress-2026-01-01');
  mkdirSync(folder,{recursive:true});
  const file = path.join(folder,'results.json');
  writeFileSync(file, JSON.stringify({ranAt:'2026-01-01',total:20,records:[
    {status:'succeeded',elapsedMs:1200},{status:'failed',elapsedMs:3000},{status:'succeeded'}]}));
  const r = readEvidence(tmp).tryonStress;
  assert.deepEqual([r.totalCases,r.succeededCases,r.avgSeconds,r.timed],[3,2,1.2,1]);
  writeFileSync(file,'broken');
  assert.equal(readEvidence(tmp).tryonStress,null);
});

test('unconfigured critic never picks A or fabricates scores',async () => {
  process.env.MAAS_API_KEY = '';
  const routes = new Map();
  registerOutfitAssistant({addRoute:(_,key,f)=>routes.set(key,f), HttpError:Error, publicDir:path.resolve('public')});
  const items = ['09','38'].map(code=>({resultImageUrl:'/seed/assistant/486816-'+code+'.jpg'}));
  const result = await routes.get('/api/tryon-critic')({body:{items}});
  assert.deepEqual([result.demo,result.winner,result.scores],[true,null,null]);
});

test('deterministic budget and stock verifier catches exact boundaries without guesswork', () => {
  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '风衣，含税到手价 150 元' },
    note: '预算上限 150 元，含等于。',
  })[0].status, 'satisfied');

  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '风衣，含税到手价 150 元' },
    note: '预算上限 150 元（不含等于）。',
  })[0].status, 'violated');

  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '乐福鞋，含税到手价 158 元' },
    note: '预算上限 157 元，含等于。',
  })[0].status, 'violated');

  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '乐福鞋' },
    note: '预算上限 200 元，含等于。',
  })[0].status, 'insufficient');

  assert.equal(evaluateDeterministicConstraints({
    details: { sizing: 'X2 有现货' },
    note: '只接受商家有现货的指定规格 X2。',
  })[0].status, 'satisfied');

  assert.equal(evaluateDeterministicConstraints({
    details: { sizing: 'X2 售罄，仅 X1 有货' },
    note: '只接受商家有现货的指定规格 X2。',
  })[0].status, 'violated');

  assert.equal(evaluateDeterministicConstraints({
    details: { sizing: '仅 M 码有货' },
    note: '只接受商家有现货的指定规格 L。',
  })[0].status, 'violated');

  // Adversarial negation & multi-price priority cases
  for (const text of ['M码暂无现货', 'M码无现货', 'M码没有现货', 'M码没现货', 'M码暂缺', 'M码无库存', 'M码暂无现货，S码有现货']) {
    assert.equal(evaluateDeterministicConstraints({
      details: { sizing: text },
      note: '只接受商家有现货的指定尺码 M。',
    })[0].status, 'violated', text);
  }
  for (const text of ['M码有现货', 'S码暂无现货，M码有现货']) {
    assert.equal(evaluateDeterministicConstraints({
      details: { sizing: text },
      note: '只接受商家有现货的指定尺码 M。',
    })[0].status, 'satisfied', text);
  }
  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '标价199元，含运费总价229元' },
    note: '预算220元。',
  })[0].status, 'violated');
  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '原价399元，券后到手价199元' },
    note: '预算220元。',
  })[0].status, 'satisfied');
  assert.equal(evaluateDeterministicConstraints({
    details: { sku: '标价199元，运费30元' },
    note: '含运费总价预算上限 220 元（含等于）。',
  })[0].status, 'violated');
});

test('decoupled flat schema adapts cleanly while preserving strict readReview and deterministic guardrails', async () => {
  const flatValid = {
    summary: '符合预算上限，可以推荐。',
    scenes: [{
      scene: 'weekend',
      decisions: [{ condition: null, recommendedIds: ['A'] }],
      explanations: [{ reason: '到手价 150 元未超预算。', pairing: '搭直筒裤和休闲鞋。' }],
      references: ['image:A', 'kb:weekend-walking'],
    }],
    ask: [],
  };
  const parsed = readReview(
    flatValid,
    [{ id: 'weekend', label: '周末', knowledgeIds: ['weekend-walking'] }],
    [{ id: 'A', label: '款色 A' }],
    new Set(['image:A', 'kb:weekend-walking']),
  );
  assert.deepEqual(parsed.reviews[0].options[0].recommendedIds, ['A']);
  assert.equal(parsed.reviews[0].options[0].reason, '到手价 150 元未超预算。');

  // Strict check: missing references in flat schema is still strictly rejected.
  assert.throws(() => readReview(
    { ...flatValid, scenes: [{ ...flatValid.scenes[0], references: [] }] },
    [{ id: 'weekend', label: '周末', knowledgeIds: ['weekend-walking'] }],
    [{ id: 'A', label: '款色 A' }],
    new Set(['image:A', 'kb:weekend-walking']),
  ), /无效引用/);

  // Deterministic consistency check catches model contradicting a violated budget check.
  const violated = evaluateDeterministicConstraints({
    details: { sku: '外套，含税到手价 201 元' },
    note: '预算上限 200 元，含等于。',
  });
  assert.throws(() => verifyDeterministicConsistency(parsed, violated), /程序硬约束校验冲突/);

  // Targeted repair recovers from a JSON syntax error inside compose.
  const tinyJpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  let repairCalls = 0;
  const recovered = await reviewGarments({
    photos: [{ id: 'A', dataUrl: tinyJpg, evidence: { digest: 'demo' } }],
    product: '风衣',
    details: { sku: '风衣，含税到手价 150 元' },
    note: '预算上限 150 元，含等于。',
    scenes: ['weekend'],
  }, {
    observe: async () => ({ visual: { category: '风衣', color: '卡其色' }, uncertainty: [] }),
    compose: async () => {
      const err = new SyntaxError('Unexpected token in JSON');
      err.rawContent = '{"summary": "broken"';
      throw err;
    },
    repairReview: async (_ctx, _invalid, errorMessage) => {
      repairCalls++;
      assert.match(errorMessage, /JSON/);
      return flatValid;
    },
  });
  assert.equal(repairCalls, 1);
  assert.equal(recovered.repairAttempts, 1);
  assert.deepEqual(recovered.reviews[0].options[0].recommendedIds, ['A']);
});
