# 搭了么服装助手实施手册

安卓和 iOS 的买前点评通过 `POST /api/outfit-reviews` 提交商品图、商家款色和场合。提交一张图时，把这三项以及已有商家资料一次交给华为云 MaaS，默认使用 DeepSeek V4.1 Flash。接口可接收可选的 `details`，如 `sku`、`fabric`、`sizing`、`waterResistance`。展示款色取自已确认的商家款色，图片色调另外展示。提交两张同款图时使用下文的知识库点评流程。

本机 Node.js 工作流使用 v2 知识库，覆盖 60 条服装规则、20 个预设场景和自定义行程。点评按不同条件给出具体选择。v5 使用同色号官方色卡和主图判断色调，按明显程度展示图片观感。486816 的历史结果保留了各轮实际使用的版本。

穿搭聊天里的「安排一天的搭配」可以从当前搭配或一件指定外套开始。它按上午、下午和晚上三个已选场合计算换件，首屏显示实际变化，每段可展开查看六个部位。`GET /api/outfit-chat/day-plan/scenes` 提供场合，`POST /api/outfit-chat/day-plan` 接收 `scenes`、可选 `card` 和可选 `anchor`。没有当前搭配时，填写 `anchor` 指定全天保留的外套即可。这个入口可以在 MaaS 不可用时运行，降雨条件取自行程选择。

## 1. 确认输入和版本

