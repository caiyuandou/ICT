import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';

export const SEED_ITEMS = [
  {
    id: 'W-7H2K9A',
    name: '白色衬衫',
    category: 'top',
    colors: ['白色'],
    file: 'white-shirt.svg',
    label: '白色衬衫示例图',
  },
  {
    id: 'W-4M8Q1C',
    name: '灰色针织衫',
    category: 'top',
    colors: ['灰色'],
    file: 'gray-knit.svg',
    label: '灰色针织衫示例图',
  },
  {
    id: 'W-9B3N6E',
    name: '黑色长裤',
    category: 'bottom',
    colors: ['黑色'],
    file: 'black-trousers.svg',
    label: '黑色长裤示例图',
  },
  {
    id: 'W-1F5T7J',
    name: '蓝色牛仔裤',
    category: 'bottom',
    colors: ['蓝色'],
    file: 'blue-jeans.svg',
    label: '蓝色牛仔裤示例图',
  },
  {
    id: 'W-6P2R8L',
    name: '白色板鞋',
    category: 'shoes',
    colors: ['白色'],
    file: 'white-sneakers.svg',
    label: '白色板鞋示例图',
  },
];

const FONT = 'PingFang SC, Microsoft YaHei, Noto Sans SC, sans-serif';

function frame(bg1, bg2, label, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 640" role="img" aria-label="${label}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="${bg1}"/>
      <stop offset="1" stop-color="${bg2}"/>
    </linearGradient>
    <linearGradient id="cloth" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.32"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="9"/>
    </filter>
  </defs>
  <rect width="480" height="640" fill="url(#bg)"/>
  <circle cx="392" cy="86" r="118" fill="#ffffff" opacity="0.22"/>
  <circle cx="70" cy="576" r="132" fill="#ffffff" opacity="0.14"/>
  <ellipse cx="240" cy="566" rx="148" ry="24" fill="#2b261c" opacity="0.09" filter="url(#soft)"/>
${body}
  <text x="240" y="612" text-anchor="middle" font-family="${FONT}" font-size="17" letter-spacing="3" fill="#6b655a" opacity="0.62">搭了么 · 示例衣物</text>
</svg>
`;
}

const whiteShirt = frame(
  '#f4f1e9',
  '#e4dfd3',
  '白色衬衫示例图',
  `  <path d="M176 168 L240 140 L304 168 L352 232 L334 470 Q240 502 146 470 L128 232 Z" fill="#fbfaf6" stroke="#d7d2c5" stroke-width="3"/>
  <path d="M176 168 L128 232 L100 404 L156 424 L176 300 Z" fill="#f6f4ee" stroke="#d7d2c5" stroke-width="3"/>
  <path d="M304 168 L352 232 L380 404 L324 424 L304 300 Z" fill="#f6f4ee" stroke="#d7d2c5" stroke-width="3"/>
  <path d="M176 168 L240 140 L304 168 L334 190 L240 214 L146 190 Z" fill="#ffffff" opacity="0.75"/>
  <path d="M214 156 L240 200 L266 156 L240 170 Z" fill="#ffffff" stroke="#d7d2c5" stroke-width="2.5"/>
  <path d="M240 200 L240 470" stroke="#dcd7cb" stroke-width="2.5"/>
  <circle cx="240" cy="238" r="4.4" fill="#e3ded2"/>
  <circle cx="240" cy="292" r="4.4" fill="#e3ded2"/>
  <circle cx="240" cy="346" r="4.4" fill="#e3ded2"/>
  <circle cx="240" cy="400" r="4.4" fill="#e3ded2"/>
  <path d="M146 190 L146 430" stroke="#e1dcd0" stroke-width="2" stroke-dasharray="6 8"/>
  <path d="M334 190 L334 430" stroke="#e1dcd0" stroke-width="2" stroke-dasharray="6 8"/>
  <path d="M176 168 L240 140 L304 168" fill="none" stroke="#cfc9bb" stroke-width="3"/>`
);

const grayKnit = frame(
  '#eeebe4',
  '#dcd7cc',
  '灰色针织衫示例图',
  `  <path d="M180 162 L240 138 L300 162 L348 228 L328 466 Q240 498 152 466 L132 228 Z" fill="#918e87" stroke="#76736c" stroke-width="3"/>
  <path d="M180 162 L132 228 L104 396 L160 418 L180 300 Z" fill="#8b8881" stroke="#76736c" stroke-width="3"/>
  <path d="M300 162 L348 228 L376 396 L320 418 L300 300 Z" fill="#8b8881" stroke="#76736c" stroke-width="3"/>
  <path d="M206 156 Q240 196 274 156" fill="none" stroke="#6f6c65" stroke-width="9" stroke-linecap="round"/>
  <path d="M152 446 Q240 476 328 446" fill="none" stroke="#77746d" stroke-width="7"/>
  <g stroke="#9d9a93" stroke-width="2.4" opacity="0.75">
    <path d="M196 232 L188 420"/><path d="M222 246 L218 444"/><path d="M248 246 L248 452"/>
    <path d="M274 246 L278 444"/><path d="M298 232 L304 420"/>
    <path d="M160 250 L132 380"/><path d="M320 250 L348 380"/>
  </g>
  <path d="M180 162 L240 138 L300 162 L316 176 L240 198 L164 176 Z" fill="url(#cloth)"/>`
);

const blackTrousers = frame(
  '#efece4',
  '#ddd8cc',
  '黑色长裤示例图',
  `  <path d="M154 182 L326 182 L342 238 L318 520 L258 520 L244 336 L236 336 L222 520 L162 520 L138 238 Z" fill="#242220" stroke="#14120f" stroke-width="3"/>
  <path d="M154 182 L326 182 L330 214 L150 214 Z" fill="#171512"/>
  <path d="M154 200 L326 200" stroke="#4a4640" stroke-width="2" stroke-dasharray="7 6"/>
  <path d="M240 214 L242 330" stroke="#413d37" stroke-width="2" stroke-dasharray="6 7"/>
  <path d="M182 236 L190 500" stroke="#3b3833" stroke-width="2" opacity="0.8"/>
  <path d="M298 236 L290 500" stroke="#3b3833" stroke-width="2" opacity="0.8"/>
  <path d="M196 176 L196 210 M284 176 L284 210" stroke="#5e5a53" stroke-width="2"/>
  <path d="M154 182 L326 182 L342 238" fill="none" stroke="#554f47" stroke-width="2"/>
  <circle cx="240" cy="196" r="4" fill="#6f6a61"/>`
);

const blueJeans = frame(
  '#e9edf1',
  '#d4dbe4',
  '蓝色牛仔裤示例图',
  `  <path d="M154 182 L326 182 L342 238 L318 522 L258 522 L244 336 L236 336 L222 522 L162 522 L138 238 Z" fill="#5d7ba1" stroke="#3f5c80" stroke-width="3"/>
  <path d="M154 182 L326 182 L331 216 L149 216 Z" fill="#4c6a90"/>
  <path d="M154 200 L326 200" stroke="#cfdcec" stroke-width="2" stroke-dasharray="7 6" opacity="0.9"/>
  <path d="M240 216 L242 332" stroke="#dbe6f2" stroke-width="2" stroke-dasharray="6 7" opacity="0.8"/>
  <path d="M182 246 Q206 250 214 282 M298 246 Q274 250 266 282" fill="none" stroke="#cfdcec" stroke-width="2.4" opacity="0.9"/>
  <path d="M166 236 L190 500 M314 236 L290 500" stroke="#cfdcec" stroke-width="2" stroke-dasharray="6 7" opacity="0.75"/>
  <path d="M154 182 L326 182 L342 238" fill="none" stroke="#344f70" stroke-width="2.4"/>
  <circle cx="240" cy="196" r="4.4" fill="#d7e2ef"/>
  <path d="M240 470 L240 500" stroke="#e2ebf5" stroke-width="2" opacity="0.8"/>`
);

const whiteSneakers = frame(
  '#f2efe7',
  '#dfdacc',
  '白色板鞋示例图',
  `  <path d="M104 406 Q132 350 214 338 L298 336 Q356 340 390 374 L398 418 Q330 442 214 434 L112 430 Z" fill="#fbfaf5" stroke="#d5d0c3" stroke-width="3"/>
  <path d="M104 430 Q330 456 398 424 L396 462 Q330 486 214 478 L110 462 Z" fill="#e9e5db" stroke="#d0cabc" stroke-width="3"/>
  <path d="M112 462 Q214 478 330 486" fill="none" stroke="#bdb6a6" stroke-width="3"/>
  <path d="M150 372 Q212 346 280 346" fill="none" stroke="#e6e1d5" stroke-width="4"/>
  <g stroke="#cfc9bb" stroke-width="4" stroke-linecap="round">
    <path d="M196 350 L232 386"/><path d="M224 344 L258 380"/><path d="M252 342 L284 372"/>
  </g>
  <path d="M270 342 Q330 352 352 386" fill="none" stroke="#ded9cc" stroke-width="3"/>
  <path d="M104 406 Q100 430 112 462" fill="none" stroke="#c9c2b2" stroke-width="3"/>
  <circle cx="188" cy="414" r="3" fill="#b9b2a2"/>
  <circle cx="236" cy="418" r="3" fill="#b9b2a2"/>
  <circle cx="284" cy="420" r="3" fill="#b9b2a2"/>`
);

const ART = {
  'white-shirt.svg': whiteShirt,
  'gray-knit.svg': grayKnit,
  'black-trousers.svg': blackTrousers,
  'blue-jeans.svg': blueJeans,
  'white-sneakers.svg': whiteSneakers,
};

export function ensureSeedImages(publicDir) {
  const dir = path.join(publicDir, 'seed');
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, svg] of Object.entries(ART)) {
    const target = path.join(dir, file);
    if (!fs.existsSync(target)) fs.writeFileSync(target, svg, 'utf8');
  }
}

const SUFFIX = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function sampleId() {
  let out = '';
  for (let i = 0; i < 6; i += 1) out += SUFFIX[randomInt(SUFFIX.length)];
  return `W-${out}`;
}

export function seedWardrobe(db, publicDir) {
  ensureSeedImages(publicDir);
  if (db.data.meta.seededAt || db.data.items.length > 0) return;
  const now = new Date().toISOString();
  const items = SEED_ITEMS.map((seed, index) => ({
    id: seed.id || sampleId(),
    name: seed.name,
    category: seed.category,
    colors: seed.colors,
    imageUrl: `/seed/${seed.file}`,
    source: 'seed',
    createdAt: new Date(Date.now() - (SEED_ITEMS.length - index) * 60000).toISOString(),
  }));
  db.data.items = items;
  db.data.meta.seededAt = now;
  db.saveNow();
}