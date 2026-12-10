# 搭了么（Daleme）

> 用已有的衣服搭今天；买新衣之前，先和衣柜碰一碰。

移动端优先的 AI 穿搭网页。它回答两个问题：

- **今天用自己已有的衣服怎么穿？** →「今天怎么穿」
- **看中一件新衣服，它能和衣柜里哪些衣服搭起来？** →「买前试搭」

服务端使用 Node.js 原生 `http` 模块，前端使用原生 HTML/CSS/JS。3D 试衣间使用随项目提供的 Three.js，克隆后即可直接运行。

- 仓库（GitHub）：<https://github.com/caiyuandou/ICT>
- 仓库（GitCode）：<https://gitcode.com/m0_74699632/ICT>
- 在线演示（临时按需实例，可能随时释放）：<http://1.92.77.227:3000>

---

## 功能

- **我的衣橱**：上传单件衣物照片，AI 建议名称 / 类别 / 主色，可修改后保存；按上装、下装、外套、鞋子分类展示真实照片，每件衣物带唯一编号。
- **今天怎么穿**：选择城市查看体感、日温区间、降水概率和穿搭建议。搭配会同时参考天气、场合和偏好，从衣橱推荐最多 3 套。
- **买前试搭（核心）**：上传想买的商品图，与衣橱里的衣物组合出最多 3 套；候选商品标「想买」、已有衣物标「已有」；候选商品单独保存，只有点「已购入」才进入衣橱。
- **搭配反馈**：可以「愿意穿」（收藏）或「不太喜欢」并勾选不想穿的单品；换一套时会保留想买的候选商品、避开刚否决的单品。
- **真实对回**：每件衣物都有唯一编号，后端会校验模型返回的编号，页面按编号回显真实照片，不会编造不存在的单品。
- **成衣库**：内置 24 件服装和鞋子、4 款耳饰。可按款式、颜色、材质搜索，直接加入衣橱，或去试衣间预览。图像和商品元数据均随项目提供。
- **3D 试衣间**：用 WebGL 在浏览器里实时绘制人体、服装和耳饰。可以旋转、缩放、切换上装和丹宁颜色，比较两套灯光下的衣料和耳饰。
- **真人 3D 渲染**：Blender Cycles 使用本机 GPU 从扫描模型渲染全身、脸部近景和背面，可切换棚拍和日光。[本地渲染配置](docs/cinema-rendering.md)
- **照片试穿**：可用 6 套内置上身样片，或按身高体重选模特、上传本人照片和衣服，用阿里云 Aidge 生成上身图。耳饰可在照片上预览。
- **更多搭配与购物车**：按配色/品类推荐商品，支持加购与结算链接。

## 快速开始

### 环境要求

- Node.js **20.9 或更高版本**（推荐 LTS）：<https://nodejs.org>
- Git：<https://git-scm.com>

检查版本：

```bash
node -v      # 需要 v20.9 及以上
git --version
```

### 1. 拉取代码

GitHub：

```bash
git clone https://github.com/caiyuandou/ICT.git
```

或 GitCode（国内更快）：

```bash
git clone https://gitcode.com/m0_74699632/ICT.git
```

进入目录：

```bash
cd ICT
```

### 2. 启动

```bash
npm ci
npm start
```

启动成功后终端会显示：

```
搭了么已启动 → http://localhost:3000
模型未配置：当前为演示模式（本地规则搭配，结果会标记为演示数据）
```

浏览器打开：**http://localhost:3000**

停止服务：终端按 `Ctrl + C`。

**手机预览**：手机与电脑连同一 Wi-Fi，访问 `http://电脑局域网IP:3000`。

### 3. 首次使用

首次启动会自动生成 5 件示例衣物（白色衬衫、灰色针织衫、黑色长裤、蓝色牛仔裤、白色板鞋），可直接体验「买前试搭」，也可以在「我的衣橱」里删除后上传自己的衣服。

## 接入 AI 模型（可选）

不配置模型也能完整使用：识别与搭配由本地规则/演示逻辑完成，结果会标记「演示数据」。接入真实模型后，识别与推荐改由模型完成。

