<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>Cross-page <code>Ctrl+F</code>, site scanner, and PDF/Office file search — powered by 100% local WebGPU AI inside Chrome's Side Panel (plus MCP for AI agents).</strong>
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://github.com/The-Tree-Diagram-designer/turn-the-page/releases">Releases (48.3 MiB Self-Contained ZIP)</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">Open Weights (HF)</a> ·
  <a href="PRIVACY.md">Privacy Policy</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

> **Public Preview (`v0.7.0`, Engine v3.4)** — Turn the Page is my first publicly released product! Everything — a distilled 4-layer multilingual neural ranker (`Lite v2.1`), a context-aware nonlinear meta scorer, a learned FP32 crawl scheduler, and local PDF/Office parsers — ships inside a **single 48.26 MiB self-contained Chrome extension** with **zero external model downloads and zero cloud servers**. Expect rough edges on exotic SPAs, and please open an issue whenever it misses something you looked for.

---

## Why Turn the Page?

- **`Ctrl+F` only searches the current page.**
- **Google cannot see behind logins** (Canvas LMS, internal Redmine/Wiki.js, Jira, Confluence, school & enterprise portals).
- **Many portals have no search, broken search, or lock key details inside linked PDF/DOCX/PPTX/XLSX attachments.**
- **Browser AI agents burn minutes and context tokens** in click → screenshot → click loops just to find one doc page.

**Turn the Page** starts from your open tab and gives you three local tools in Chrome's Side Panel — **without sending your browsing history, credentials, or page contents to any developer or third-party server**, and without auto-submitting your raw query to a website's search form by default.

---

## Key Features (`v0.7.0`)

- **48.26 MiB 100% Self-Contained & Zero External Model Downloads**: All ONNX weights and ONNX Runtime WASM binaries are bundled directly inside the official Release ZIP across every mode (Smart Search, step-by-step MCP mode, Site Scan, attachment search, and no-WebGPU lightweight rule fallback).
- **Three Modes in One Clean Side Panel**:
  1. **Smart Search**: Follows links outward from your current tab via a distilled 4-layer multilingual encoder (`Lite v2.1`, FP16) + V3.4 nonlinear meta scorer + FP32 learned crawl scheduler. Automatically groups matching pages into clean multi-select section/course filter chips. Default continuous Side Panel run stops cleanly at 240 requests / 80 MiB (click **Dig Deeper** to continue).
  2. **Site Scan (`Site-Grep`)**: Batch-scans up to 500 pages under a same-origin path prefix into volatile session memory (32 MiB cache capacity cap, never persisted to disk) for fast literal or regex grep.
  3. **Search Files (PDF / Office)**: Penetrates linked **PDF, DOCX, PPTX, and XLSX** attachments locally inside an isolated worker, returning exact locators (PDF page number, slide number, spreadsheet sheet & cell).
- **Fast Local WebGPU & Graceful Offline Fallback**:
  - Runs at **10.9 ms/batch** (`b4×256` median) on Apple Silicon WebGPU (**~13× faster** than our 22-layer `Max` model).
  - When WebGPU is unavailable, the packaged extension stays 100% offline and automatically falls back to lightweight local rule-based search (no external model downloads).
- **Strict Logged-In Origin Boundaries & 10 Languages**: Reuses your active browser session strictly on the exact starting origin (toggleable in Settings) with hop-by-hop read-only `webRequest` redirect verification so cross-origin 301/302 redirects never receive cookies. UI supports English, Simplified/Traditional Chinese, Spanish, Japanese, Korean, French, German, Portuguese, and Russian.
- **Built-in MCP Server for AI Agents**: Exposes multi-hop semantic search (`pgs_search`, `pgs_expand_search`, `pgs_read_page`, `pgs_get_results`) plus session-cached site & file grep (`pgs_scan_site`, `pgs_grep_cache`, `pgs_read_cached`, `pgs_site_status`, `pgs_stop_site_scan`, `pgs_clear_site_cache`) over Chrome Native Messaging, with strict `tabId`/URL matching.

---

## Benchmarks (`v0.7.0`, Engine v3.4)

### 1. Frozen Release Verification (Flagship ZIP `e059195b...` / engine baseline `dba7765b...`, Mac Apple Silicon, Real Chromium WebGPU)

All three rows below were measured directly on the exact frozen `turn-the-page-v0.7.0.zip` (`48.26 MiB`, `Lite v2.1`, encoder `b4×256` median **`10.9 ms`**) via Chrome extension background/Native Messaging APIs:

| Benchmark | Entry / Budget | Strict On-Time Result (`≤ 5000 ms`) | Total Returned Result | Notes |
|---|---|---:|---:|---|
| **Private Enterprise Portals** (Redmine + Wiki.js, **96 tasks**, 2–3 hops) | Native Messaging, strict 5s | **Top-10 80.2% (77/96)** · **Top-5 75.0% (72/96)** · Top-1 **31.3% (30/96)** | Same (**0 overtime**, 0 errors) | Avg `4.75s`, `83.9` reqs/task (Redmine `38/48`, Wiki.js `39/48`) |
| **Live Public Websites** (26 diverse sites × 4, **104 tasks**) | Extension background `search`, 5s budget | **Top-10 62.5% (65/104)** · **Top-5 60.6% (63/104)** · Top-1 **46.2% (48/104)** | **Top-10 80.8% (84/104)** · **Top-5 78.8% (82/104)** · Top-1 **61.5% (64/104)** | Median `4.85s`, P95 `6.94s`, `28` overtime (mostly large cloud/k8s pages), `0` errors; ZH docs **100% (8/8)** on-time, CLI **81.3% (13/16)** on-time |
| **Batch Scan (25) + PDF/Office Penetration (25)** (**50 tasks**, Depth 2–6) | Extension background `scan_site` + `grep_cache` | **100% (50/50)** | **100% (50/50)** | `235` indexed items (`223` HTML + `12` files), **6/6** adversarial decoys skipped, cache grep median `2 ms` (batch) / `1 ms` (files), `0` cache-reuse network reqs |

