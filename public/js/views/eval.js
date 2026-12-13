import { api } from '../api.js';
import { icon, escapeHtml as esc } from '../ui.js';

export async function renderEval(root) {
  root.innerHTML = `<section class="page eval-page">
    <header class="page-head page-head--bar">
      <div class="page-title">
        <a class="back" href="#/vtryon">${icon('chevron', 16)} 返回试穿台</a>
        <h1>试穿与购前点评评测</h1>
        <p>历史实验按逐条明细重算，环境配置实时探测自当前运行实例</p>
      </div>
      <a class="btn btn--ghost btn--sm" href="/pitch/index.html" target="_blank" rel="noopener">打开路演 PPT ↗</a>
    </header>
    <div class="eval-body"><div class="studio-loader">正在加载实测基准数据…</div></div>
  </section>`;

  const body = root.querySelector('.eval-body');
  let data;
  try { data = await api.evalSummary(); }
  catch { body.textContent = '评测读取失败，请稍后重试。'; return; }
  if (!body.isConnected) return;
  const { antiHallucination: a, tryonStress: t, cloud } = data;
  const services = [
    ['maas', '华为云 MaaS'], ['modelArts', 'ModelArts 兼容推理地址'],
    ['rds', 'PostgreSQL 地址'], ['obs', 'OBS 存储桶'], ['redis', 'Redis 地址'],
  ];
  const source = r => r ? esc(r.date + ' · ' + r.source) : '未找到有效记录';
  const card = (label, value, note, idx) => `<div class="eval-stat-card" style="--i:${idx}">
    <span class="eval-stat-k">${label}</span><strong class="eval-stat-v" data-count-target="${esc(value)}">${value}</strong><small>${note}</small></div>`;
  body.innerHTML = `<div class="eval-hero-grid">
    ${card('点评首次通过结构校验', a ? a.firstPass + '/' + a.total : '—', source(a), 0)}
    ${card('符合预设场合判断', a ? a.matched + '/' + a.total : '—', '只统计本批题目的预期选项', 1)}
    ${card('试穿任务生成图片', t ? t.succeededCases + '/' + t.totalCases : '—', source(t), 2)}
    ${card('已计时成功任务均值', t?.timed ? t.avgSeconds + ' 秒' : '—', '有效计时 ' + (t?.timed ?? 0) + ' 次', 3)}
  </div>
  <div class="eval-main-grid">
    <section class="card eval-section">
      <div class="eval-block">
        <h2>这些指标能说明什么？</h2>
        <p>结构校验检查商品图、知识引用和款色编号。首次通过只计无需修复的答复。</p>
        <p>${a ? '本批有 ' + a.repairs + ' 条触发修复。' : '暂无有效点评记录。'}同一商品可对应多个条件，题数与商品数不同。</p>
        <p>生成成功只表示任务返回图片。颜色、细节保留和实际合身程度需要另行评估。</p>
      </div>
      <div class="eval-block">
        <h2>当前服务配置</h2>
        <p class="muted">仅检查配置项是否存在。服务连通性与 GPU 所在位置需单独验证。</p>
        <div class="eval-cloud-list">${services.map(([key, title]) => `
          <div class="eval-cloud-row${cloud[key] ? ' is-configured' : ''}">
            <span class="vt-engine-dot${cloud[key] ? ' is-live' : ' is-idle'}"></span>
            <strong>${title}</strong>
            <span></span>
            <span class="pill${cloud[key] ? ' is-ok' : ''}">${cloud[key] ? '已配置' : '未配置'}</span>
          </div>`).join('')}</div>
      </div>
      <div class="eval-block">
        <h2>本实例近期成功任务</h2>
        <div class="eval-recent-chips">${data.recentLiveTasks.slice(0,6).map(r =>
          `<span class="pill">${esc(r.garmentName || r.id)} · ${r.elapsedSec} 秒</span>`).join('') || '<span class="muted">暂无计时记录</span>'}</div>
      </div>
    </section>
    <section class="card eval-section">
      <div class="eval-sec-head">
        <div>
          <h2>试穿任务明细</h2>
          <p class="muted">${source(t)}</p>
        </div>
        ${t ? `<span class="pill is-ok">${t.succeededCases}/${t.totalCases} 已出图</span>` : ''}
      </div>
      <table class="eval-table"><thead><tr><th>任务</th><th>状态</th><th>耗时（秒）</th></tr></thead>
      <tbody>${t?.cases.map(c => `<tr><td>${esc(c.name)}</td><td><span class="eval-status-tag${c.status === 'succeeded' ? ' is-ok' : ''}">${c.status === 'succeeded' ? '已出图' : esc(c.status)}</span></td>
      <td class="mono">${c.seconds?.toFixed(2) ?? '—'}</td></tr>`).join('') ?? ''}</tbody></table>
    </section>
  </div>`;
  window.__dalemeMotion?.observeRoute(root);
}
