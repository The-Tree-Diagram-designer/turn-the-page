<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>网页里的跨页 <code>Ctrl+F</code> + 站内批量扫页 + PDF/Office 附件搜正文 —— 48.26 MiB 全内置，100% 本地 WebGPU AI 驱动（支持登录态内网与 AI Agent MCP）</strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="https://github.com/The-Tree-Diagram-designer/turn-the-page/releases">下载 48.26 MiB 离线整包</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">开源权重 (HF)</a> ·
  <a href="PRIVACY.md">隐私声明</a> ·
  <a href="LICENSE">Apache-2.0 协议</a>
</p>

> **公开预览版 (`v0.7.0`，内置引擎 V3.4)**：这是我的第一个公开产品！把 4 层多语言神经排序模型（`Lite v2.1`）、V3.4 非线性融合打分器、FP32 学习式调度器和本地 PDF/Office 解析器全部装进了 **一个 48.26 MiB 的离线 Chrome 插件包**——**装上即用，全模式零外部模型下载、无需 API Key、不上传任何网页隐私**。遇到搜不到的网页欢迎直接提 Issue 拍砖！

---

## 为什么做 Turn the Page？

- **浏览器自带的 `Ctrl+F` 只能搜当前这一页**；
- **Google 搜不到登录后才能看的网站**（Canvas 教务网、公司内网 Redmine / Wiki.js / Jira / Confluence、课程面板）；
- **很多网站根本没搜索、站内搜索残废，或者关键信息藏在链接里的 PDF / Word / PPT / Excel 附件中**；
- **AI Agent 查文档时，靠“截屏→点链接→再截屏”既慢又撑爆上下文**。

**Turn the Page** 从你当前打开的标签页出发，在 Chrome 侧边栏里把“智能跨页搜 + 批量扫站 + 附件正文检索”三合一，全部在本地浏览器完成，且默认不把你的原始查询词提交给目标网站的站内搜索表单。

---

## 核心特性 (`v0.7.0`)

- **48.26 MiB 完整内置，全模式零外部模型下载**：ONNX 权重与 WASM 运行时直接打包在正式 Release ZIP 内，智能搜索、MCP 逐轮模式、批量扫描、附件检索及无显卡轻量降级模式均不向任何外部模型源发请求。
- **侧边栏三大模式一键切换**：
  1. **智能搜索**：基于 4 层蒸馏 `Lite v2.1`（FP16）+ V3.4 非线性打分器 + FP32 调度器，顺着链接深挖并实时刷新严格单调的排名；自动按课程/栏目生成支持真多选的可折叠气泡筛选条。侧边栏默认持续模式单轮上限 240 页 / 80 MiB，可随时点「继续深入」。
  2. **批量扫描 (`Site-Grep`)**：在当前路径范围内并发扫描最多 500 页进纯内存会话缓存（容量上限 32 MiB，不落盘），支持毫秒级字面与正则检索。
  3. **搜文件（PDF / Office 附件穿透）**：在独立 Worker 内本地解析网页链接指向的 **PDF、DOCX、PPTX、XLSX** 正文，精准返回页码 / 幻灯片编号 / 工作表单元格坐标。
- **快速本地 WebGPU 与离线轻量降级**：
  - Mac Apple Silicon WebGPU 实测 **`10.9 ms/批`**（`b4×256` 中位，比 22 层大版快约 **13 倍**）；
  - 当设备无可用 WebGPU 时，正式包保持 100% 离线并自动回退到本地轻量规则搜索（不触发外部模型下载）。
- **严格同源登录态边界 & 10 国语言**：默认仅对当前精确起始源发送登录态（可在设置关闭），并开启只读 `webRequest` 逐跳重定向检查，防止跨源 301/302 泄露凭证。界面支持中/繁/英/日/韩/西/法/德/葡/俄 10 种语言。
- **内置 MCP 接口给 AI Agent 用**：支持多跳智能搜（`pgs_search` / `pgs_expand_search` / `pgs_read_page` / `pgs_get_results`）以及批扫与附件正文检索（`pgs_scan_site` / `pgs_grep_cache` / `pgs_read_cached` / `pgs_site_status` / `pgs_stop_site_scan` / `pgs_clear_site_cache`），并对 `tabId`/URL 做严格归属校验。

---

## 真机与 AI Agent 实测数据（`v0.7.0` / 引擎 V3.4）

### 1. 同包冻结实测（旗舰包 `turn-the-page-v0.7.0.zip`，SHA `e059195b...` / 引擎基线 `dba7765b...`，Mac Apple Silicon 真实 Chromium WebGPU）

以下三项均直接运行于同一份冻结旗舰包（`48.26 MiB`，编码器 `b4×256` 中位 **`10.9 ms`**），通过扩展后台 / Native Messaging 入口实测：

