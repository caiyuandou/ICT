import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkColor, readReview } from '../server/outfit-assistant/workflow.js';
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