1. 在贵阳一 MaaS 的「模型推理 → 在线推理 → 预置服务」核对 `DeepSeek-V4.1-Flash-1017`。模型参数是 `deepseek-v4.1-flash-1017`，走 MaaS V2。Qwen2.5-VL-72B 已于 2026-11-30 下线。  
   [MaaS 下线公告](https://support.huaweicloud.com/bulletin-maas/bulletin-maas-0002.html) · [V2 图像理解调用示例](https://support.huaweicloud.com/model-call-maas/model-call-011.html)
2. 准备一张商品图，或者同一商品的两张不同款色图。对比时固定 A／B 顺序，记录原图 SHA-256、图片尺寸和用于核对的 SKU。商品详情按真实可得内容提供，缺项就留空。
3. 将区域 API Key 配到仅本机可读的 `.env` 或当前进程环境变量。单图点评使用 `MAAS_VISION_MODEL`，知识库点评的成文步骤可通过 `MAAS_TEXT_MODEL` 单独指定。两条路径均读取 `MAAS_API_KEY` 和 `MAAS_API_VERSION`。
4. 安装仓库依赖并做离线验证。工作流直接调用 MaaS，文件留档落在本机 `data/outfit-assistant`，适合在原试穿服务器关机时运行。

```powershell
npm ci
node --test scripts/test-outfit-assistant.mjs

# 没有在 .env 里配置 Key 时，可在本次 PowerShell 会话里输入
$maasKeyInput = Read-Host '输入贵阳一 MaaS API Key' -AsSecureString
$env:MAAS_API_KEY = ConvertFrom-SecureString $maasKeyInput -AsPlainText
$env:MAAS_API_VERSION = 'v2'
$env:MAAS_VISION_MODEL = 'deepseek-v4.1-flash-1017'
```

## 2. 先做盲测基线

下面用两张已确认的本机商品图演示。其他机器复测时换成同一对图片的本地路径，核对 SHA-256 后再比较结果。

```powershell
$fixture = '.tmp-metahuman/web-android-tryon-20261206/apk-v0.3/build-b019c372f5af431a8115306a33081922/assets'
$sampleA = Join-Path $fixture 'black-item.jpg'
$sampleB = Join-Path $fixture 'brown-item.jpg'
node scripts/maas-garment-baseline.mjs $sampleA $sampleB
```

基线按 A 单图、B 单图、A/B 双图顺序调用。单图请求给相同提示词和不同图片，双图按 A/B 编号传入。三个请求都使用同一个模型，商家色名、知识库和天气留在基线之外。终端打印每次测试的留档目录。

目录包含 `manifest.json`、三个 `raw-*.json`、可解析的 `parsed-*.json` 与完成标记。原始响应同时记录 HTTP 状态、实际模型、请求标识、耗时和 Token。缺少完成标记的目录保留为失败样本。401 或 403 先确认 Key、区域与模型授权；429 时遵照服务限流再重试。每次复测新建目录。

[已完成的 486816 人工复核](./486816-真实基线.md)

## 3. 建立并维护服装知识库

知识库正文见 [服装知识库 v2](./服装知识库-v2.md)。运行时合并 [基础规则](../../server/outfit-assistant/knowledge.json) 和 [详细规则](../../server/outfit-assistant/knowledge-details.json)。[场景表](../../server/outfit-assistant/scenes.json) 维护正式名称、可接受的叫法、优先考虑的条件和场景知识编号。

1. 新条目写明何时适用、怎么选或怎么搭、还需要查哪项资料。例如婚礼分请柬、时间和场地，差旅分久坐、落地见客户和行李复穿。
2. 分开维护商品专属资料和服装通用知识。染色、成分比例等专属信息进入当次请求，记录资料来源。
3. 商品图和知识资料用稳定编号引用。更新规则时增加知识库版本，在旧评测集上回归。
4. 导入 AgentArts 时，使用同一源文件导出的 Markdown。以二级标题分段，保留编号和原出处。

```powershell
node scripts/outfit-assistant.mjs export-knowledge |
  Set-Content -LiteralPath 'docs/outfit-assistant/服装知识库-v2.md' -Encoding utf8
```

## 4. 运行有知识库的点评

```powershell
node scripts/outfit-assistant.mjs list-scenes
node scripts/outfit-assistant.mjs review $sampleA $sampleB --same-product --product '优衣库 486816' --scene '见客户' --scene '拍完毕业照去参加家宴' --city shanghai --note '客户会议要求商务正装。' --details 'docs/outfit-assistant/486816-商品款色.json'
```

`--scene` 可以重复。可用预设 ID、中文别名或一句话描述。预设别名中的细节，如「草坪婚礼」，也会交给点评节点。自定义场景会按描述找相关预设，并保留用户原话。没有近似预设时，按场地、时段、着装要求和活动量给建议。未传场景沿用上班与约会。

| 输入示例 | 优先参考的具体规则 |
| --- | --- |
| 草坪婚礼 | 先查请柬色彩和正式度，再选适合草地的鞋，试走台阶并看裙摆 |
| 落地后直接见客户 | 同时考虑会议着装、久坐裤腰、可替换内搭和出发地／抵达地温差 |
| 演唱会站席 | 先考虑排队与久站的鞋、方便脱下的外层，以及能闭合的小包或口袋 |
| 夜跑 | 检查跑动时的口袋晃动、腰带位移和夜间可见性，按当时风和活动量选层 |
| 拍完毕业照去参加家宴 | 结合学位服露出的领口、合照用色和家宴久坐时的袖口、裤腰要求 |

上海是程序回归的示例城市。真实用户选城市后才调用天气；没选城市或天气接口失败时继续给场合点评，并在输出写明天气状态。单图场景只传 `$sampleA`，单图的款色资料也只提供键 `A`。

| 节点 | 输入和处理 | 输出与验收 |
| --- | --- | --- |
| 输入校验 | 一张图直接点评；两张图要求用户确认同款，拒绝相同图片 | 固定 A／B 和图片来源；失败发生在调用前 |
| 版型识图 | 用视觉模型逐图观察领型、门襟、口袋、相对衣长和轮廓。双款同角度平铺图适合此步骤 | 观察始终绑定商品图编号，保留原图识别结果供复核 |
| 色调识别 | 先看同商家色号的面料色卡。色卡缺失或读不到色调时用同色号官方主图；只有商品图时沿用该图的颜色观察 | 记录用于色调判断的图源、色号和图片指纹 |
| 款色核对 | 读取 `details.colors` 中用户确认的商家款色，将其作为展示名称 | 黑与深灰这类相近色调或模型给出的混合色调只在图片详情说明。明确的棕与绿等跨色系差异单独提示 |
| 天气 | 复用城市天气查询。读取当日温度、体感、风和降水 | `available`、`skipped` 或 `unavailable`；保留城市和日期 |
| 检索 | 加载场景规则，再补充天气和商品特征相关条目 | 如差旅用久坐与复穿条目，湿冷加降水和叠穿 |
| 场合点评 | 模型接收结构化观察、商品详情、场景与参考编号 | 条件足够给一个方案。会因条件而改变推荐时给两到三个方案；当前款色都不适合时给替代衣型 |
| 校验与输出 | 校验方案条件、商品图与引用，将选中款式转换成商家款色名 | 每个场景必须引用对应知识。展示版支持折叠图片详情和独立的跨色系提示 |
| 保存 | 保存各模型步骤的原始响应、结构化结果和展示版 | `review.md` 是可直接阅读的点评，`result.json` 和 `raw-*.json` 供复核 |

`--details` 支持 `sku`、`colors`、`fabric`、`lining`、`weight`、`sizing`、`waterResistance`、`care`。填写成分和尺寸时附上商品详情出处及相应 SKU。运行完可以删除临时环境变量。

已取得官方色卡或官方主图时，用 `--color-images <商品图源清单.json>` 传入。清单按 A/B 绑定到位置参数，`colorCode` 必须与 `details.colors` 中开头的商家色号对应，例如 `09 黑色` 的色号写成 `"09"`。相对图片路径按清单位置解析，`sourceUrl` 是可选的来源留档。

```json
{
  "B": {
    "swatch": { "colorCode": "38", "path": "brown-swatch.jpg" },
    "officialMain": { "colorCode": "38", "path": "brown-main.jpg" }
  }
}
```

商品图由调用方核对 SKU、色号与来源后提供。色卡太小时用最近邻放大，保留原图和实际送图的尺寸与指纹。缺少商家款色时，展示按图序号命名，识图可见色调保留在观察中。

```powershell
Remove-Item Env:MAAS_API_KEY -ErrorAction SilentlyContinue
```

## 5. 迁移到 AgentArts 的节点配置

运行时实现见 [workflow.js](../../server/outfit-assistant/workflow.js)，上述真实调用使用了本地实现。发布为独立 AgentArts 工作流时，按同一输入输出合同连接，先在测试应用独立验收。

1. 在 AgentArts 工作空间的「模型」中新建或选用已授权图像理解模型服务，按控制台选择 MaaS V2，接入 DeepSeek。用一张已获准的商品图验证文本加图片输入。  
   [接入模型服务](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0191.html) · [AgentArts 图像理解工作流案例](https://support.huaweicloud.com/bestpractice-agentarts/agentarts_06_0001.html)
2. 在「托管与运行 → 知识库」创建平台知识库，上传 `服装知识库-v2.md`。用「草坪婚礼 鞋跟」「下飞机直接见客户」「音乐节 泥地」「早晚温差 降水」测试场景知识与天气条目的召回。  
   [知识库使用指南](https://support.huaweicloud.com/helppanel-agentarts/agentarts_20_0011.html)
3. 在「开发中心 → 智能体管理 → 工作流」创建工作流。开始节点收 `product`、`photos`、`sameProductConfirmed`、`scenes`、`note`、`city` 和 `details`。图片输入按图像理解示例配置。
4. 按一图或两图走对应分支。A、B 分别配置图片变量与 [识图提示](../../server/outfit-assistant/prompts.js)。用代码节点复核同款、款色映射和证据编号。
5. 城市有效时调用天气工具，用已授权的天气插件归一化温度、体感、天气码和降水。城市缺失或接口失败时走空天气分支。
6. 先按 [场景表](../../server/outfit-assistant/scenes.json) 匹配场景和固定知识编号，再用「场景＋视觉特征＋天气」检索补充规则。将正文、编号和来源交给点评节点。复合行程保留原话，合并相关场景知识。  
   [在工作流中使用知识库](https://support.huaweicloud.com/highcode-agentarts/agentarts_10_077.html)
7. 点评节点读取观察、商家资料、天气、召回条目、可引用编号。使用 [点评提示](../../server/outfit-assistant/prompts.js) 生成固定 JSON，再按本地 `readReview` 拦截编号错位、缺场景和无效引用。结束节点输出原观察、商家款色、色差提示、各场景结论、依据与待补数据。
8. 在「试运行」验收 A/B、仅 A、缺少 SKU、天气不可用、明确不符合着装要求、复合场景和未设置的场景。提交版本并发布后，在「渠道管理 → 查看 API」取得鉴权信息。在测试环境验证一次 API，再从移动端后端接入。  
   [创建工作流](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0047.html) · [发布并部署工作流](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0053.html)
9. App 以独立「买前点评」场景接入。服务端持有模型和工作流凭据，客户端展示 `reviews[].options[]` 的适用条件、中文推荐、理由与搭配，用 `recommendedIds` 绑定对应商品图。图片详情读取 `imageDetails`，明显跨色系提示读取 `colorNotices`。进入已有 Aidge 试穿由用户单独确认人物底图。

## 6. 扩充评测和专用视觉微调

1. 建立固定评测组，覆盖同款不同色、暗色相似色、正背面、五金遮挡和单品无身高参照。场合样本覆盖相同衣物有不同要求的情况，如日常上班与正式会议、草坪与室内婚礼、站席与座席演唱会、通勤与落地直接见客户。
2. 用具备训练授权的商品图和人工审校答复建数据。每条保存商品组 ID、可见属性、证据、确定程度、场景条件、参考答案和来源。商家 SKU、面料、尺寸与原图可见色彩用独立字段。
3. 按商品组切分训练、验证、评测。同款的变体图、缩放图和同一拍摄商品都放在同一侧。保留 486816 做回归，并增加未参与训练的盲测组。
4. 固定基线提示词和推理参数，再选择可图文训练的底座及语料格式。MaaS 旧调优入口已下线，图文训练需核对 ModelArts 自定义训练与推理规格。专用权重验收后将其推理 API 接到同一工作流合同。  
   [模型训练与部署迁移说明](https://support.huaweicloud.com/maas_faq/maas_faq_0015.html)
5. 对比微调前后款色准确率、可见结构准确率、无证据面料或尺码断言数、场合判断和引用通过率，同时记录耗时与 Token。错 SKU 或编造实测属性记失败。
6. 记录模型、提示词、知识库和工作流各自版本。发生回归时按版本回退，保留原始证据。