*(Optional `turn-the-page-max-v0.7.0.zip`, `282.05 MiB`, 22-layer `mmBERT-base`: historical 96-task intranet WebGPU reference was `86.5%` Top-10 / `52.1%` Top-1 at `144 ms/batch`; use `Max` only if you have a fast GPU and want maximum shallow-site Top-1 precision.)*

### 2. AI Agent MCP Comparison (Pre-Freeze Engine v3.4 Reference: Turn the Page vs Microsoft `@playwright/mcp`)

#### A. Unseen Multi-Depth Portal + Batch Aggregation + PDF/Office Attachments (**30 Tasks**, 10 Multi-Hop + 10 Batch + 10 Files, Depth 2–6)

| Agent Backend | Engine | **Pass Rate** | **Avg Time** | **Avg Tools** | **Avg Context / Prompt Tokens** | Cost / Notes |
|---|---|---:|---:|---:|---:|---|
| **Claude Code (DeepSeek API)** | Microsoft `@playwright/mcp` | 86.7% (26/30, 4 TO) | 68.9 s | 31.4 | 600K *(692K/completed)* | $0.819 DeepSeek ($10.86 Sonnet-4 eq.) |
| | **🏆 Turn the Page `v0.7.0` (48 MiB)** | **100.0% (30/30, 0 TO)** | **30.9 s (2.23× faster)** | **18.6 (-41%)** | **268K (-55% / -61% completed)** | **$0.489 (-40%)** · Wins all 3 categories & all 3 difficulty tiers |
| **100% Local `Qwen4-35B-A3B` (32K ctx, $0 API)** | Microsoft `@playwright/mcp` | 50.0% (15/30) | 64.9 s | 12.4 | 50.3K | Multi-hop 10/10 · **Batch 2/10 (20%)** · **Files 3/10 (30%)** · **Hard 3/9 (33%)** |
| | **🏆 Turn the Page `v0.7.0` (48 MiB)** | **93.3% (28/30, +43.3 pp!)** | **49.9 s (23% faster)** | **3.9 (3.2× fewer)** | **16.1K (-68.1%!)** | Multi-hop 10/10 · **Batch 10/10 (100%)** · **Files 8/10 (80%)** · **Hard 8/9 (89%)** |

#### B. Public Multi-Hop Docs Lookup (**20 Public Tasks**, Engine v3.3 baseline)

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP Benchmark">
</p>

- **Claude Code (DeepSeek API)**: **-54% less cumulative context bloat** (`174.5k → 80.7k` tokens/task), **2.0× fewer LLM turns** (`11.0 → 5.5`), **-55% fewer tool calls**, **-28% faster median** (`16.8s → 12.1s`), and **-29% to -48% lower API cost** (both 20/20 verified pass).
- **100% Local `Qwen4-35B-A3B` (8K vs 32K ctx on public docs)**: At **8K ctx**, **95% (19/20) vs 85% (17/20)** with **0 context crashes** (Playwright overflowed 8K twice); at **32K ctx**, **19/20 vs 20/20** with **-26% fewer tool calls**.
- Raw per-task JSON results: [`benchmarks/`](benchmarks/).

---

## Installation

### Option 1: Ready-to-Use Self-Contained ZIP (Recommended — Zero Downloads Needed)
1. Download **`turn-the-page-v0.7.0.zip` (48.26 MiB)** from [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) *(or grab the optional 282.05 MiB `turn-the-page-max-v0.7.0.zip` if you have a fast GPU and want maximum shallow-site Top-1 precision)*.
2. Unzip it into its own folder and open `chrome://extensions`.
3. Enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder.
4. Pin **Turn the Page** to your toolbar, open any webpage, click the icon, and start searching immediately.

*(Chrome Web Store listing coming soon! Note: this Git repository holds auditable source code and SHA-256 weight manifests while excluding large ONNX weights and ONNX Runtime WASM binaries — install from the prebuilt Release ZIP above rather than loading the weightless Git tree directly.)*

### Option 2: Connect the MCP Server for AI Agents
See [`mcp/README.md`](mcp/README.md) for setting up Chrome Native Messaging and wiring `mcp/mcp-server.mjs` into Claude Code, Cursor, or any MCP client.

---

## Privacy

- **Zero data collection, zero analytics, zero cloud APIs.**
- **Zero external model downloads** in the packaged Chrome Web Store / GitHub Release builds across every mode — every ONNX weight and WASM binary is bundled directly inside the ZIP.
- **Strict origin & query boundaries**: credentials are sent only to the exact starting origin (hop-by-hop redirect checks prevent cross-origin cookie leaks), and raw queries are never auto-submitted to site search forms by default.
- See [`PRIVACY.md`](PRIVACY.md) for the exact breakdown of every Chrome permission and local IndexedDB retention policy.

---

## Feedback & License

This is an experimental beta — real-world misses are gold! If Turn the Page fails to find a page you expected, please open a [Missed Search Issue](https://github.com/The-Tree-Diagram-designer/turn-the-page/issues/new?template=missed-search.md) with the starting URL, query, and target URL.

Both the source code and the released ONNX model weights are licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE).
