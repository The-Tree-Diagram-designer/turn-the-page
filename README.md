<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>Cross-page <code>Ctrl+F</code> powered by local WebGPU AI — right inside your Chrome Side Panel (plus an MCP server for AI agents).</strong>
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">Hugging Face Model (425 MB)</a> ·
  <a href="PRIVACY.md">Privacy Policy</a> ·
  <a href="LICENSE">Apache-2.0 License</a>
</p>

> **Experimental Beta (`v3.3-beta`)** — Turn the Page is my first publicly released product! It runs a custom multi-hop search ranker + learned crawl scheduler **100% locally in your browser via WebGPU**. Expect rough edges on exotic SPAs, and please open an issue whenever it misses something you looked for.

---

## Why Turn the Page?

- **`Ctrl+F` only searches the current page.**
- **Google cannot see behind logins** (Canvas LMS, internal wikis, Redmine/Jira, private dashboards, course portals).
- **Site search bars are often missing, broken, or buried.**
- **Browser AI agents waste minutes and tokens** in click → screenshot → click loops just to find one doc page.

**Turn the Page** starts from your open tab, follows links outward using a local neural ranker and learned scheduler, and streams the best matching pages live in Chrome's Side Panel — **without uploading your browsing history or page contents to any server**.

---

## Key Features

- **100% Local WebGPU Inference**: All semantic ranking and link-graph scheduling runs on your own GPU inside Chrome. Zero cloud API keys, zero telemetry, zero page content uploads.
- **Works on Logged-in & Private Portals**: Reuses your active browser session (toggleable in Settings) to search Canvas, Redmine, Wiki.js, Confluence, and internal docs.
- **Continuous Live-Refresh Side Panel**: Results stream in real time as it digs deeper; editing your query cancels stale work immediately, and closing the panel stops all requests cleanly.
- **Lightweight ~13.4 MB Extension + Auto-Cached Weights**: Downloads the verified 425 MB FP16+INT8 model once from [Hugging Face](https://huggingface.co/The-Tree-Diagram-designer/turn-the-page) (with SHA-256 verification) into browser Cache Storage for offline reuse.
- **Low-Spec Friendly & No-WebGPU Fallback**:
  - Includes an optional **Low-Spec Mode** toggle in Settings (and a gentle hint if a slow integrated GPU is detected) that boosts 2020-era Windows ultrabooks from 60% → 80% recall.
  - On older machines without WebGPU, it skips the model download completely (0 bytes downloaded) and automatically falls back to fast rule-based link search.
- **Built-in MCP Server for AI Agents**: Exposes `pgs_search`, `pgs_expand_search`, `pgs_read_page`, and `pgs_get_results` over Chrome Native Messaging so coding agents (Claude Code, Cursor, Antigravity, etc.) can search multi-hop sites in 5-second bounded rounds instead of slow screenshot loops.

---

## Real-Browser & MCP Agent Benchmarks (`v3.3-beta`)

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP Benchmark">
</p>

### 1. Human Browser Search (Real Chromium WebGPU)

| Benchmark | Setup | Top-10 Recall | Notes |
|---|---|---:|---|
| **Private Enterprise Portals** (Redmine + Wiki.js, 96 tasks) | Mac Apple Silicon, 5s strict | **86.5% (83/96)** | 0 overtime, 0 errors, avg first hit **1.73s** |
| **Everyday Public Sites** (26 sites × 4, 104 tasks) | Mac Apple Silicon, 5s | **79.8% (83/104)** | 0 locale drift, 0 login pollution |
| **Low-Spec Windows Laptop** (Ryzen 5 4500U iGPU, 10 sites) | 15s + Low-Spec Mode | **80.0% (8/10)** | 425 MB FP16+INT8 weights, 0 errors |

### 2. AI Agent MCP: Turn the Page vs Microsoft `@playwright/mcp` (20 Public Multi-Hop Tasks)

- **Claude Code (DeepSeek API)**: **-54% less cumulative context bloat** (`174.5k → 80.7k` tokens/task), **2.0× fewer LLM turns** (`11.0 → 5.5`), **-55% fewer tool calls**, **-28% faster median** (`16.8s → 12.1s`), and **-29% to -48% lower API cost** (both 20/20 verified pass).
- **100% Local `Qwen4-35B-A3B` ($0 cloud API, tested at both 8K & 32K ctx)**:
  - At **8K ctx**: **95% (19/20) vs 85% (17/20)** with **0 context crashes** (Playwright overflowed 8K twice on Cloudflare & TypeScript docs);
  - At **32K ctx**: **19/20 vs 20/20** with **-26% fewer tool calls** (`3.5 vs 4.7`); Playwright was faster on average when 27 GB GGUF + Chrome WebGPU contended on 24 GB unified memory.
- Full task list & raw per-task JSON results: [`benchmarks/`](benchmarks/).

---

## Installation

### Option 1: Load Unpacked (Chrome / Edge / Chromium)
1. Download `turn-the-page-v3.3-beta-shell.zip` from [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) (or clone this repo and use the `extension/` folder).
2. Unzip it and open `chrome://extensions`.
3. Enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder.
4. Pin **Turn the Page** to your toolbar, open any webpage, click the icon, and type your query.
   - On your first search, it downloads the 425 MB model from Hugging Face into local browser cache (takes ~10–30s on broadband, verified via SHA-256).

*(Chrome Web Store listing coming soon!)*

### Option 2: Connect the MCP Server for AI Agents
See [`mcp/README.md`](mcp/README.md) for setting up Chrome Native Messaging and wiring `mcp/mcp-server.mjs` into your MCP client.

---

## Privacy

- **Zero data collection**: Turn the Page has no analytics, no accounts, and no backend servers.
- **Only one external network call**: On first run (for the lightweight shell build), it fetches the static read-only model files from Hugging Face (or GitHub Releases mirror) and verifies every file's SHA-256 hash before caching locally.
- See [`PRIVACY.md`](PRIVACY.md) for full details.

---

## Feedback & Roadmap

This is an experimental beta — real-world failure cases are gold! If Turn the Page misses a page you expected it to find, please open a [Missed Search Issue](https://github.com/The-Tree-Diagram-designer/turn-the-page/issues/new?template=missed-search.md) with the starting URL, query, and target URL.

## License

Both the extension/MCP source code and the released ONNX model weights are licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE).