| 测试集 | 入口与预算 | 严格按时成绩（墙钟 `≤ 5000 ms`） | 总返回成绩 | 实测明细 |
|---|---|---:|---:|---|
| **内网企业系统**（Redmine + Wiki.js，**96 题**，2～3 跳） | Native Messaging，严格 5 秒 | **Top-10 80.2% (77/96)** · **Top-5 75.0% (72/96)** · Top-1 **31.3% (30/96)** | 同左（**0 超时**，0 报错） | 平均 `4.75s`、`83.9` 页/题（Redmine `38/48`，Wiki.js `39/48`） |
| **公网真实网站**（26 站 × 4，**104 题**） | 扩展后台 `search`，5 秒预算 | **Top-10 62.5% (65/104)** · **Top-5 60.6% (63/104)** · Top-1 **46.2% (48/104)** | **Top-10 80.8% (84/104)** · **Top-5 78.8% (82/104)** · Top-1 **61.5% (64/104)** | 中位 `4.85s`、P95 `6.94s`、`28` 题超时（主要为超大云/K8s 文档页）、`0` 报错；中文文档按时 **100% (8/8)**、CLI 按时 **81.3% (13/16)** |
| **批量扫描（25）+ PDF/Office 穿透（25）**（**50 题**，2～6 跳） | 扩展后台 `scan_site` + `grep_cache` | **100% (50/50)** | **100% (50/50)** | 共索引 `235` 条（`223` HTML + `12` 附件），**6/6** 恶意/损坏诱饵全跳过；缓存查词中位 `2 ms`（批扫）/ `1 ms`（附件），复查新增请求 `0` |

*（可选重型版 `turn-the-page-max-v0.7.0.zip`，`282.05 MiB`，22 层 `mmBERT-base`：历史 96 题内网 WebGPU 参考成绩为 Top-10 `86.5%` / Top-1 `52.1%`、`144 ms/批`，适合高配显卡追求浅站极限 Top-1。）*

### 2. AI Agent 接入对比（冻结前 V3.4 引擎参考：Turn the Page MCP vs 微软 `@playwright/mcp`）

#### A. 未见过的多深度门户 + 跨页批量汇总 + PDF/Office 附件穿透（**30 题**：多跳 10 + 批扫 10 + 附件 10，2～6 跳）

| Agent 模型底座 | 引擎 | **通过率** | **平均耗时** | **平均工具调用** | **平均上下文 / Prompt Token** | 分项亮点与费用 |
|---|---|---:|---:|---:|---:|---|
| **Claude Code（DeepSeek API）** | 微软 `@playwright/mcp` | 86.7% (26/30，4 超时) | 68.9 s | 31.4 次 | 60.0 万 *(完成题 69.2 万)* | $0.819 DeepSeek（Sonnet-4 折算 $10.86） |
| | **🏆 Turn the Page `v0.7.0` (48 MiB)** | **100.0% (30/30，0 超时)** | **30.9 s（快 2.23×）** | **18.6 次（少 41%）** | **26.8 万（省 55%～61%）** | **$0.489（省 40%）** · 三类与 Easy/Med/Hard 三档全胜 |
| **100% 本地 `Qwen4-35B-A3B`（32K 上下文，$0 API）** | 微软 `@playwright/mcp` | 50.0% (15/30) | 64.9 s | 12.4 次 | 5.03 万 | 多跳 10/10 · **批扫 2/10 (20%)** · **附件 3/10 (30%)** · **Hard 3/9 (33%)** |
| | **🏆 Turn the Page `v0.7.0` (48 MiB)** | **93.3% (28/30，+43.3 pp!)** | **49.9 s（快 23%）** | **3.9 次（少 3.2×）** | **1.61 万（省 68.1%！）** | 多跳 10/10 · **批扫 10/10 (100%)** · **附件 8/10 (80%)** · **Hard 8/9 (89%)** |

#### B. 公开技术文档站多跳对比（20 题，V3.3 基线）

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP 对比图">
</p>

- **Claude Code（DeepSeek API）**：累计上下文 **省 54%**（`17.45 万 → 8.07 万`）、轮数 **减半**（`11.0 → 5.5`）、工具调用 **少 55%**、中位耗时 **快 28%**、API 成本 **省 29%～48%**（均 20/20 通过）。
- 全部原始任务与逐题 JSON 数据均公开在 [`benchmarks/`](benchmarks/)，欢迎复现。

---

## 安装方式

1. 前往 [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) 下载 **`turn-the-page-v0.7.0.zip`（48.26 MiB 全内置版）**并解压到独立子文件夹 *(高配显卡极客也可选下 282.05 MiB 的 `turn-the-page-max-v0.7.0.zip`)*；
2. 打开 `chrome://extensions`，开启右上角 **开发者模式**；
3. 点击 **加载已解压的扩展程序**，选择解压后的目录；
4. 把太阳翻页书图标固定到工具栏，在任意网页点开即可直接开搜，无需任何额外下载！

*（说明：本 Git 仓库仅托管可审计源码与 SHA-256 权重清单，不包含大型 ONNX 权重与 WASM 二进制文件；普通用户请直接安装上述预构建 Release ZIP。MCP 接入说明见 [`mcp/README.md`](mcp/README.md)。）*

---

## 开源协议与隐私

源码与模型权重均采用 **Apache License 2.0** 协议开源，详见 [`LICENSE`](LICENSE)；完整权限、跨源边界与本地 IndexedDB 保留策略见 [`PRIVACY.md`](PRIVACY.md)。
