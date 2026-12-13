# 搭了么　AI 购前决策助手

第十一届华为 ICT 大赛中国创新赛，赛题 1。用户在电商平台看到喜欢的衣服后，先预览上身效果，再核对场合和商品资料，最后用自己的衣橱检查能搭出几套。

**明天要见客户，这件深棕色工装夹克值得买吗？** 客户允许商务休闲时，夹克可以进入备选。客户要求成套西装时，即使外观复审看好深棕色，也建议换款。

[离线交互样例](docs/competition/一件夹克的购买决定.html)　[1080p60 演示视频](docs/competition/daleme-demo-1080p60.mp4)　[15 页详细路演 PPT](docs/competition/搭了么-初赛路演.pptx)　[官方模板 Word 终版](docs/competition/【赛题1-模板1】创新赛-作品信息收集表-搭了么（终版）.docx)　[评测与云端证据](docs/competition/验证说明.md)

下载 HTML 后可直接双击。样例回放历史试穿图和点评。切换场合或勾选旧衣会调用与试穿台相同的决策规则，无需联网。

## 三个购买问题

1. **穿起来怎么看？** Web 或 Android 采集商品图，选择模特或本人照片，比较款色和连续叠穿效果。MaaS 只评价生成图中的外观。没有有效回复时不打分、不选色。
2. **符合必备条件吗？** 买前点评先定位商品，再核对商家标注，检查图片与场景知识引用。试穿台由用户确认条件，资料不足时提示询问商家，确认冲突时优先建议暂不购买。
3. **能和哪些旧衣搭？** 对搭配中的原有衣物编号取并集，查看不同组合，按品类、颜色与款型提示潜在重复。穿着成本为假设估算，衣长参考仅用于站立全身上衣预览。

| 原图 | 换羽绒服 | 再换工装裤 |
|---|---|---|
| <img src="docs/competition/img/man-orig.jpg" width="210"> | <img src="docs/competition/img/man-puffer.png" width="210"> | <img src="docs/competition/img/man-layered.png" width="210"> |

## 已验证的范围

| 证据 | 结果 | 限制 |
|---|---|---|
| [12 次试穿](docs/competition/evidence/tryon-stress.json) | 12 次返回图片，平均 16.72 秒 | 单次任务计时，未评定实物还原率 |
| [旧版](docs/competition/evidence/baseline.json)与[新版点评](docs/competition/evidence/benchmark-v6.json) | 首次结构校验从 2/8 到 8/8，新版未触发修复 | 4 组图片各测 2 个条件。直接聊天首要判断同为 8/8 |
| [100 题三组对照（v5 → v6）](docs/competition/evidence/purchase-comparison.json) | 20 图 × 5 维共 100 题：由 [v5](docs/competition/evidence/purchase-comparison-v5.json) 90/100（10% 未完成）升至 **v6 100/100**（开发集 80/80、留出集 20/20，0 未完成、0 误判、0 负例错收）；对照 `direct` 88/100、`prompt` 78/100 | 合成商家资料与预设题型；严格校验零放宽；workflow 平均 2.00 次 / 5.91 秒（direct 3.22 秒） |
| [36 题独立验证集](docs/competition/evidence/independent-validation.json) | 12 张未见平铺/全身模特图 × 3 维：`direct` 34/36、`prompt` 29/36（1 次负例错收）、**workflow (v6) 36/36**（0 未完成、0 误判、0 负例错收） | 实验构造条件；平均 2.00 次 / 5.66 秒 |
| [衣橱接口复算](docs/competition/evidence/wardrobe.json) | 5 件旧衣参与 3 套搭配 | 以 299 元、20 次估算为每次 14.95 元 |
| [云端记录](docs/competition/evidence/cloud.json) | 贵阳一 ECS 到 RDS 协商 TLS 1.3，OBS 内网访问及写入通过 | 历史探测，当前服务状态需另查 |

项目使用 Node.js、华为云 MaaS 和可替换的试穿推理接口。RDS、OBS 用于可选双款色对比服务。Redis 有可选配置和本地测试。现有 FASHN 本机验证记录不能证明 ModelArts 托管实例已开通。

![系统架构](docs/competition/architecture.png)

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
- **10 页离线路演**：`http://localhost:3000/pitch/index.html`

### 3. 启动 FASHN VTON v1.5 推理服务（ModelArts 协议兼容）
```bash
python scripts/fashn-tryon-server.py --host 127.0.0.1 --port 8188 --steps 30
# 然后设置 MODELARTS_TRYON_URL=http://127.0.0.1:8188/v1/tryon 并启动 npm start
```

### 4. 运行自动化测试套件
```bash
npm test
npm run benchmark:plan
npm run benchmark:independent
node scripts/build-purchase-demo.mjs
```

---

## 运行和部署

首次运行可先用空密钥启动，访问 `/pitch/case.html` 和 `/#/eval`。云端复审需要 MaaS 配置，生成新图还需可用的推理服务。执行 `npm run benchmark:plan` 只校验实验输入。线上实验须另行指定参数并会消耗配额。

本地的 auto-deploy Skill 与 Terraform 工作目录不随仓库发布。使用赛事账号按授权配置 ECS、RDS、私有 OBS 和可选 DCS，连接参数见 [.env.example](.env.example)。先验明目标数据库，再运行 `npm run migrate:tryon` 初始化双款色表。生产环境需另行配置 HTTPS、登录和照片访问隔离。演示服务应使用授权样图。

### 构建 Android 混合安装包（APK v1.6 · 建筑黑白极简统一版）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "native\tryon-probe\build.ps1" -OutputDir "build\daleme-app"
```
生成的 APK（v1.6）通过 `apksigner` v2/v3 签名与 `zipalign` 校验，与 Web 端统一为 **方案 A 建筑黑白极简（纯白/极黑/原生微动效）**，支持 **淘宝内悬浮弹窗试穿**（免 `UsageStats` 权限阻塞，点击右侧曜石黑「搭」悬浮球或「抓图」即可直接在淘宝商品页上方弹出可交互 AI 试穿窗并自动轮换写入款 A / 款 B，全程不跳出淘宝），同时支持断网自动降级本地对比模式与端侧 LiteRT MoveNet 骨骼实时 AR 试穿。

---

## 初赛材料

[官方模板 Word 终版](docs/competition/【赛题1-模板1】创新赛-作品信息收集表-搭了么（终版）.docx)　[15 页详细路演 PPT](docs/competition/搭了么-初赛路演.pptx)　[逐页答辩讲稿](docs/competition/路演讲稿.md)　[离线交互样例](docs/competition/一件夹克的购买决定.html)　[用户对照试验工具](docs/competition/用户对照试验.html)

提交前请核对组委会模板、队伍资料及图像使用授权。旧版视频保留作研发记录，演示以新版为准。

## 开源许可证

项目代码使用 [MIT License](LICENSE)。模型、商品图片和人物素材的使用范围以各自授权为准。
