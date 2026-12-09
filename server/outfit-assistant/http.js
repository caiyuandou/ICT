import { createServer } from 'node:http';
import { weatherCities } from '../weather.js';
import { ChatInputError, outfitChat, readChatInput } from './chat.js';
import { dayScenes, planOutfitDay, readDayPlanInput } from './day-plan.js';
import { availableScenes } from './knowledge.js';
import { reviewPhoto } from './images.js';
import { readShoppingInput, shoppingInsights } from './shopping.js';
import { merchantDetails, reviewGarments, reviewSingleGarment } from './workflow.js';

const route = '/api/outfit-reviews';
const chatRoute = '/api/outfit-chat';
const dayRoute = chatRoute + '/day-plan';
const shoppingRoute = '/api/shopping-insights';
const requestLimit = 17 * 1024 * 1024;
const clean = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

async function readRequest(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > requestLimit) {
      request.resume();
      throw new Error('商品图片总大小超出限制。');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function mobileInput(body) {
  const product = clean(body?.product);
  if (!product || product.length > 120) throw new Error('请填写商品名称。');
  const images = body?.photos;
  if (!Array.isArray(images) || images.length < 1 || images.length > 2) throw new Error('请选择一张或两张商品图。');
  const labels = images.map(image => clean(image?.merchantColor));
  if (labels.some(label => !label || label.length > 40) || new Set(labels.map(label => label.toLowerCase())).size !== labels.length) {
    throw new Error('请填写不同的商家款色名称或色号。');
  }
  if (body.confirmed !== true) throw new Error('请核对图片和商家款色，再确认提交。');
  const scene = clean(body.scene);
  if (!scene || scene.length > 120) throw new Error('请选择场景或输入场景说明。');
  let photos;
  try {
    photos = await Promise.all(images.map((image, index) => reviewPhoto(image.dataUrl, 'AB'[index])));
  } catch {
    throw new Error('请使用宽高均为 256–2048 像素、单张不超过 6 MB 的商品图。');
  }
  if (photos.length === 2 && photos[0].evidence.digest === photos[1].evidence.digest) {
    throw new Error('两款色请使用不同的商品图。');
  }
  return { product, photos, scenes: [scene], sameProductConfirmed: true,
    details: { ...merchantDetails(body.details),
      colors: Object.fromEntries(photos.map(({ id }, index) => [id, labels[index]])) } };
}

export function createOutfitReviewServer(adapters) {
  return createServer(async (request, response) => {
    function reply(status, body) {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(body));
    }
    if (request.method === 'GET' && request.url === route + '/scenes') {
      reply(200, { scenes: availableScenes.map(({ id, label }) => ({ id, label })) });
      return;
    }
    if (request.method === 'GET' && request.url === chatRoute + '/weather-cities') {
      reply(200, { cities: weatherCities });
      return;
    }
    if (request.method === 'GET' && request.url === dayRoute + '/scenes') {
      reply(200, { scenes: dayScenes });
      return;
    }
    if (request.method !== 'POST' || ![route, chatRoute, dayRoute, shoppingRoute].includes(request.url)) {
      reply(404, { error: '请使用买前点评服务地址。' });
      return;
    }
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      reply(415, { error: '请求应使用 JSON。' });
      return;
    }
    let input;
    try {
      const body = await readRequest(request);
      if (request.url === shoppingRoute) input = await readShoppingInput(body);
      else if (request.url === chatRoute) input = await readChatInput(body);
      else if (request.url === dayRoute) input = readDayPlanInput(body);
      else input = await mobileInput(body);
    } catch (error) {
      reply(400, { error: error instanceof SyntaxError ? '提交数据无效。' : error.message });
      return;
    }
    try {
      if (request.url === dayRoute) {
        reply(200, planOutfitDay(input));
        return;
      }
      if (request.url === shoppingRoute) {
        reply(200, await shoppingInsights(input, adapters));
        return;
      }
      const single = request.url === route && input.photos.length === 1;
      if (single ? !adapters.reviewSingle : !adapters.observe) {
        reply(503, { error: '请先在本机服务配置 MaaS。' });
        return;
      }
      if (request.url === chatRoute) {
        reply(200, await outfitChat(input, adapters));
        return;
      }
      const review = single ? await reviewSingleGarment(input, adapters) : await reviewGarments(input, adapters);
      const { product, summary, variants, reviews, imageDetails, colorNotices, followUp } = review;
      reply(200, { product, summary, variants, reviews, imageDetails, colorNotices, followUp });
    } catch (error) {
      if (error instanceof ChatInputError) {
        reply(400, { error: error.message });
        return;
      }
      console.error('买前点评失败', error.message);
      if (request.url === route && error.code === 'ModelArts.81006') {
        reply(503, { error: '云端点评服务暂不可用，请在服务恢复后重试。' });
        return;
      }
      reply(502, { error: request.url === chatRoute ? '搭配服务暂时未能完成，请重试这条消息。' : '点评服务暂时未能完成，请用原图重试。' });
    }
  });
}
