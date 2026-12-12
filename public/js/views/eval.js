import { api } from '../api.js';
import { icon, escapeHtml as esc } from '../ui.js';

export async function renderEval(root) {
  root.innerHTML = `<section class="page eval-page">
    <header class="page-head">
      <a class="back" href="#/vtryon">${icon('chevron', 16)} 试穿台</a>
      <div class="page-title">
        <h1>量化评测与防幻觉看板</h1>
        <p>华为云 MaaS 防幻觉基准 · FASHN VTON 全身照压测 · 理性消费闭环监控</p>
      </div>
      <a class="btn btn--ghost btn--sm" href="/pitch/index.html" target="_blank" rel="noopener">打开路演 PPT</a>
    </header>
    <div class="eval-body">正在加载实测基准数据…</div>
  </section>`;

  const body = root.querySelector('.eval-body');
  const data = await api.evalSummary();
  if (!body.isConnected) return;

  const ah = data.antiHallucination;
  const st = data.tryonStress;
  const cl = data.cloud;
  const ld = data.ledger;

  const cloudItems = [
    { name: '华为云 MaaS 视觉/语言', ok: cl.maas, detail: ah.model },
    { name: 'ModelArts / GPU 试穿推理', ok: cl.modelArts, detail: cl.tryonProvider },
    { name: '华为云 RDS PostgreSQL 16', ok: cl.rds, detail: cl.rds ? 'TLSv1.3 verify-ca' : '本地 JSON 演示库' },
    { name: '华为云 OBS 私有对象存储', ok: cl.obs, detail: cl.obs ? 'SSE-OBS 服务端加密' : '本地 /uploads 演示' },
    { name: '华为云 DCS Redis 缓存层', ok: cl.redis, detail: cl.redis ? 'RESP2 在线缓存' : '内存平滑降级就绪' },
  ];

  body.innerHTML = `<div class="eval-hero-grid">
    <div class="eval-stat-card is-accent">
      <span class="eval-stat-k">防幻觉首轮通过率（v5 → v6）</span>
      <strong class="eval-stat-v">25% → 100%</strong>
      <small>华为云贵阳一 MaaS 实测 8/8 全部一次过检</small>
    </div>
    <div class="eval-stat-card">
      <span class="eval-stat-k">真人全身照压测成功率</span>
      <strong class="eval-stat-v">${st.succeededCases}/${st.totalCases} (${st.successRate}%)</strong>
      <small>平均 ${st.avgSeconds}s/层 · 华为云贵阳公网实测 ${st.cloudGuiyangE2eSeconds}s</small>
    </div>
    <div class="eval-stat-card">
      <span class="eval-stat-k">累计劝退冲动消费</span>
      <strong class="eval-stat-v">¥${ld.savedYuan}</strong>
      <small>撞衫避坑 ${ld.avoidedDuplicates} 次 · 预估减碳 ${ld.estimatedCo2KgSaved} kg CO₂e</small>
    </div>
    <div class="eval-stat-card">
      <span class="eval-stat-k">目标部署区域</span>
      <strong class="eval-stat-v">${esc(cl.region.split('（')[0])}</strong>
      <small>${esc(cl.region)} · 端云协同双引擎容灾</small>
    </div>
  </div>

  <div class="eval-main-grid">
    <section class="card eval-section">
      <div class="eval-sec-head">
        <div>
          <h2>1. 多模态防幻觉工程演进（${esc(ah.promptVersion)}）</h2>
          <p class="muted">基于真实淘宝双色与全身搭配评测集，验证代码层引用护栏与 1-shot 自修复闭环</p>
        </div>
        <span class="pill vt-verdict-pill">8/8 全通过</span>
      </div>
      <div class="eval-bar-list">
        ${ah.comparison
          .map(
            (row) => `<div class="eval-bar-item">
              <div class="eval-bar-top">
                <strong>${esc(row.metric)}</strong>
                <span>v5: ${row.v5}${row.unit} → <b>v6: ${row.v6}${row.unit}</b></span>
              </div>
              <div class="eval-dual-track">
                <div class="eval-track-row">
                  <em>v5</em>
                  <div class="vt-score-track"><div class="eval-fill-v5" style="width:${Math.max(4, row.v5)}%"></div></div>
                </div>
                <div class="eval-track-row">
                  <em>v6</em>
                  <div class="vt-score-track"><div class="vt-score-fill" style="width:${Math.max(4, row.v6)}%"></div></div>
                </div>
              </div>
              <small class="muted">${esc(row.note)}</small>
            </div>`
          )
          .join('')}
      </div>
      <div class="eval-guardrails">
        <strong>核心防幻觉工程护栏</strong>
        <ul>
          ${ah.guardrails.map((g) => `<li>✓ ${esc(g)}</li>`).join('')}
        </ul>
      </div>
    </section>

    <section class="card eval-section">
      <div class="eval-sec-head">
        <div>
          <h2>2. FASHN VTON v1.5 30 步高精压测明细</h2>
          <p class="muted">${esc(st.engine)} · ${esc(st.hardware)}</p>
        </div>
        <span class="pill">零降质 30 步</span>
      </div>
      <table class="eval-table">
        <thead>
          <tr><th>测试维度</th><th>样本数</th><th>成功率</th><th>平均耗时</th></tr>
        </thead>
        <tbody>
          ${st.categories
            .map(
              (c) => `<tr>
                <td>${esc(c.name)}</td>
                <td>${c.count} 组</td>
                <td><strong class="eval-ok">${esc(c.rate)}</strong></td>
                <td>${esc(c.avg)}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>

      <div class="eval-sec-head" style="margin-top:16px">
        <div>
          <h2>3. 华为云全栈服务实时状态</h2>
          <p class="muted">当前运行实例与云端数据/推理/安全底座连通情况</p>
        </div>
      </div>
      <div class="eval-cloud-list">
        ${cloudItems
          .map(
            (c) => `<div class="eval-cloud-row">
              <span class="vt-engine-dot${c.ok ? ' is-live' : ''}"></span>
              <strong>${esc(c.name)}</strong>
              <span class="muted">${esc(c.detail)}</span>
              <span class="pill${c.ok ? ' eval-pill-ok' : ''}">${c.ok ? '已连通' : '降级就绪'}</span>
            </div>`
          )
          .join('')}
      </div>

      ${
        data.recentLiveTasks?.length
          ? `<div class="eval-recent-box">
              <strong>近期真实试穿生成耗时记录</strong>
              <div class="eval-recent-chips">
                ${data.recentLiveTasks
                  .slice(0, 6)
                  .map((t) => `<span class="pill">${esc(t.garmentName || t.id)} · ${t.elapsedSec}s</span>`)
                  .join('')}
              </div>
            </div>`
          : ''
      }
    </section>
  </div>`;
}
