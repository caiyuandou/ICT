import { loadEnv } from '../server/env.js';
import { createOutfitReviewServer } from '../server/outfit-assistant/http.js';
import { maasSettings } from '../server/outfit-assistant/maas.js';
import { taobaoSearch } from '../server/outfit-assistant/shopping.js';
import { maasAdapters } from '../server/outfit-assistant/workflow.js';

loadEnv();
const port = Number(process.env.OUTFIT_REVIEW_PORT || 4179);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OUTFIT_REVIEW_PORT 无效');
const adapters = process.env.MAAS_API_KEY?.trim() ? maasAdapters(maasSettings()) : {};
const server = createOutfitReviewServer({ ...adapters, searchProducts: taobaoSearch() });
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log('买前点评 http://127.0.0.1:' + port));