1. 复制配置模板：

   - Windows PowerShell：`Copy-Item .env.example .env`
   - Mac / Linux：`cp .env.example .env`

2. 编辑 `.env`：

```ini
MODEL_BASE_URL=https://你的兼容接口/v1
MODEL_API_KEY=你的密钥
MODEL_NAME=文本模型名
VISION_MODEL_NAME=支持图片输入的视觉模型名
```

说明：

- `MODEL_BASE_URL` 需为 **OpenAI 兼容**接口（服务端请求 `${MODEL_BASE_URL}/chat/completions`）；也可直接填完整地址。
- `VISION_MODEL_NAME` 需支持图片输入（`image_url`）。不填时默认沿用 `MODEL_NAME`。
- 密钥只从服务端环境变量读取，不会出现在前端或接口响应中。**`.env` 不要提交到仓库。**
- 使用带 reasoning 的模型时，可在 `server/ai.js` 中适当调大 `maxTokens` 与超时时间。

修改后重新 `npm start` 生效。

## 使用说明

1. **我的衣橱**：点「上传一件衣物」→ 选择照片 → 确认/修改名称、类别、主色 → 保存。可以按类别筛选，也可以删除。
2. **今天怎么穿**：选场合，填写偏好（可不填），点「帮我配一套」。每套搭配可以「愿意穿」收藏，或「不太喜欢」勾选单品后换一套。
3. **买前试搭**：点「上传想买的商品图」→ 确认信息 → 查看它与衣橱的组合。每套都包含候选商品；「不太喜欢」可勾掉不想配的已有单品后换一套；确定要买就点「已购入」，它才会进入衣橱。
4. **收藏**：在「我的衣橱 → 收藏」里查看已收藏的搭配。

## 数据与重置

- `data/db.json`：衣橱、候选商品、收藏数据。
- `uploads/`：用户上传的图片。
- 两者均在本地生成，并已加入 `.gitignore`。
- 想恢复初始示例衣橱：停止服务 → 删除 `data/db.json`（可一并清空 `uploads/`）→ 重新 `npm start`。

## 目录结构

```
server/
  index.js       HTTP 服务、路由、上传、静态资源
  config.js      .env 读取与模型配置
  env.js         极简 .env 解析
  store.js       JSON 持久化（原子写）
  seed.js        示例衣物与示例 SVG 图
  ai.js          模型调用（视觉识别 / 搭配建议）
  recommend.js   本地规则引擎、编号校验、理由生成
public/
  index.html
  styles.css
  js/
    app.js       hash 路由与底部导航
    api.js       接口封装
    store.js     前端状态
    image.js     图片压缩与主色采样
    ui.js        图标、Toast、底部弹层
    components.js 搭配卡、上传表单、否决弹层
    views/       首页 / 今天怎么穿 / 买前试搭 / 我的衣橱
scripts/
  smoke-test.mjs 端到端验收脚本
```

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/bootstrap` | 衣橱、候选、收藏、模型状态 |
| GET | `/api/weather` | 内置城市当日预报和穿搭建议 |
| POST | `/api/uploads` | `{ dataUrl }` 保存图片，返回 `{ url }` |
| POST | `/api/recognize` | `{ imageUrl, palette }` 识别名称/类别/颜色 |
| POST | `/api/wardrobe` | `{ imageUrl, name, category, colors }` 保存上传衣物，或 `{ catalogId }` 保存成衣 |
| DELETE | `/api/wardrobe/:id` | 删除衣物 |
| POST | `/api/outfits/today` | `{ occasion, note, excludedItemIds, variant, weatherCity }` 今日搭配 |
| POST | `/api/tryon` | `{ imageUrl, name, category, colors }` 创建候选并试搭 |
| GET | `/api/tryon/:id` | 重新打开某次试搭 |
| POST | `/api/tryon/:id/feedback` | `{ action: love/dislike/restore, ... }` 反馈并重新生成 |
| POST | `/api/tryon/:id/purchase` | 已购入：候选复制进衣橱 |
| POST | `/api/favorites` | 收藏搭配 |
| DELETE | `/api/favorites/:id` | 取消收藏 |

## 关键实现

- **编号校验**：模型返回的 `itemIds` 会逐项校验是否存在、是否在排除列表、类别是否冲突、试搭是否包含候选商品；不通过就丢弃，由本地规则补足，绝不生成不存在的编号。
- **按编号回显**：后端用编号到衣橱/候选中查找真实单品，任一编号找不到就丢弃整套，页面展示的图片与编号均来自服务端。
- **候选独立**：候选商品单独存储，不进入衣橱；只有「已购入」才复制为衣橱单品。试搭的每一套都强制包含候选，因此换一套时它会被保留。
- **反馈记忆**：试搭的排除项持久化在候选记录上，刷新后仍然生效，也可恢复。
- **缺类别提示**：可用单品不足时返回缺失类别（上装/下装/鞋子），页面提示还缺什么；只上传外套和裤子时仍展示组合并提示缺件。

## 常见问题

- **`node -v` 低于 20**：升级到 Node.js 20+。
- **端口被占用**：Windows 执行 `set PORT=3001 && npm start`，Mac/Linux 执行 `PORT=3001 npm start`，然后访问 `http://localhost:3001`。
- **上传失败**：仅支持 JPG / PNG / WebP 图片。
- **模型不生效**：检查 `.env` 的地址、密钥、模型名；视觉模型必须支持图片输入，否则识别会退回演示建议。
- **手机打不开**：确认同一 Wi-Fi，并放行系统防火墙对应端口。

