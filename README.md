# 搭了么（Daleme）—— 基于华为云双智能体闭环的 AI 购前真试穿与理性穿搭助手

> **第十一届华为 ICT 大赛中国创新赛 · 赛题 1（基于华为云产品打造 AI 创新应用）参赛作品**
>
> 任意淘宝/电商好衣，先原位穿在真人身上看看；再由华为云 MaaS 视觉复审、尺码衣长红线、撞衫雷达与衣橱激活指数把关，帮你少买错、少退货、更理性。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Node.js >= 20.9](https://img.shields.io/badge/Node.js-%3E%3D20.9-brightgreen.svg)](https://nodejs.org)
[![Huawei Cloud](https://img.shields.io/badge/Huawei%20Cloud-ECS%20%7C%20RDS%20%7C%20DCS%20Redis%20%7C%20OBS%20%7C%20MaaS-red.svg)](https://www.huaweicloud.com)

---

## 核心亮点与实测效果

### 1. 实景真人原位换装 & 连环全身叠穿（30 步高精 · 零 P 图感）
不搞低质抠图贴背景，而是支持 **8 款标准身材模特 + 5 位真实生活实景真人模特 + 本人全身照上传（支持阅后即焚一键物理销毁）**，由 `FASHN VTON v1.5`（30 步 BF16）直接在真实生活照里原位生成新衣，完整保留现场光影、景深与自然姿势；同时打通 **「今天怎么穿 → 一键自动连环叠穿整套到本人身上」** 与 **「双色 A | B 并排同屏对比」**。

| 潮流街拍坐姿原位换装（15.7s） | 阴雨街边实景原位换装（16.3s） | 同款双色 A vs B 实测对比 |
| :---: | :---: | :---: |
| <img src="./docs/competition/img/scene-street-hoodie.png" width="240" alt="潮流街拍原位换装"/> | <img src="./docs/competition/img/scene-rain-jacket.png" width="240" alt="阴雨街边原位换装"/> | <img src="./docs/competition/img/dual-brown.png" width="240" alt="双色试穿实测"/> |

### 2. 双智能体「生成 → 判别」闭环 & 多模态防幻觉护栏（`garment-review-v6`）
- **商品图 AI 自动建档**：上传/粘贴（`Ctrl+V`）/防 SSRF 远程链接拉图/安卓淘宝浮窗采图后，自动调用华为云 MaaS 视觉模型（`DeepSeek-V4.1-Flash-1017`）1 秒识别品类、主色、风格与版型；
- **AI 上身视觉复审官**：将真实生成的单张或双色（A/B）上身效果图回传华为云 MaaS，输出版型合身度、色彩协调度、场景适配度三项评分与双色决胜建议；
- **60 条服装规则库 + 自修复护栏**：识图阶段隔离商家色号独立盲检，遗漏证据编号自动触发 1-shot 精准自修复；同一华为云贵阳一 MaaS 实测校验通过率从 **25.0%（2/8）跃升至 100.0%（8/8）**，跨色系冲突检出率 **100%**、对照组误报率 **0%**。

### 3. 尺码几何衣长红线 + 撞衫雷达 + 理性消费 ESG 账本
- **尺码表 OCR + 几何落点标尺**：上传淘宝尺码表截图自动提取 S/M/L/XL 衣长/胸围/肩宽，结合用户身高体重实时在试穿图上叠加真实衣长落点红线；
- **购前衣橱激活指数 & 防重复购买雷达**：测算候选单品能激活多少件现有衣物与不重样套数、预估单次穿着成本（CPW），并提前预警衣橱同品类同色系撞款（如 88% 相似度）；
- **理性消费 ESG 减碳账本 & 买前决策海报**：记录每次「入手 / 拔草」累计省钱与估算减少退货碳排放，一键生成 `900×1280` 买前决策对比海报转发好友帮选色；
- **内置量化评测看板（`#/eval`）**：实时展示 v5→v6 防幻觉指标、12 组全品类压测明细与华为云全栈连通状态。

<p align="center">
  <img src="./docs/competition/img/eval-dashboard.png" width="88%" alt="量化评测与防幻觉看板"/>
</p>

---

## 华为云全栈技术架构

<p align="center">
  <img src="./docs/competition/architecture.png" width="92%" alt="搭了么华为云全栈架构图"/>
</p>

- **计算与编排**：华为云贵阳一（`cn-southwest-2`）ECS + Node.js 20+ 原生零重框架 ESM 服务端
- **AI 算力底座**：华为云 MaaS V2（`DeepSeek-V4.1-Flash-1017`）+ ModelArts 兼容自定义推理（`FASHN VTON v1.5`）+ 云端自动容灾切换
- **数据与安全底座**：华为云 RDS for PostgreSQL 16（TLSv1.3 `verify-ca`）+ 华为云 DCS for Redis 6.0（零依赖原生 RESP2/TLS 客户端 `server/redis.js`，断线平滑降级）+ 华为云私有 OBS（SSE-OBS 加密 + 短周期物理销毁）
- **移动端原生融合壳**：`native/tryon-probe/`（Android 混合 App v1.0，支持跨 App 淘宝悬浮窗采图自动去边、系统分享直达试穿台与 LiteRT MoveNet 离线 AR）

---

## 快速开始（本地运行）

### 1. 环境要求
- Node.js **20.9+**（推荐 22/24 LTS）
- （可选）Python 3.10+ & NVIDIA GPU（用于运行本地 `FASHN VTON v1.5` 30 步高精推理服务）

### 2. 安装依赖并启动 Web 服务
```bash
git clone https://github.com/caiyuandou/ICT.git
cd ICT
npm ci
cp .env.example .env
# 在 .env 中填入 MAAS_API_KEY（华为云贵阳一 MaaS）以及可选的 MODELARTS_TRYON_URL / REDIS_URL 等配置
npm start
```
启动后访问：
- **AI 真人试穿台**：`http://localhost:3000/#/vtryon`
- **量化评测与防幻觉看板**：`http://localhost:3000/#/eval`
- **11 页独立大赛路演 PPT**：`http://localhost:3000/pitch/index.html`

### 3. 启动 FASHN VTON v1.5 推理服务（ModelArts 协议兼容）
```bash
python scripts/fashn-tryon-server.py --host 127.0.0.1 --port 8188 --steps 30
# 然后设置 MODELARTS_TRYON_URL=http://127.0.0.1:8188/v1/tryon 并启动 npm start
```

### 4. 运行自动化测试套件
```bash
node --test scripts/test-outfit-assistant.mjs scripts/test-cloud-integrations.mjs scripts/test-tryon-privacy.mjs
```

---

## 华为云部署与安卓 App 构建

### 华为云基础设施编排
项目配套华为云 Terraform / KooCLI 基础设施声明模板（涵盖 VPC、安全组隔离的 ECS、RDS PostgreSQL 16、DCS Redis 6.0 与私有 OBS 桶），部署前请先配置华为云凭据：
```bash
# 参考 .env.example 配置云端环境变量（切勿将真实密钥或 .env 提交到仓库）
npm run migrate:tryon
```
已于华为云贵阳一（`cn-southwest-2`）完成 ECS + RDS（TLSv1.3）+ OBS + MaaS + 公网 EIP 全栈端到端实测（公网高精出图 `17.84s`）。

### 构建 Android 混合安装包（APK）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "native\tryon-probe\build.ps1" -OutputDir "build\daleme-app"
```
生成的 APK 通过 `apksigner` v2/v3 签名与 `zipalign` 校验，App 顶部支持一键切换「华为云公网地址 / 局域网地址 / USB `127.0.0.1:3000`」。

---

## 大赛配套材料索引

- 1080p 60fps 全功能实战演示视频（1 分 45 秒 · 9 大章节）：[docs/competition/daleme-demo-1080p60.mp4](./docs/competition/daleme-demo-1080p60.mp4)
- 初赛作品信息收集表（Word 可直接打开打印）：[docs/competition/作品信息收集表-初赛草稿.doc](./docs/competition/作品信息收集表-初赛草稿.doc)
- 初赛作品信息收集表（Markdown 源文件）：[docs/competition/作品信息收集表-初赛草稿.md](./docs/competition/作品信息收集表-初赛草稿.md)
- 11 页独立路演 PPT（离线浏览器直接打开，支持导出 16:9 PDF）：[docs/competition/daleme-ppt.html](./docs/competition/daleme-ppt.html)
- 华为云全栈技术架构图：[docs/competition/architecture.png](./docs/competition/architecture.png)

---

## 开源许可证

本项目基于 **[MIT License](./LICENSE)** 开源。
