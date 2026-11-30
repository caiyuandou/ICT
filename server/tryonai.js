import { config } from './config.js';

export function isConfigured() {
  return Boolean(
    config.tryonConfigured && config.tryon.apiKey && config.tryon.baseUrl && config.publicBaseUrl
  );
}

export function toPublicUrl(imageUrl) {
  const raw = String(imageUrl || '').trim();
  if (!raw) throw new Error('缺少图片地址');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (!raw.startsWith('/')) throw new Error('图片地址格式不支持');
  if (!config.publicBaseUrl) throw new Error('未配置 PUBLIC_BASE_URL，无法生成公网图片地址');
  return `${config.publicBaseUrl}${raw}`;
}

function taskEndpoint(taskId) {
  let origin;
  try {
    origin = new URL(config.tryon.baseUrl).origin;
  } catch {
    throw new Error('TRYON_BASE_URL 不是合法地址');
  }
  return `${origin}/api/v1/tasks/${encodeURIComponent(taskId)}`;
}

function garmentInput(category, url) {
  if (category === 'bottom') return { bottom_garment_url: url };
  return { top_garment_url: url };
}

export async function submit({ personImageUrl, garmentImageUrl, category }) {
  const personUrl = toPublicUrl(personImageUrl);
  const garmentUrl = toPublicUrl(garmentImageUrl);
  const body = {
    model: config.tryon.model || 'aitryon',
    input: {
      person_image_url: personUrl,
      ...garmentInput(category, garmentUrl),
    },
    parameters: { resolution: -1, restore_face: true },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(config.tryon.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.tryon.apiKey}`,
        'X-DashScope-Async': 'enable',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!res.ok) {
      const detail = payload?.message || payload?.code || text.slice(0, 160);
      throw new Error(`试衣服务返回 ${res.status}${detail ? `：${detail}` : ''}`);
    }
    const taskId = payload?.output?.task_id || payload?.task_id;
    if (!taskId) throw new Error('试衣服务没有返回任务编号');
    return taskId;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('试衣服务响应超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function poll(taskId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(taskEndpoint(taskId), {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.tryon.apiKey}` },
      signal: controller.signal,
    });
    const text = await res.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!res.ok) {
      const detail = payload?.message || payload?.code || text.slice(0, 160);
      throw new Error(`试衣任务查询失败 ${res.status}${detail ? `：${detail}` : ''}`);
    }
    const output = payload?.output || {};
    const status = String(output.task_status || output.status || '').toUpperCase();
    if (status === 'SUCCEEDED' || status === 'SUCCESS') {
      const url =
        output.results?.[0]?.url ||
        output.results?.[0]?.image_url ||
        output.result_url ||
        output.url ||
        null;
      if (!url) return { status: 'failed', error: '试衣完成但没有返回图片' };
      return { status: 'succeeded', resultUrl: url };
    }
    if (status === 'FAILED' || status === 'FAIL') {
      return { status: 'failed', error: output.message || output.error || '试衣生成失败' };
    }
    return { status: 'running' };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('试衣任务查询超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}