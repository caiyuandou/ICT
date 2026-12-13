import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const archive = fileURLToPath(new URL('../docs/competition/evidence/', import.meta.url));

function load(dir, name, key, valid, snapshots) {
  try {
    const folders = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const latest = folders.filter(f => f.startsWith(name + '-') &&
      /^\d{4}-\d{2}-\d{2}$/.test(f.slice(name.length + 1))).sort().at(-1);
    const file = latest ? path.join(dir, latest, 'results.json') : path.join(snapshots, name + '.json');
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rows = report[key];
    if (!Array.isArray(rows) || !rows.length || !rows.every(valid) || !Number.isFinite(Date.parse(report.ranAt))) return null;
    return { source: latest ? '本机记录' : '随项目发布的脱敏快照', date: report.ranAt.slice(0, 10), rows };
  } catch {
    return null;
  }
}

export function readEvidence(dataDir, snapshots = archive) {
  const dir = path.join(dataDir, 'outfit-assistant');
  const review = load(dir, 'benchmark-v6', 'rows', r => typeof r.passed === 'boolean' &&
    typeof r.matchesHardConstraint === 'boolean' && Number.isInteger(r.repairAttempts) && r.repairAttempts >= 0, snapshots);
  const stress = load(dir, 'tryon-stress', 'records', r => typeof r.status === 'string' && !!r.status, snapshots);
  const successes = stress?.rows.filter(r => r.status === 'succeeded') ?? [];
  const times = successes.map(r => r.elapsedMs).filter(t => Number.isFinite(t) && t > 0);
  return {
    antiHallucination: review && {
      date: review.date, source: review.source, total: review.rows.length,
      firstPass: review.rows.filter(r => r.passed && r.repairAttempts === 0).length,
      matched: review.rows.filter(r => r.passed && r.matchesHardConstraint).length,
      repairs: review.rows.filter(r => r.repairAttempts > 0).length,
    },
    tryonStress: stress && {
      date: stress.date, source: stress.source, totalCases: stress.rows.length,
      succeededCases: successes.length, timed: times.length,
      avgSeconds: times.length ? Number((times.reduce((a,b) => a+b,0) / times.length / 1000).toFixed(2)) : null,
      cases: stress.rows.map((r,i) => ({ name: String(r.name || '任务 ' + (i+1)), status: r.status,
        seconds: Number.isFinite(r.elapsedMs) && r.elapsedMs > 0 ? r.elapsedMs / 1000 : null })),
    },
  };
}
