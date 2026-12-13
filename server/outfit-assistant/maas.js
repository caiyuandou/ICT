const host = 'https://api.modelarts-maas.com';

export function maasSettings(env = process.env) {
  const apiVersion = env.MAAS_API_VERSION?.trim() || 'v2';
  if (!['v1', 'v2'].includes(apiVersion)) throw new Error('MAAS_API_VERSION 必须为 v1 或 v2');
  const apiKey = env.MAAS_API_KEY?.trim();
  if (!apiKey) throw new Error('本机尚未配置 MAAS_API_KEY。请在项目 .env 或环境变量中配置贵阳一 MaaS API Key。');
  const visionModel = env.MAAS_VISION_MODEL?.trim() || (apiVersion === 'v2' ? 'deepseek-v4.1-flash-1017' : '');
  if (!visionModel) throw new Error('请填写与 MaaS API 版本对应的 MAAS_VISION_MODEL');
  return {
    apiKey,
    endpoint: host + '/' + apiVersion + '/chat/completions',
    apiVersion,
    visionModel,
    textModel: env.MAAS_TEXT_MODEL?.trim() || '',
  };
}

export async function requestMaas(settings, { model, messages, maxTokens = 1400 }) {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const parameters = {
    temperature: 0.1,
    stream: false,
    [settings.apiVersion === 'v2' ? 'max_completion_tokens' : 'max_tokens']: maxTokens,
    ...(settings.apiVersion === 'v2' && model === 'deepseek-v4.1-flash-1017' ? { reasoning_effort: 'none' } : {}),
  };
  const response = await fetch(settings.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
    headers: { Authorization: 'Bearer ' + settings.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, ...parameters }),
  });
  const responseText = (await response.text()).replaceAll(settings.apiKey, '<redacted>')
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, '<image body omitted>');
  const record = {
    provider: 'Huawei Cloud MaaS',
    region: 'cn-southwest-2',
    endpoint: settings.endpoint,
    requestedModel: model,
    parameters,
    startedAt,
    elapsedMs: Math.round(performance.now() - started),
    requestId: response.headers.get('x-request-id') || response.headers.get('x-apig-request-id'),
    httpStatus: response.status,
    responseText,
  };
  let body;
  try { body = JSON.parse(responseText); } catch { /* 保存原始正文后再处理协议错误。 */ }
  const content = body?.choices?.[0]?.message?.content;
  const errorCode = body?.error?.code;
  const failure = !response.ok
    ? 'MaaS HTTP ' + response.status + (errorCode ? ' (' + errorCode + ')' : '')
    : typeof content !== 'string' || !content.trim() ? 'MaaS 没有返回可读的模型答案' : null;
  return {
    record: { ...record, responseId: body?.id || null, actualModel: body?.model || null, usage: body?.usage || null },
    content,
    failure,
    errorCode,
  };
}

function findFirstJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export function extractModelJson(content) {
  if (typeof content !== 'string') throw new Error('模型回复不是文本');
  const trimmed = content.trim();
  const fenced = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(trimmed);
  const candidate = fenced ? fenced[1] : trimmed;
  let structured;
  try {
    structured = JSON.parse(candidate);
  } catch (error) {
    const extracted = findFirstJsonObject(candidate);
    if (!extracted) throw error;
    structured = JSON.parse(extracted);
  }
  if (!structured || typeof structured !== 'object' || Array.isArray(structured)) {
    throw new Error('模型回复需要是一个 JSON 对象');
  }
  return structured;
}
