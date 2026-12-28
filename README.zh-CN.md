<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>网页里的跨页 <code>Ctrl+F</code> —— 100% 浏览器本地 WebGPU AI 驱动（支持登录态内网，内置 AI Agent MCP 接口）</strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">Hugging Face 模型权重 (425 MB)</a> ·
  <a href="PRIVACY.md">隐私声明</a> ·
  <a href="LICENSE">Apache-2.0 协议</a>
</p>

> **实验版 (`v3.3-beta`)**：这是我的第一个公开发布作品！它把一套多跳图谱搜索模型直接塞进了 Chrome 侧边栏，**全部在本地显卡（WebGPU）推理，不上传任何网页内容或隐私**。遇到搜不到的网页欢迎直接提 Issue 反馈！

---

## 为什么做 Turn the Page？

- **浏览器自带的 `Ctrl+F` 只能搜当前这一页**；
- **Google 搜不到登录后才能看的网站**（Canvas 教务网、公司内网 Wiki / Redmine / Jira、课程面板、私有文档）；
- **很多网站的站内搜索要么没有、要么极难用**；
- **AI Agent 浏览网页时，靠“截屏→点链接→再截屏”又慢又费 Token**。

**Turn the Page** 从你当前打开的网页出发，利用本地 AI 模型顺着链接自动翻页、实时在侧边栏刷出最匹配的深层页面，找到就点进去，完全不用离开当前窗口。

---

## 核心特性

- **100% 本地 WebGPU 推理**：不需 API Key、不经云端服务器、不上传浏览记录与页面正文。
- **支持登录态门户**：复用你浏览器当前登录态（可在设置中一键关闭），直接跨页搜 Canvas、Redmine、Wiki.js 等需要登录的系统。
- **持续深入 + 实时刷新**：默认打开即持续顺着链接深挖并实时刷新排名；中途改词秒切任务，关闭侧边栏瞬间停干净。
- **轻量安装（~13.4 MB）+ 首次自动缓存模型**：插件本体轻巧，首次搜索自动从 [Hugging Face](https://huggingface.co/The-Tree-Diagram-designer/turn-the-page) 拉取经 SHA-256 校验的 425 MB 模型并缓存在浏览器本地，之后断网也能直接跑（设置里可随时一键清缓存）。
- **照顾老电脑**：
  - 设置内置可选**「低配加速模式」**（普通核显本自动轻提示，由用户自行决定是否开启），2020 年 AMD 核显轻薄本 15 秒实测命中率可从 60% 提升到 80%；
  - 无 WebGPU 的超老电脑会自动跳过模型下载（0 字节流量浪费），切换为轻量规则模式秒出结果。
- **内置 MCP 工具给 AI Agent 用**：提供 `pgs_search` / `pgs_expand_search` / `pgs_read_page` / `pgs_get_results`，让 Claude Code、Cursor、Antigravity 等 Agent 5 秒定位深层页面并提取正文。

---

## 真机与 AI Agent MCP 实测数据（`v3.3-beta`）

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP 对比图">
</p>

### 1. 浏览器侧边栏搜索（真实 Chromium WebGPU）

| 测试场景 | 测试环境 | Top-10 命中率 | 说明 |
|---|---|---:|---|
| **内网企业系统**（Redmine + Wiki.js，96 题） | Mac Apple Silicon，严格 5 秒 | **86.5%（83/96）** | 0 超时、0 报错，平均 **1.73 秒**出首个正确结果 |
| **公网日常文档站**（26 个真实网站，104 题） | Mac Apple Silicon，5 秒 | **79.8%（83/104）** | 0 外语漂移、0 登录页污染 |
| **普通 Windows 核显本**（Ryzen 5 4500U，10 站） | 15 秒 + 低配加速模式 | **80.0%（8/10）** | 425 MB 半精度模型，0 报错 |

### 2. AI Agent 接入对比：Turn the Page MCP vs 微软官方 `@playwright/mcp`（20 道公开多跳题）

- **真实 Claude Code（DeepSeek API）**：平均累计上下文体积 **减少 54%**（`17.45 万 → 8.07 万` Token/题）、对话轮数 **减半**（`11.0 → 5.5` 轮）、工具调用 **减少 55%**、中位耗时 **快 28%**（`16.8s → 12.1s`）、API 成本 **省 29%～48%**（两组均为 20/20 通过）。
- **100% 本地 `Qwen4-35B-A3B`（零云端 API，实测 8K 与 32K 双档位）**：
  - **8K 上下文**：通过率 **95%（19/20）vs 85%（17/20）**，**0 次溢出崩溃**（Playwright 在 Cloudflare 和 TypeScript 文档页两次爆 8K 崩溃）；
  - **32K 上下文**：通过率 **19/20 vs 20/20**，工具调用少 **26%**（`3.5 vs 4.7` 次）；但在 24GB 统一内存 Mac 上 27GB 本地模型与 Chrome WebGPU 争抢同一块 GPU，Playwright 平均耗时更短（`28.0s vs 41.8s`）。
- 全部 20 题定义与逐题原始 JSON 结果公开在 [`benchmarks/`](benchmarks/)，欢迎复现。

---

## 安装方式

1. 前往 [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) 下载 `turn-the-page-v3.3-beta-shell.zip` 并解压（或直接克隆本仓库使用 `extension/` 目录）；
2. 在 Chrome 地址栏打开 `chrome://extensions`，开启右上角 **开发者模式**；
3. 点击 **加载已解压的扩展程序**，选择解压后的目录；
4. 把右上角的太阳翻页书图标固定到工具栏，在任意网页点开即可开始跨页搜索！

*(Chrome 应用商店审核中，过审后将支持一键安装。MCP 接入说明见 [`mcp/README.md`](mcp/README.md)。)*

---

## 开源协议

源码与模型权重均采用 **Apache License 2.0** 协议开源，详见 [`LICENSE`](LICENSE)；隐私政策见 [`PRIVACY.md`](PRIVACY.md)。
