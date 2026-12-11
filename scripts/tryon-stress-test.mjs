import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'http://127.0.0.1:3000';
const OUT_DIR = path.resolve('data/outfit-assistant/tryon-stress-2026-12-11');

async function uploadLocal(relPath) {
  const buf = await readFile(path.resolve(relPath));
  const ext = path.extname(relPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const res = await fetch(BASE + '/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: `data:${mime};base64,${buf.toString('base64')}` }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`upload ${relPath} failed: ${json.error || res.status}`);
  return json.url;
}

async function runTryon({ name, personImageUrl, garmentImageUrl, garmentCategory, garmentPhotoType = 'auto' }) {
  const t0 = Date.now();
  const res = await fetch(BASE + '/api/virtual-tryon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personImageUrl,
      garmentImageUrl,
      garmentCategory,
      garmentPhotoType,
      garmentName: name,
      forceLive: true,
    }),
  });
  const created = await res.json();
  if (!res.ok) return { name, status: 'http-error', error: created.error || res.status, elapsedMs: Date.now() - t0 };
  let task = created.task;
  while (task.status === 'running') {
    await new Promise((r) => setTimeout(r, 1500));
    const poll = await (await fetch(BASE + '/api/virtual-tryon/' + task.id)).json();
    task = poll.task;
  }
  return {
    name,
    taskId: task.id,
    status: task.status,
    provider: task.provider,
    garmentCategory,
    garmentPhotoType,
    personImageUrl,
    garmentImageUrl,
    resultUrl: task.resultUrl,
    elapsedMs: task.elapsedMs ?? Date.now() - t0,
    error: task.error || null,
  };
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  // Upload two real external full-body person photos (simulating user self full-body uploads!)
  const realManA = await uploadLocal('data/outfit-assistant/benchmark-2026-12-09/assets/levis-501-rinse-test.jpg');
  const realManB = await uploadLocal('data/outfit-assistant/benchmark-2026-12-09/assets/levis-501-black-test.jpg');
  const realWomanC = await uploadLocal('public/seed/studio/model.jpg');

  const records = [];
  const log = (rec) => {
    records.push(rec);
    console.log(
      `[${records.length}] ${rec.name} => ${rec.status} (${((rec.elapsedMs || 0) / 1000).toFixed(1)}s) ${rec.resultUrl || rec.error}`
    );
  };

  // Group 1: Custom uploaded full-body photo A (real denim shirt + jeans model) -> Puffer jacket -> Layered Sage Cargo pants
  const r1 = await runTryon({
    name: '自定义全身照A·穿黑色羽绒服',
    personImageUrl: realManA,
    garmentImageUrl: '/seed/catalog/black-puffer.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r1);

  if (r1.resultUrl) {
    const r2 = await runTryon({
      name: '自定义全身照A·连环叠穿鼠尾草工装裤',
      personImageUrl: r1.resultUrl,
      garmentImageUrl: '/seed/catalog/sage-cargo.jpg',
      garmentCategory: 'bottom',
      garmentPhotoType: 'flat-lay',
    });
    log(r2);
  }

  // Group 2: Custom uploaded full-body photo B (real hoodie guy) -> Taupe Blazer (formal transformation!)
  const r3 = await runTryon({
    name: '自定义全身照B·卫衣秒换卡其西装外套',
    personImageUrl: realManB,
    garmentImageUrl: '/seed/catalog/taupe-blazer.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r3);

  // Group 3: Custom uploaded full-body woman C -> Cocoa Long Overcoat -> Layered Pleated Skirt
  const r4 = await runTryon({
    name: '自定义全身照女C·穿深咖长款大衣',
    personImageUrl: realWomanC,
    garmentImageUrl: '/seed/catalog/cocoa-overcoat.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r4);

  if (r4.resultUrl) {
    const r5 = await runTryon({
      name: '自定义全身照女C·连环叠穿百褶半裙',
      personImageUrl: r4.resultUrl,
      garmentImageUrl: '/seed/catalog/pleated-skirt.jpg',
      garmentCategory: 'bottom',
      garmentPhotoType: 'flat-lay',
    });
    log(r5);
  }

  // Group 4: Curvy female model (大码体型压测) -> Beige Trench Coat -> Striped Knit? No, Beige Coat + Pleated Skirt
  const r6 = await runTryon({
    name: '女宽厚体型·穿米色长风衣',
    personImageUrl: '/seed/models/female-curvy.jpg',
    garmentImageUrl: '/seed/catalog/beige-coat.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r6);

  const r7 = await runTryon({
    name: '女宽厚体型·穿百褶半裙',
    personImageUrl: '/seed/models/female-curvy.jpg',
    garmentImageUrl: '/seed/catalog/pleated-skirt.jpg',
    garmentCategory: 'bottom',
    garmentPhotoType: 'flat-lay',
  });
  log(r7);

  // Group 5: Curvy male model (男大码压测) -> Olive Shell Jacket -> Linen Shorts (exposed legs test!)
  const r8 = await runTryon({
    name: '男宽厚体型·穿橄榄绿冲锋衣',
    personImageUrl: '/seed/models/male-curvy.jpg',
    garmentImageUrl: '/seed/catalog/olive-shell.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r8);

  if (r8.resultUrl) {
    const r9 = await runTryon({
      name: '男宽厚体型·连环叠穿亚麻短裤',
      personImageUrl: r8.resultUrl,
      garmentImageUrl: '/seed/catalog/linen-shorts.jpg',
      garmentCategory: 'bottom',
      garmentPhotoType: 'flat-lay',
    });
    log(r9);
  }

  // Group 6: Athletic male -> Denim Jacket + Sand Chinos
  const r10 = await runTryon({
    name: '男较宽体型·穿复古牛仔夹克',
    personImageUrl: '/seed/models/male-athletic.jpg',
    garmentImageUrl: '/seed/catalog/denim-jacket.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'flat-lay',
  });
  log(r10);

  // Group 7: Slim female dual-color 486816 comparison (09 Black vs 38 Brown) + AI Dual Critic
  const r11 = await runTryon({
    name: '女纤细体型·同款双色A(486816-09黑)',
    personImageUrl: '/seed/models/female-slim.jpg',
    garmentImageUrl: '/seed/assistant/486816-09.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'auto',
  });
  log(r11);

  const r12 = await runTryon({
    name: '女纤细体型·同款双色B(486816-38深棕)',
    personImageUrl: '/seed/models/female-slim.jpg',
    garmentImageUrl: '/seed/assistant/486816-38.jpg',
    garmentCategory: 'top',
    garmentPhotoType: 'auto',
  });
  log(r12);

  let dualCritic = null;
  if (r11.resultUrl && r12.resultUrl) {
    const cRes = await fetch(BASE + '/api/tryon-critic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personSummary: '女 · 纤细体型',
        scene: '见客户',
        items: [
          { id: 'A', label: '09 黑色', garmentName: '优衣库 486816 黑色', category: 'top', resultImageUrl: r11.resultUrl },
          { id: 'B', label: '38 深棕色', garmentName: '优衣库 486816 深棕色', category: 'top', resultImageUrl: r12.resultUrl },
        ],
      }),
    });
    dualCritic = await cRes.json();
    console.log('DUAL_CRITIC:', JSON.stringify({ mode: dualCritic.mode, winner: dualCritic.winnerLabel, verdict: dualCritic.verdict, scores: dualCritic.scores }));
  }

  const succeeded = records.filter((r) => r.status === 'succeeded');
  const avgSec = succeeded.length
    ? (succeeded.reduce((s, r) => s + (r.elapsedMs || 0), 0) / succeeded.length / 1000).toFixed(2)
    : '0';

  const summary = {
    ranAt: new Date().toISOString(),
    total: records.length,
    succeeded: succeeded.length,
    successRate: `${((succeeded.length / records.length) * 100).toFixed(1)}%`,
    avgSeconds: Number(avgSec),
    records,
    dualCritic,
  };
  await writeFile(path.join(OUT_DIR, 'results.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`\nDONE: ${succeeded.length}/${records.length} succeeded, avg ${avgSec}s -> ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
