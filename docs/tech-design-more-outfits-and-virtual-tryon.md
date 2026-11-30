# 「搭了么」功能扩展技术设计文档

> 本文记录初版设计。当前试穿服务已迁移到 Aidge AiTryOn，部署参数见 [README](../README.md#虚拟试穿配置)。

> 主题：更多搭配（商品推荐 + 链接 + 一键加购） + 虚拟试穿（身高体重小人 + AI 试衣）
> 版本：v1.0　日期：2026-11-30　状态：待评审后开发

---

## 1. 目标与范围

在现有「搭了么」基础上新增两项能力：

| 功能 | 用户价值 | 本期范围 |
|---|---|---|
| A. 更多搭配 | 在搭配结果里点「更多搭配」，推荐可购买的同类/互补商品，带商品链接，支持一键加入购物车 | 本地商品种子库 + 规则推荐 + 应用内购物车 + 跳转商品链接 |
| B. 虚拟试穿 | 上传真实衣服照片，选一个「小人」（可按身高体重设定体型），生成穿着这件衣服的试穿效果图 | 身高体重→虚拟模特（预设模板 + 可选文生图）+ 阿里云百炼 AI 试衣 + 异步任务轮询 |

**不在本期范围**（明确排除，避免走弯路）：
- 可自由旋转的 3D 人体/3D 服装建模（一张 2D 真实照片无法自动变成可穿在 3D 人体上的 3D 服装，成本与效果不匹配）。
- 直接往用户本人淘宝/京东账号"一键加购"（跨平台无权限）；本期用「应用内购物车 + 跳转商品页」实现加购体验。
- 真实电商联盟 API 对接（预留适配位，本期用本地种子数据）。

---

## 2. 现状与可复用资产

现有架构：**零依赖 Node 原生 `http` 服务 + 原生前端 SPA（hash 路由）**，数据以 JSON 文件持久化。

| 能力 | 位置 | 本期复用方式 |
|---|---|---|
| 图片上传、压缩、主色采样 | `public/js/image.js` `prepareImage`、`POST /api/uploads` | 复用于上传衣服图、模特图 |
| AI 识别单品 | `public/js/components.js` `photoToItemDraft`、`POST /api/recognize` | 复用 |
| 搭配引擎（评分/理由/编号校验） | `server/recommend.js`、`server/index.js` `buildRecommendations` | 商品推荐复用它按配色/品类打分 |
| 搭配卡 UI | `public/js/components.js:62` `outfitCard` | 新增 `productCard` 参照它写 |
| 试搭视图/结果区 | `public/js/views/tryon.js:135` 起 | 「更多搭配」按钮加在这里 |
| 轻量路由注册 | `server/index.js:308` `addRoute(method, pattern, handler)` | 新接口统一用 `addRoute` |
| JSON 持久化 | `server/store.js` `createStore` | 扩展 `EMPTY` 与集合 |
| 底部弹层/Toast/图标 | `public/js/ui.js` `openSheet / toast / icon` | 复用 |

---

## 3. 总体架构

```
浏览器(原生 SPA)
   │  fetch /api/*
   ▼
Node 原生 http 服务 (server/index.js, addRoute 路由表)
   ├─ 功能A: /api/products/recommend, /api/cart*
   │        └─ server/products.js  (商品种子 + 规则推荐)
   ├─ 功能B: /api/profile            (身高体重/模特档案)
   │        /api/virtual-tryon        (提交试穿任务, 异步)
   │        /api/virtual-tryon/:id    (轮询任务状态/结果)
   │        └─ server/tryonai.js      (百炼 AI 试衣适配层, 含轮询)
   ├─ 复用: recommend.js / ai.js / store.js / env.js / config.js
   └─ 持久化: data/db.json  +  uploads/  (原图与结果图)
```

**新增后端文件**：`server/products.js`（商品与推荐）、`server/tryonai.js`（试衣 API 适配）。
**新增前端文件**：`public/js/views/virtualtryon.js`、`public/js/views/cart.js`（或在衣橱里做购物车子页）。
**改动文件**：`server/index.js`、`server/store.js`、`server/seed.js`、`server/config.js`、`public/js/api.js`、`public/js/app.js`、`public/js/components.js`、`public/js/views/tryon.js`、`public/styles.css`、`.env.example`。

---

## 4. 功能 A：更多搭配（商品推荐 + 链接 + 一键加购）

### 4.1 数据模型

`product`（商品，存于 `db.data.products`，首次启动由种子写入）：

```json
{
  "id": "P-XXXXXX",
  "name": "米白针织开衫",
  "category": "outer",
  "colors": ["米色", "白"],
  "imageUrl": "/seed/p-knit-cardigan.svg",
  "price": 199,
  "currency": "CNY",
  "shop": "示例优选",
  "buyUrl": "https://example.com/item/P-XXXXXX",
  "createdAt": "2026-11-30T00:00:00.000Z"
}
```

`cart`（应用内购物车，存于 `db.data.cart`）：

```json
{
  "id": "C-XXXXXX",
  "productId": "P-XXXXXX",
  "product": { "……商品快照……" },
  "qty": 1,
  "addedAt": "2026-11-30T00:00:00.000Z"
}
```

> 说明：`buyUrl` 为本期示例链接；后续接淘宝客/京东联盟时，把 `server/products.js` 的数据源替换为联盟接口即可，其余不变。

### 4.2 种子数据

在 `server/seed.js` 增加 `seedProducts(db, PUBLIC_DIR)`：生成至少 5~8 件覆盖 `top/bottom/outer/shoes` 的商品，图片复用现有 `public/seed/*.svg` 风格（可新增几个 SVG 占位图）。启动时若 `db.data.products` 为空则写入。

### 4.3 接口设计

**① 推荐商品** `POST /api/products/recommend`

请求：
```json
{
  "anchor": { "category": "outer", "colors": ["米色"] },
  "excludeIds": ["P-AAAAAA"],
  "limit": 6
}
```
> `anchor` 可以是当前搭配里某件衣服（取其 category/colors），也可以是候选商品。逻辑：从 `products` 中筛出排除项之外的候选，调用 `server/recommend.js` 里的配色/品类评分（复用 `scoreCombo` 思路或抽象一个 `scoreProduct(anchor, product)`），按分排序取前 `limit`。

响应：
```json
{ "products": [ { "……product……", "reason": "和下装同色系，通勤稳" } ] }
```

**② 购物车增删查**
- `GET /api/cart` → `{ items: [cart], total: { count, amount } }`
- `POST /api/cart` body `{ productId, qty? }` → `{ item }`（同商品累加 qty）
- `PATCH /api/cart/:id` body `{ qty }` → `{ item }`
- `DELETE /api/cart/:id` → `{ ok: true }`
- `POST /api/cart/checkout` → 返回 `{ buyUrls: [...] }` 供前端跳转（本期不做真实支付）

### 4.4 前端改动

1. `tryon.js` 结果区（`tryon.js:135` 起的模板字符串内）新增按钮：
   ```html
   <button class="btn btn--ghost btn--block" type="button" data-action="more">
     ${icon('plus', 14)} 更多搭配
   </button>
   ```
2. 在 `tryon.js` 事件委托里处理 `data-action="more"`：取当前候选/搭配的 anchor，调 `api.recommendProducts(...)`，用 `openSheet` 弹层展示商品卡列表。
3. `components.js` 新增 `productCard(product)`：图片 + 名称 + 价格 + 「查看」(`<a href=buyUrl target=_blank>`) + 「加入购物车」(`data-add-cart=id`)。
4. 顶部或衣橱页增加购物车入口与数量角标；新增 `public/js/views/cart.js` 渲染购物车列表、数量调整、结算跳转。
5. `api.js` 增加：`recommendProducts / getCart / addCart / updateCart / removeCart / checkout`。

### 4.5 时序（更多搭配 → 加购）

```
用户点「更多搭配」
  → 前端 POST /api/products/recommend { anchor }
  → products.js 规则打分排序
  → 返回商品列表 → 弹层渲染 productCard
  → 用户点「加入购物车」 → POST /api/cart { productId }
  → 返回购物车项 → 角标 +1，toast「已加入购物车」
  → 用户在购物车页点「去购买」 → 打开各商品 buyUrl
```

---

## 5. 功能 B：虚拟试穿（身高体重小人 + AI 试衣）

### 5.1 技术路线

采用 **AI 图像式虚拟试穿**：输入「模特图（人物）+ 衣服图」→ 输出「模特穿着这件衣服的效果图」。

**外部服务：阿里云百炼「AI 试衣」（模型 `aitryon`）**，异步任务模式，按次计费。调用封装在 `server/tryonai.js`，具体字段以百炼官方文档为准，参考形态：

```
提交：POST {TRYON_BASE_URL}
  Header: Authorization: Bearer ${TRYON_API_KEY}
  Header: X-DashScope-Async: enable
  Body: {
    "model": "aitryon",
    "input": {
      "person_image_url": "<模特图URL>",
      "top_garment_url":   "<上装图URL>",   // 上装/下装按衣服类别二选一或组合
      "bottom_garment_url":"<下装图URL>"
    },
    "parameters": { "resolution": -1, "restore_face": true }
  }
  ⇒ { "output": { "task_id": "..." } }

轮询：GET {TRYON_BASE_URL}/tasks/{task_id}
  ⇒ { "output": { "task_status": "SUCCEEDED", "results": [ { "url": "..." } ] } }
```

> 约束：`person_image_url`、`top_garment_url`、`bottom_garment_url` 必须是**公网可访问的 URL** 或按百炼要求转成可访问地址。本地 `uploads/` 的图片若服务未公网暴露，需要二选一：
> - **方案①**：把图片以 base64 data URL 传入（若百炼支持），或
> - **方案②**：部署时把 `uploads/` 通过公网域名/内网穿透暴露，再传具体 URL。
> 开发阶段建议先用**方案②（内网穿透）**验证，正式部署再走公网对象存储（OSS）。
> 适配层 `tryonai.js` 内部统一处理"本地文件 → 可访问 URL"的转换。

### 5.2 身高体重 → 虚拟模特

百炼 AI 试衣本身不接受"身高体重"参数，只接受一张模特图。因此分两层实现：

- **本期（低成本）**：提供**预设体型模板**——`男/女 × 偏瘦/标准/健壮/丰满` 共 8 张正面全身 AI 模特图（放 `public/seed/models/`）。用户填身高体重后，按 BMI 区间自动匹配最接近的模板（`BMI = 体重kg / 身高m²`）。
- **进阶（可选）**：接入文生图（如通义万相 `wanx`）按「性别+身高+体重+正装站姿+纯白背景」生成一张专属模特图，存为"我的模特"，复用试穿。生成一次即可，成本可控。

`profile`（用户体型档案，存于 `db.data.profile`）：
```json
{ "gender": "female", "heightCm": 165, "weightKg": 52, "bmi": 19.1, "modelImageUrl": "/seed/models/female-standard.png", "updatedAt": "..." }
```

### 5.3 数据模型（试穿任务）

`tryonTask`（存于 `db.data.tryonTasks`，异步任务持久化，便于刷新后续查）：

```json
{
  "id": "VT-XXXXXX",
  "status": "pending|running|succeeded|failed",
  "personImageUrl": "/uploads/...",
  "garmentImageUrl": "/uploads/...",
  "garmentCategory": "top|bottom|outer",
  "providerTaskId": "百炼返回的 task_id",
  "resultUrl": "/uploads/result-xxxx.png",
  "error": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

### 5.4 接口设计

**① 体型档案**
- `GET /api/profile` → `{ profile }`
- `POST /api/profile` body `{ gender, heightCm, weightKg }` → 计算 BMI、匹配/生成 `modelImageUrl`，保存并返回

**② 提交试穿** `POST /api/virtual-tryon`
请求：
```json
{ "garmentImageUrl": "/uploads/u-xxx.jpg", "garmentCategory": "outer", "personImageUrl": "/uploads/u-yyy.jpg" }
```
> `personImageUrl` 不传则用 `profile.modelImageUrl`。
逻辑：创建 `tryonTask(status=pending)` → 调 `tryonai.submit(...)` 拿 `providerTaskId` → 更新为 `running` → **立即返回** `{ task: { id, status: "running" } }`（不阻塞请求）。

响应：`{ task: { id, status } }`

**③ 轮询结果** `GET /api/virtual-tryon/:id`
逻辑：读任务；若 `running` 且距上次查询 > 2s，则 `tryonai.poll(providerTaskId)`：
- `SUCCEEDED` → 下载结果图存 `uploads/`，`status=succeeded`，写 `resultUrl`
- `FAILED` → `status=failed`，写 `error`
返回 `{ task }`。前端每 1.5~2s 轮询直到 `succeeded/failed` 或超时（建议 90s 上限）。

### 5.5 前端页面（`public/js/views/virtualtryon.js`）

页面结构：
1. **我的小人**：性别切换 + 身高/体重输入 + 「保存体型」→ 展示当前 `modelImageUrl` 预览（或上传本人正面全身照作为模特）。
2. **选衣服**：从衣橱选一件，或上传新衣服图（复用 `photoToItemDraft`）。
3. **生成试穿**：点击 → `showBusy` → `POST /api/virtual-tryon` → 轮询 `GET /api/virtual-tryon/:id` → 成功后展示结果图（大图），提供「保存到相册 / 再试一件」。
4. 页面顶部提示输入要求：模特图需**单人、正面、全身、站姿、纯背景**；衣服图需**白底平铺或商品图**，效果最佳。

在 `app.js` 的 `TABS`/`VIEWS` 中注册新路由（如 key `tryon3d`，label「试穿」）。底部 tab 已有 4 个，若拥挤可将入口放在首页卡片或试搭页按钮进入。

### 5.6 时序（虚拟试穿）

```
用户填身高体重 → POST /api/profile → 返回匹配的 modelImageUrl
用户选/传衣服   → 前端已有 garmentImageUrl
点「生成试穿」
  → POST /api/virtual-tryon { garmentImageUrl, garmentCategory, personImageUrl }
  → 后端建任务 → tryonai.submit() → 返回 { task.id, status:running }
  → 前端每 2s GET /api/virtual-tryon/:id
  → 后端 tryonai.poll() → 成功则下载结果图存 uploads
  → 返回 { status:succeeded, resultUrl }
  → 前端展示结果图
失败/超时 → 展示错误与重试
```

### 5.7 适配层与错误处理（`server/tryonai.js`）

```js
export async function submit({ personImageUrl, topGarmentUrl, bottomGarmentUrl, category }) { /* 返回 providerTaskId */ }
export async function poll(providerTaskId) { /* 返回 { status, resultUrl?, error? } */ }
export function isConfigured() { return Boolean(config.tryon.apiKey && config.tryon.baseUrl); }
```
要点：
- 未配置试衣密钥时，`/api/virtual-tryon` 返回 `demo` 结果（返回提示"未配置试衣服务"），与现有"演示模式"风格一致，不报 500。
- 网络异常/超时统一抛 `HttpError`，前端 toast 提示可重试。
- 下载结果图时做大小/类型校验（复用 `detectImage` 逻辑），防脏数据。
- 记录耗时与 provider 返回码，方便排查计费与失败率。

---

## 6. 配置与环境变量（`.env.example` 追加）

```ini
# ===== 虚拟试穿：阿里云百炼 AI 试衣 =====
# 不填则虚拟试穿处于演示模式（不出真实效果图）
TRYON_API_KEY=
TRYON_BASE_URL=https://dashscope.aliyuncs.com/api/v1/services/aigc/image2image/image-synthesis
TRYON_MODEL=aitryon
# 本服务对外可访问地址（供把 uploads 图片转成公网 URL 用；开发用内网穿透）
PUBLIC_BASE_URL=http://localhost:3000
```

`server/config.js` 增加：
```js
tryon: {
  apiKey: String(process.env.TRYON_API_KEY || '').trim(),
  baseUrl: String(process.env.TRYON_BASE_URL || '').trim().replace(/\/+$/, ''),
  model: String(process.env.TRYON_MODEL || 'aitryon').trim(),
},
publicBaseUrl: String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
tryonConfigured: Boolean(process.env.TRYON_API_KEY && process.env.TRYON_BASE_URL),
```

---

## 7. 文件改动清单

| 文件 | 改动 |
|---|---|
| `server/store.js` | `EMPTY` 增加 `products/cart/profile/tryonTasks`，集合校验补键 |
| `server/seed.js` | 新增 `seedProducts`、预置体型模特图 |
| `server/products.js` | **新增**：商品加载、`scoreProduct`、`recommend` |
| `server/tryonai.js` | **新增**：百炼 AI 试衣 submit/poll 适配层 |
| `server/index.js` | 新增 `/api/products/recommend`、`/api/cart*`、`/api/profile`、`/api/virtual-tryon*` 路由 |
| `server/config.js` | 增加 tryon / publicBaseUrl 配置 |
| `.env.example` | 追加试衣与公网地址变量 |
| `public/js/api.js` | 增加商品/购物车/档案/试穿接口封装 |
| `public/js/app.js` | 注册试穿页与购物车入口 |
| `public/js/components.js` | 新增 `productCard`、体型表单组件 |
| `public/js/views/tryon.js` | 结果区加「更多搭配」按钮与弹层逻辑 |
| `public/js/views/virtualtryon.js` | **新增**：试穿页 |
| `public/js/views/cart.js` | **新增**：购物车页 |
| `public/styles.css` | 商品卡、试穿结果、体型表单样式 |
| `scripts/smoke-test.mjs` | 增加商品推荐、购物车、试穿(演示模式)用例 |

---

## 8. 分阶段实施计划与验收

**阶段 1｜更多搭配 + 购物车（不依赖任何外部密钥，最快可演示）**
1. 扩展 `store.js` / `seed.js`（商品与购物车集合、种子商品）。
2. 写 `server/products.js` + `/api/products/recommend` + `/api/cart*`。
3. `tryon.js` 加「更多搭配」→ `productCard` 弹层 → 加购；新增购物车页。
- 验收：点「更多搭配」出商品卡；加购后角标+1；购物车可改数量、点「去购买」跳 `buyUrl`。

**阶段 2｜虚拟试穿（AI 试衣）**
1. `config.js` / `.env` 接入试衣密钥；写 `server/tryonai.js`。
2. 新增 `/api/profile`、`/api/virtual-tryon*`（异步 + 轮询）。
3. 新增 `virtualtryon.js` 页；体型模板匹配；轮询展示结果。
- 验收：填身高体重 → 匹配模特；选衣服 → 生成试穿图并展示；未配置密钥时优雅提示演示模式。

**阶段 3｜进阶（可选）**
- 身高体重 → 文生图生成专属模特；商品源换真实电商联盟；`uploads` 走 OSS 公网。

---

## 9. 风险与边界

| 风险 | 说明 | 应对 |
|---|---|---|
| 试衣 API 需公网图片 URL | 本地 `uploads` 默认不可公网访问 | 开发用内网穿透；上线用 OSS；适配层统一转换 |
| 出图延迟与计费 | 试衣非秒回，按次计费 | 异步任务 + 轮询；前端明确"生成中"；限制重复提交 |
| 输入图质量影响效果 | 全身正面照、白底平铺图效果最好 | 页面强提示；失败可重试换图 |
| 3D 可旋转小人预期 | 2D 照片无法自动 3D 化 | 文档明确不做，必要时二期做预置 3D 展示 |
| 一键加购跨平台限制 | 无法直接操作外部账号购物车 | 应用内购物车 + 跳转商品页 |
| 商品真实购买/合规 | 种子库为演示数据 | 明确标注演示；接联盟时走正规资质 |

---

## 10. 附录：接口一览（新增部分）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/products/recommend` | 按 anchor(品类/配色) 推荐可搭配商品 |
| GET | `/api/cart` | 查看购物车 |
| POST | `/api/cart` | 加入购物车 |
| PATCH | `/api/cart/:id` | 修改数量 |
| DELETE | `/api/cart/:id` | 移除 |
| POST | `/api/cart/checkout` | 返回购买链接列表 |
| GET | `/api/profile` | 获取体型档案 |
| POST | `/api/profile` | 保存身高体重、匹配/生成模特 |
| POST | `/api/virtual-tryon` | 提交试穿任务（异步） |
| GET | `/api/virtual-tryon/:id` | 轮询试穿任务状态/结果 |
