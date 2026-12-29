<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>网页里的跨页 <code>Ctrl+F</code> + 站内批量扫页 + PDF/Office 附件搜正文 —— 48 MB 全内置，100% 本地 WebGPU AI 驱动（支持登录态内网与 AI Agent MCP）</strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="https://github.com/The-Tree-Diagram-designer/turn-the-page/releases">下载 48 MB 离线整包</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">开源权重 (HF)</a> ·
  <a href="PRIVACY.md">隐私声明</a> ·
  <a href="LICENSE">Apache-2.0 协议</a>
</p>

> **公开预览版 (`v0.7.0`，内置引擎 V3.4)**：这是我的第一个公开产品！把蒸馏后的 4 层多语言神经排序模型、V3.4 非线性融合打分器、FP32 学习式调度器和本地 PDF/Office 解析器全部装进了 **一个 48.3 MB 的离线 Chrome 插件包**——**装上即用，无需首次下载模型、无需翻墙、无需 API Key、不上传任何网页隐私**。遇到搜不到的网页欢迎直接提 Issue 拍砖！

---

## 为什么做 Turn the Page？

- **浏览器自带的 `Ctrl+F` 只能搜当前这一页**；
- **Google 搜不到登录后才能看的网站**（Canvas 教务网、公司内网 Redmine / Wiki.js / Jira / Confluence、课程面板）；
- **很多网站根本没搜索、站内搜索残废，或者关键信息藏在链接里的 PDF / Word / PPT / Excel 附件中**；
- **AI Agent 查文档时，靠“截屏→点链接→再截屏”既慢又撑爆上下文**。

**Turn the Page** 从你当前打开的标签页出发，在 Chrome 侧边栏里直接把“智能跨页搜 + 批量扫站 + 附件正文检索”三合一，全部在你的本地浏览器完成。

---

## 核心特性 (`v0.7.0`)

- **48.3 MB 完整内置，零联网下载**：模型权重直接打包在插件内部，安装后断网也能立刻开搜，彻底告别首次下载卡顿和镜像源问题。
- **侧边栏三大模式一键切换**：
  1. **智能搜索**：基于 4 层蒸馏 `mmBERT-small`（FP16）+ V3.4 非线性打分器 + FP32 调度器，顺着链接自动深挖并实时刷新排名；自动按课程/栏目生成可折叠气泡筛选条。
  2. **批量扫描 (`Site-Grep`)**：在当前路径范围内并发扫描最多 500 页进纯内存会话缓存（上限 32 MiB，不落盘），支持毫秒级字面与正则秒搜。
  3. **搜文件（PDF / Office 附件穿透）**：在独立 Worker 内本地解析网页链接指向的 **PDF、DOCX、PPTX、XLSX** 正文，精准返回页码 / 幻灯片编号 / 工作表单元格坐标。
- **普通轻薄本也能丝滑跑**：
  - Mac Apple Silicon WebGPU 仅 **`11.1 ms/批`**（比 22 层大版快 **13 倍**）；
  - **2020 年 AMD Ryzen 5 4500U 核显轻薄本（无独显）**实测 **`72 ms/批`**（比上代 V3.3 引擎快 **20.4 倍**），无需开启低配模式即可 5 秒直出结果；
  - 彻底关掉显卡走纯 CPU WASM 也可在 2 跳浅站正常使用（比大版快 14.5 倍）。
- **原生支持 10 国语言 & 登录态内网**：复用浏览器当前登录态（可在设置一键关闭），严格校验同源与路径跳转边界，防止跨站泄露凭证。
- **内置 MCP 接口给 AI Agent 用**：支持多跳智能搜（`pgs_search` / `pgs_expand_search` / `pgs_read_page` / `pgs_get_results`）以及批扫与附件正文检索（`pgs_scan_site` / `pgs_grep_cache` / `pgs_read_cached` / `pgs_site_status` / `pgs_stop_site_scan` / `pgs_clear_site_cache`）。

---

## 真机与 AI Agent 实测数据（`v0.7.0` / 引擎 V3.4，共 310 题大样本）

### 1. 浏览器侧边栏三模式实测（真实 Chromium WebGPU）

