import { readFileSync } from 'node:fs';

const knowledge = JSON.parse(readFileSync(new URL('./knowledge.json', import.meta.url), 'utf8'));
const details = JSON.parse(readFileSync(new URL('./knowledge-details.json', import.meta.url), 'utf8'));
export const availableScenes = JSON.parse(readFileSync(new URL('./scenes.json', import.meta.url), 'utf8'));
export const knowledgeVersion = knowledge.version;
export const knowledgeEntries = [...knowledge.entries, ...details];
const entriesById = new Map(knowledgeEntries.map(entry => [entry.id, entry]));
const primarySceneIds = new Set(availableScenes.map(({ knowledgeIds }) => knowledgeIds[0]));

const normalizeScene = label => label.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const sceneNames = new Map(availableScenes.flatMap(profile =>
  [profile.id, profile.label, ...profile.aliases].map(label => [normalizeScene(label), profile])
));

export function resolveScenes(scenes = ['work', 'date']) {
  if (!Array.isArray(scenes) || !scenes.length ||
      scenes.some(scene => typeof scene !== 'string' || !scene.trim())) {
    throw new Error('请提供至少一个有效的场景名称');
  }
  const seen = new Set();
  let customCount = 0;
  return scenes.map(scene => {
    const label = scene.replace(/\s+/g, ' ').trim();
    const query = normalizeScene(label);
    const known = sceneNames.get(query);
    const key = known?.id ?? query;
    if (seen.has(key)) throw new Error('重复的场景：' + label);
    seen.add(key);
    if (known) {
      const { id, label, focus, knowledgeIds } = known;
      return { id, label, requested: scene.trim(), focus, knowledgeIds };
    }

    // Partially matching a preset supplies references for a multi-step itinerary without renaming it.
    const related = availableScenes.filter(profile => profile.aliases.some(alias => query.includes(normalizeScene(alias))));
    return {
      id: 'custom-' + ++customCount,
      label,
      focus: [...new Set(['关键场地、时间和活动', ...related.flatMap(profile => profile.focus)])],
      knowledgeIds: [...new Set(['scene-context', ...related.flatMap(profile => profile.knowledgeIds)])],
    };
  });
}

export function retrieveKnowledge({ observations, sceneProfiles, weather, note, compare }) {
  const body = normalizeScene([note, ...sceneProfiles.flatMap(({ label, requested }) => [label, requested]),
    ...observations.flatMap(({ visual, colorAssessment }) =>
      Object.values(colorAssessment ? { ...visual, color: colorAssessment.tone } : visual))].filter(Boolean).join(' '));
  const required = new Set(['image-evidence', 'material-details', 'size-and-fit',
    ...sceneProfiles.flatMap(({ knowledgeIds }) => knowledgeIds)]);
  if (compare) {
    required.add('paired-colors');
    required.add('tone-and-color');
    required.add('hard-constraints');
  }
  if (weather) {
    const { min, max, apparent, wind, code, precipitation } = weather;
    if (min <= 13 || apparent <= 13 || wind >= 28) required.add('layering');
    if (wind >= 28) required.add('wind-exposure');
    if (max >= 27) required.add('heat-exposure');
    if (max - min >= 8) required.add('temperature-swing');
    if (precipitation >= 50 || code >= 51) {
      required.add('rain');
      required.add('precipitation-data');
    }
  }

  const relevant = knowledgeEntries
    .filter(entry => !required.has(entry.id) && !primarySceneIds.has(entry.id))
    .map(entry => ({ entry, score: entry.tags.reduce((total, tag) =>
      total + (body.includes(normalizeScene(tag)) ? Math.floor(tag.length / 2) + 1 : 0), 0) }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return Array.from(required, id => entriesById.get(id)).concat(relevant.map(match => match.entry));
}

export function knowledgeMarkdown() {
  const sceneIndex = [
    '## 场景索引',
    '',
    '| 场景 | ID | 先判断什么 |',
    '| --- | --- | --- |',
    ...availableScenes.map(({ id, label, focus }) => '| ' + label + ' | `' + id + '` | ' + focus.join('、') + ' |'),
  ].join('\n');
  const chapters = knowledgeEntries.map(entry => [
    '## ' + entry.title,
    '',
    '编号 ' + entry.id,
    '',
    '关键词 ' + entry.tags.join('、'),
    '',
    entry.text,
    '',
    '来源 ' + (entry.url ? '[' + entry.source + '](' + entry.url + ')' : entry.source),
  ].join('\n'));
  return ['# 搭了么服装知识库', '', '版本 ' + knowledgeVersion, '', sceneIndex, '', chapters.join('\n\n')].join('\n');
}
