// Default is local only. Each live question costs at most five MaaS requests.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadEnv } from '../server/env.js';
import { productPhoto } from '../server/outfit-assistant/images.js';
import { extractModelJson, maasSettings, requestMaas } from '../server/outfit-assistant/maas.js';
import { maasAdapters, reviewGarments } from '../server/outfit-assistant/workflow.js';

const goods = {
  'beige-coat':'风衣', 'black-loafers':'乐福鞋', 'black-puffer':'羽绒服', 'black-sandals':'凉鞋',
  'black-trousers':'西裤', 'blue-jeans':'牛仔裤', 'blue-linen':'亚麻衬衫', 'cocoa-overcoat':'长大衣',
  'cream-tee':'短袖T恤', 'denim-jacket':'牛仔夹克', 'gray-knit':'针织衫', 'green-hoodie':'卫衣',
  'hiking-boots':'徒步靴', 'linen-shorts':'短裤', 'mesh-runners':'跑鞋', 'olive-shell':'冲锋衣',
  'pleated-skirt':'百褶裙', 'sage-cargo':'工装裤', 'white-shirt':'衬衫', 'white-sneakers':'运动鞋',
};
const run = process.argv.includes('--live');
const limit = Number(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] ?? 100);
if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('limit 应为 1 到 100');
const cases = [];
for (const [i,[file,product]] of Object.entries(goods).entries()) {
  const photo = await productPhoto(path.join(ROOT,'public/seed/catalog',file+'.jpg'),'A');
  // Experimental merchant fields are synthetic, never facts about a real SKU.
  for (const [j,field] of ['品类','防水','成分','库存尺码','预算'].entries()) {
    const ok = (i+j)%2 === 0;
    const price = 150 + i * 7;
    const [condition, details] = [
      ['活动明确'+(ok?'允许':'禁止')+'穿'+product+'。', {sku:product}],
      ['要求有明确的防水说明。',{waterResistance:ok?'商家明确标注防水':'仅防泼水，无防水承诺'}],
      ['要求商家提供不含羊毛的成分证明。',{fabric:ok?'成分为100%聚酯纤维':'未标明成分'}],
      ['只接受商家有现货的指定规格 X2。',{sizing:ok?'X2 有现货':'X2 售罄，仅 X1 有货'}],
      ['预算上限 '+price+' 元，含等于。',{sku:product+'，含税到手价 '+(ok?price:price+1)+' 元'}],
    ][j];
    const note = '周末室内活动，仅判断本件是否满足以下唯一必备条件。证据不足视为不满足。'+condition;
    cases.push({id:file+'/'+field,split:i<16?'development':'holdout',expected:ok,
      input:{product,details,note,scenes:['weekend'],photos:[photo]}});
  }
}
const out = path.join(ROOT,'data/outfit-assistant','purchase-'+(run?'live-':'plan-')+Date.now());
await mkdir(out,{recursive:true});
const manifest = cases.map(({id,split,expected,input:{photos,...plain}}) =>
  ({id,split,expected,...plain,sha256:photos[0].evidence.digest}));
await writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
console.log(out, cases.length, 'tasks;',new Set(manifest.map(r=>r.sha256)).size,'unique images');
if (!run) {
  console.log('Local validation only. No calls made.');
  process.exit(0);
}
loadEnv();
const settings = maasSettings();
settings.textModel = settings.visionModel;
const arms = ['direct','prompt','workflow'];
const rows = [];
for (const [i,c] of cases.slice(0,limit).entries()) {
  for (let j=0;j<3;j++) {
    const arm = arms[(i+j)%3];
    const {product,details,note,photos} = c.input;
    const row = {id:c.id,split:c.split,arm,expected:c.expected,answer:null,calls:0};
    const start = Date.now();
    try {
      if (arm === 'workflow') {
        const result = await reviewGarments(c.input,{...maasAdapters(settings),emitRaw:()=>{row.calls++;}});
        const options = result.reviews[0].options;
        if (options.length===1) row.answer = options[0].recommendedIds.includes('A');
        row.reason = result.summary;
        row.repairs = result.repairAttempts;
      } else {
        const hint = arm==='prompt' ? '分开核对可见信息和商家资料，逐项核实硬条件，禁止编造未注明属性。' : '';
        const messages = [{role:'user',content:[
          {type:'image_url',image_url:{url:photos[0].dataUrl}},
          {type:'text',text:JSON.stringify({product,details,note})+hint+'仅返回 JSON，字段 eligible 为布尔值，reason 为理由。'},
        ]}];
        row.calls++;
        const res = await requestMaas(settings,{model:settings.visionModel,messages,maxTokens:1800});
        if (res.failure) throw Error(res.failure);
        const answer = extractModelJson(res.content);
        if (typeof answer.eligible==='boolean') row.answer = answer.eligible;
        row.reason = answer.reason;
      }
    } catch (e) { row.error = e.message.slice(0,160); }
    row.elapsedMs = Date.now()-start;
    row.correct = row.answer === row.expected;
    rows.push(row);
    const summary = ['development','holdout'].flatMap(split=>arms.map(arm=>{
      const group=rows.filter(r=>r.arm===arm && r.split===split);
      return {split,arm,total:group.length,correct:group.filter(r=>r.correct).length,
        incomplete:group.filter(r=>r.answer===null).length,
        falseAccept:group.filter(r=>!r.expected && r.answer===true).length,
        negatives:group.filter(r=>!r.expected).length};
    }));
    await writeFile(path.join(out,'results.json'),JSON.stringify({model:settings.visionModel,summary,rows},null,2));
    if (/401|403|429|81006|fetch failed/i.test(row.error||'')) throw Error('接口不可用，已停止并保存进度');
  }
}