| 版本与设备 | 整包 ZIP | 速度 | 真实测试集 | 成绩 | 说明 |
|---|---:|---:|---|---:|---|
| **Turn the Page (`v0.7.0` 旗舰版)** — Mac Apple Silicon | **48.3 MB** | **11.1 ms** (`b4×256`) | **内网企业系统**（Redmine + Wiki.js，**96 题**严格 5 秒） | **Top-10 90.6% (87/96)** · **Top-5 86.5% (83/96)** | 0 超时、0 报错，5 秒翻 92.4 页（Wiki.js 42/48、Redmine 45/48） |
| **Turn the Page (`v0.7.0` 旗舰版)** — Mac Apple Silicon | **48.3 MB** | **11.1 ms** (`b4×256`) | **公网真实网站**（26 站 × 4，**104 题**严格 5 秒） | **76.0% (79/104)** · 常规文档 **81.5% (75/92)** · 中文 **100% (8/8)** | 70/79 命中直冲第 1 名，0 报错；深层市政站 15 秒升至 **83.3%** |
| **Turn the Page (`v0.7.0` 旗舰版)** — Mac Apple Silicon | **48.3 MB** | **1～2 ms 查词** | **批量扫描（25）+ PDF/Office 穿透（25）**（**50 题**，2～6 跳） | **100% (50/50)** | 224 页 6 跳 1.2～1.5s 扫完；60 页 PDF 第 54 页、乱序 PPT、中文 Excel 全中；**6/6 恶意诱饵全拦截** |
| **Turn the Page (`v0.7.0` 旗舰版)** — 2020 AMD 4500U 核显本（无独显） | **48.3 MB** | **72 ms** (`b8×64`) | **10 个公网文档站**（默认普通模式，免低配开关） | **5秒 4/10（全第1）** · **15秒 8/10（全第1）** | 冷启动 **2.7～3.2s**；比 V3.3 引擎快 **20.4×**（V3.3 5秒卡死 0/10） |
| **Turn the Page (`v0.7.0` 旗舰版)** — 纯 CPU WASM（关闭显卡） | **48.3 MB** | 305 ms (`b4×256`) | **Redmine 2 跳中文站**（48 题严格 5 秒） | **70.8% (34/48)** · Top-1 **41.7%** | 没显卡也能在 2 跳浅站直接用 |
| **Turn the Page Max (`v0.7.0` 可选高配版)** — Mac Apple Silicon | 282.0 MB | 144 ms (`b4×256`) | **内网企业系统**（96 题严格 5 秒） | **86.5% (83/96)** · Top-1 **52.1% (50/96)** | 22 层 `mmBERT-base`，适合高配显卡追求浅站极限 Top-1 |

### 2. AI Agent 接入对比：Turn the Page `v0.7.0` MCP vs 微软 `@playwright/mcp`

#### A. 未见过的多深度门户 + 跨页批量汇总 + PDF/Office 附件穿透（**30 题**：多跳 10 + 批扫 10 + 附件 10，2～6 跳）

| Agent 模型底座 | 引擎 | **通过率** | **平均耗时** | **平均工具调用** | **平均上下文 / Prompt Token** | 分项亮点与费用 |
|---|---|---:|---:|---:|---:|---|
| **Claude Code（DeepSeek API）** | 微软 `@playwright/mcp` | 86.7% (26/30，4 超时) | 68.9 s | 31.4 次 | 60.0 万 *(完成题 69.2 万)* | $0.819 DeepSeek（Sonnet-4 折算 $10.86） |
| | **🏆 Turn the Page `v0.7.0` (48 MB)** | **100.0% (30/30，0 超时)** | **30.9 s（快 2.23×）** | **18.6 次（少 41%）** | **26.8 万（省 55%～61%）** | **$0.489（省 40%）** · 三类与 Easy/Med/Hard 三档全胜 |
| **100% 本地 `Qwen4-35B-A3B`（慷慨 32K 上下文，$0 API）** | 微软 `@playwright/mcp` | 50.0% (15/30) | 64.9 s | 12.4 次 | 5.03 万 | 多跳 10/10 · **批扫 2/10 (20%)** · **附件 3/10 (30%)** · **Hard 3/9 (33%)** |
| | **🏆 Turn the Page `v0.7.0` (48 MB)** | **93.3% (28/30，+43.3 pp!)** | **49.9 s（快 23%）** | **3.9 次（少 3.2×）** | **1.61 万（省 68.1%！）** | 多跳 10/10 · **批扫 10/10 (100%)** · **附件 8/10 (80%)** · **Hard 8/9 (89%)** |

#### B. 公开技术文档站多跳对比（20 题）

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP 对比图">
</p>

- **Claude Code（DeepSeek API）**：累计上下文 **省 54%**（`17.45 万 → 8.07 万`）、轮数 **减半**（`11.0 → 5.5`）、工具调用 **少 55%**、中位耗时 **快 28%**、API 成本 **省 29%～48%**（均 20/20 通过）。
- 全部原始任务与逐题 JSON 数据均公开在 [`benchmarks/`](benchmarks/)，欢迎复现。

---

## 安装方式

1. 前往 [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) 下载 **`turn-the-page-v0.7.0.zip`（48.3 MB 全内置版）**并解压 *(高配显卡极客也可选下 282 MB 的 `turn-the-page-max-v0.7.0.zip`)*；
2. 打开 `chrome://extensions`，开启右上角 **开发者模式**；
3. 点击 **加载已解压的扩展程序**，选择解压后的目录；
4. 把太阳翻页书图标固定到工具栏，在任意网页点开即可直接开搜，无需任何额外下载！

*(Chrome 应用商店准备上架中。MCP 接入说明见 [`mcp/README.md`](mcp/README.md)。)*

---

## 开源协议与隐私

源码与模型权重均采用 **Apache License 2.0** 协议开源，详见 [`LICENSE`](LICENSE)；完整权限与零数据收集声明见 [`PRIVACY.md`](PRIVACY.md)。
