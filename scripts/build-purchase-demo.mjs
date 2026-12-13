import fs from 'node:fs/promises';
import { ROOT } from '../server/env.js';
const base = ROOT + '/docs/competition';
const read = name => fs.readFile(base+'/evidence/'+name+'.json','utf8').then(JSON.parse);
const wardrobe = await read('wardrobe');
const critic = await read('dual');
const rows = (await read('benchmark-v6')).rows.filter(r=>r.caseId==='01-uniqlo');
const rules = (await fs.readFile(ROOT+'/public/js/purchase.js','utf8')).replace('export function','function');
const src = async name => 'data:image/png;base64,'+(await fs.readFile(base+'/img/'+name+'.png')).toString('base64');
const html = `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>搭了么 | 一件夹克的购买决定</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf7f0;color:#193b35;font:17px/1.65 "Microsoft YaHei",sans-serif}
main{width:min(1190px,93vw);margin:auto;padding:26px 0}header{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px}
header strong{font-size:23px}h1{font-size:clamp(30px,4vw,52px);letter-spacing:-1px;margin:12px 0 20px}h2{font-size:21px;margin:0 0 9px}p{margin:8px 0}
article{display:grid;grid-template-columns:46% 1fr;gap:4%}figure{margin:0}section{min-width:0}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:8px}.photos img{width:100%;display:block;border-radius:10px}
figcaption{text-align:center;padding:8px}button,label{font:inherit;font-size:16px;border:1px solid #bdb7a7;border-radius:8px;padding:7px 12px;background:#fffefa;color:inherit;cursor:pointer;display:inline-block;margin:0 5px 7px 0}
button[aria-pressed=true]{background:#193b35;color:white;border-color:#193b35}input{accent-color:#145240;vertical-align:middle}
#verdict{background:#143c35;color:#fff;border-radius:14px;padding:17px 22px;margin-top:15px;min-height:125px}#verdict.block{background:#853a20}#verdict strong{font-size:28px}
hr{border:0;border-top:1px solid #d8d2c4;margin:18px 0}small{color:#58675e;font-size:14px}
#facts{font-size:16px;color:#784629}label:has(input:not(:checked)){text-decoration:line-through;background:#e7e5de}
@media(max-width:800px){article{display:block}figure{width:82%;margin:auto}header{font-size:12px}section{margin-top:24px}main{padding:18px 0}header strong{white-space:nowrap}}
</style><main>
<header><strong>搭了么</strong><span>交互样例　2026 年 12 月试穿和点评记录回放　无实时模型调用</span></header>
<h1>明天见客户，这件夹克值得买吗？</h1>
<article><section class="photos-wrap"><div class="photos"><figure><img src="${await src('dual-black')}" alt="黑色夹克试穿"><figcaption>09 黑色</figcaption></figure>
<figure><img src="${await src('dual-brown')}" alt="深棕夹克试穿"><figcaption>38 深棕色</figcaption></figure></div>
<small>华为云 MaaS 外观复审偏向深棕。生成图只供搭配参考。</small></section>
<section><h2>客户怎么要求着装？</h2>
<button data-mode="unknown">还没确认</button><button data-mode="met">允许商务休闲</button><button data-mode="conflict">必须成套西装</button>
<p id="facts"></p><hr>
<h2>你有哪些旧衣？</h2><div id="items"></div>
<p id="matches"></p><small>勾选旧衣，筛选已记录的三套搭配。此处只演示示例衣橱。</small>
<div id="verdict" aria-live="polite"><strong></strong><p></p></div><p><small>建议依据包括商品点评、你确认的条件、旧衣组合与外观复审。</small></p>
</section></article></main><script>
${rules}
const {wardrobe,critic,rows}=${JSON.stringify({wardrobe,critic,rows}).replaceAll('<','\\u003c')};
const $=s=>document.querySelector(s);
const sets=wardrobe.sampleCombos.map(c=>c.items);
for(const name of new Set(sets.flat())){
 const label=document.createElement('label'),input=document.createElement('input');
 input.type='checkbox';input.value=name;input.checked=true;
 label.append(input,' '+name);$('#items').append(label);
}
let requirement='unknown';
function update(){
 for(const b of document.querySelectorAll('button'))b.setAttribute('aria-pressed',b.dataset.mode===requirement);
 const selected=[...document.querySelectorAll('input:checked')].map(n=>n.value);
 const valid=sets.filter(list=>list.every(n=>selected.includes(n)));
 const row=rows.find(r=>r.conditionIndex===(requirement==='met'?1:2));
 $('#facts').textContent=requirement==='unknown'?'外观复审只回答哪一种颜色更协调。先向客户核对着装要求。':'原始商品点评建议　'+row.primaryRecommendation;
 $('#matches').textContent=valid.length+' 套可用'+(valid.length?'，例如搭配'+valid[0].join('、')+'。':'。请确认是否有其他可搭配单品。');
 const [title,reason]=purchaseAdvice({requirement,activation:{outfitCount:valid.length},critic});
 $('#verdict strong').textContent=title;$('#verdict p').textContent=reason;
 $('#verdict').className=requirement==='conflict'?'block':'';
}
for(const b of document.querySelectorAll('button'))b.onclick=()=>{requirement=b.dataset.mode;update()};
$('#items').onchange=update;update();
</script></html>`;
await fs.writeFile(ROOT+'/public/pitch/case.html',html);
await fs.writeFile(base+'/一件夹克的购买决定.html',html);
