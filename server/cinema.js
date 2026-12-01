import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { ROOT } from './env.js';

const worker = path.join(ROOT, 'scripts', 'cinema', 'render.py');
const outputDir = path.join(ROOT, 'data', 'cinema', 'renders');
const shots = ['full', 'portrait', 'back'];
const lighting = ['studio', 'daylight'];
const filenamePattern = /^[a-f0-9]{24}$/;
const jobs = new Map();
const queue = [];
let active = false;

function assetConfig() {
  const blender = process.env.CINEMA_BLENDER_PATH;
  const manifest = path.resolve(ROOT, process.env.CINEMA_ACTOR_MANIFEST || 'data/cinema/actor.json');
  if (!blender) return null;
  try {
    const binary = path.resolve(ROOT, blender);
    if (!fs.statSync(binary).isFile()) return null;
    const raw = fs.readFileSync(manifest, 'utf8').replace(/^\uFEFF/, '');
    const actor = JSON.parse(raw);
    const source = path.resolve(path.dirname(manifest), actor.source);
    const sourceInfo = fs.statSync(source);
    if (!sourceInfo.isFile()) return null;
    const hash = createHash('sha256').update(raw).update(fs.readFileSync(worker));
    const dependencies = new Set([source]);
    for (const material of Object.values(actor.materials || {})) {
      for (const filename of Object.values(material)) {
        if (typeof filename === 'string') dependencies.add(path.resolve(path.dirname(manifest), filename));
      }
    }
    for (const file of dependencies) {
      const stat = fs.statSync(file);
      hash.update([stat.size, stat.mtimeMs].join('|'));
    }
    return { actor, binary, manifest, version: hash.digest('hex') };
  } catch {
    return null;
  }
}

export function localCinemaRequest(req) {
  const address = req.socket.remoteAddress;
  return address === '::1' || address?.startsWith('127.') || address?.startsWith('::ffff:127.');
}

export function cinemaProfile() {
  const setup = assetConfig();
  if (!setup) return { configured: false };
  const { name, credit, sourceUrl, earringAnchors } = setup.actor;
  return {
    configured: true, actor: name || '真人扫描', credit: credit || '',
    sourceUrl: /^https:\/\//.test(sourceUrl) ? sourceUrl : '',
    earringAvailable: Array.isArray(earringAnchors) && earringAnchors.length > 0,
  };
}

function cameraKey(version, shot, light, earring) {
  return createHash('sha256').update([version, shot, light, earring].join('|')).digest('hex').slice(0, 24);
}

function resultPath(id) {
  return path.join(outputDir, id + '.png');
}

function renderResult(id) {
  if (!filenamePattern.test(id) || !fs.existsSync(resultPath(id))) return null;
  try {
    const report = JSON.parse(fs.readFileSync(path.join(outputDir, id + '.json'), 'utf8'));
    return {
      id, status: 'succeeded', url: '/api/cinema/image/' + id,
      engine: report.engine, backend: report.backend, width: report.width, height: report.height,
    };
  } catch {
    return null;
  }
}

function publicJob(job) {
  if (!job) return null;
  return { id: job.id, status: job.status, error: job.error || null };
}

export function cinemaJob(id) {
  return renderResult(id) || publicJob(jobs.get(id));
}

export function cinemaImage(id) {
  return renderResult(id) ? resultPath(id) : null;
}

export function selectCinemaRender(shot, light, earring = 'none') {
  if (!shots.includes(shot) || !lighting.includes(light) || !['none', 'pearl'].includes(earring)) {
    return { error: '请选择有效的机位、灯光和耳饰', code: 400 };
  }
  const setup = assetConfig();
  if (!setup) return { error: '本地 GPU 渲染器或扫描资产尚未配置', code: 503 };
  if (earring === 'pearl' && !setup.actor.earringAnchors?.length) return { error: '此扫描场景尚无耳饰定位', code: 400 };
  const id = cameraKey(setup.version, shot, light, earring);
  const rendered = renderResult(id);
  if (rendered) return { render: rendered };
  const waiting = jobs.get(id);
  if (waiting && waiting.status !== 'failed') return { render: publicJob(waiting) };
  if (queue.length >= 6) return { error: '本地渲染队列已满，稍后再试', code: 503 };
  if (jobs.size >= 18) {
    const failed = [...jobs.values()].find((job) => job.status === 'failed');
    if (failed) jobs.delete(failed.id);
  }
  const job = { id, shot, light, earring, setup, status: 'queued' };
  jobs.set(id, job);
  queue.push(job);
  void drain();
  return { render: publicJob(job) };
}

async function runCycles(job) {
  await fs.promises.mkdir(outputDir, { recursive: true });
  const tempStem = path.join(outputDir, '.' + job.id + '-' + randomUUID());
  const png = tempStem + '.png';
  const json = tempStem + '.json';
  let output = '';
  let timer;
  let timedOut = false;
  try {
    const render = spawn(job.setup.binary, [
      '--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1', '--python', worker,
      '--', '--manifest', job.setup.manifest, '--output', png, '--shot', job.shot, '--lighting', job.light, '--earring', job.earring,
    ], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const append = (data) => { output = (output + data).slice(-16000); };
    render.stdout.on('data', append);
    render.stderr.on('data', append);
    const result = await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        render.kill();
      }, 300_000);
      render.once('error', reject);
      render.once('close', resolve);
    });
    if (timedOut || result !== 0) {
      console.error('[cinema] Cycles job failed:', output);
      throw new Error(timedOut ? '本次路径追踪超时，可以重试' : '本机 Cycles 渲染失败，请检查 GPU 和扫描素材后重试');
    }
    const image = await fs.promises.readFile(png);
    const report = JSON.parse(await fs.promises.readFile(json, 'utf8'));
    if (image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || report.engine !== 'Cycles') {
      throw new Error('渲染器没有生成可用画面');
    }
    await fs.promises.rename(json, path.join(outputDir, job.id + '.json'));
    await fs.promises.rename(png, resultPath(job.id));
  } finally {
    clearTimeout(timer);
    await Promise.allSettled([fs.promises.unlink(png), fs.promises.unlink(json)]);
  }
}

async function drain() {
  if (active) return;
  active = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      job.status = 'running';
      try {
        await runCycles(job);
        jobs.delete(job.id);
      } catch (error) {
        job.status = 'failed';
        job.error = error.code ? '本机渲染器无法访问输出，请检查服务日志后重试' : error.message;
      }
    }
  } finally {
    active = false;
  }
}