## 虚拟试穿配置

两色试穿模型的效果和耗时见[试穿模型评估](docs/outfit-assistant/tryon-model-evaluation.md)。

试衣间使用阿里云电商经营助手 Aidge 的北京地域 `AiTryOn` OpenAPI。一次试穿提交一张人物图和一张衣服图，输出一张 1K 图片。

1. 登录 [Aidge 控制台](https://ecoa.console.aliyun.com/translate?apiType=VirtualTryOn&category=assetOptimize)，开通商品素材优化中的虚拟试穿。
2. 为运行后端的 RAM 用户授予 `aidge:AiTryOn` 和关联权限 `aidge:CallWithBearerToken`，并创建该用户的 AccessKey。[接口授权说明](https://help.aliyun.com/zh/aidge/api-aidge-2026-04-28-aitryon)
3. 在项目根目录的 `.env` 或后端部署环境中填写 `AIDGE_ACCESS_KEY_ID`、`AIDGE_ACCESS_KEY_SECRET` 和 `PUBLIC_BASE_URL`。最后一项为本应用的公网根地址，应支持通过公网直接读取 `/seed/` 和 `/uploads/` 下的图片。凭据仅填在后端。
4. 重启 Node 服务。打开试衣间，匹配模特、上传衣服并选择「试穿这件衣服」。示例模特的两个内置款式直接展示样片。配置缺项可在试衣间或 `/api/profile` 的 `tryon.missing` 中查看。

> 当前线上演示环境已完成上述三项配置，并通过真实试穿验证：`/api/profile` 返回 `tryon.configured = true`、`missing = []`。

## 天气和成衣素材

- 天气使用 Open-Meteo。服务器每次统一请求 16 座公开城市的坐标，缓存 15 分钟。API 暂时不可用时，搭配仍可按场合和偏好生成。非商用演示可使用免费接口，商业环境在后端配置 `OPEN_METEO_API_KEY` 使用商用接口。[Open-Meteo 文档](https://open-meteo.com/en/docs) · [使用条款](https://open-meteo.com/en/terms)
- 成衣元数据在 `server/catalog.js`，缩略图在 `public/seed/catalog/`，上身样片在 `public/seed/studio/`。生成规格与提示词见[素材记录](docs/catalog-assets.md)。

## 3D 试衣间

从首页打开「3D 试衣间」，或访问 `/#/studio3d`。支持 WebGL 2 的浏览器可直接加载本地 GLB 模型和 Three.js，无需云端密钥。当前场景使用预设成年模特和已拟合的服装，显示预设版型和褶皱。

模型数据来自 CharacterCreator 的 MakeHuman CC0 产物，固定来源和重新打包脚本见[三维资源记录](docs/studio3d-assets.md)。

## 许可证

本项目暂未指定开源许可证。如需公开复用，请补充 `LICENSE` 文件（例如 MIT）。
