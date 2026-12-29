<p align="center">
  <img src="assets/logo.png" width="112" alt="Turn the Page Logo">
</p>

<h1 align="center">Turn the Page</h1>

<p align="center">
  <strong>Cross-page <code>Ctrl+F</code>, site scanner, and PDF/Office file search — powered by 100% local WebGPU AI inside Chrome's Side Panel (plus MCP for AI agents).</strong>
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://github.com/The-Tree-Diagram-designer/turn-the-page/releases">Releases (48 MB Self-Contained ZIP)</a> ·
  <a href="https://huggingface.co/The-Tree-Diagram-designer/turn-the-page">Open Weights (HF)</a> ·
  <a href="PRIVACY.md">Privacy Policy</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

> **Public Preview (`v0.7.0`, Engine v3.4)** — Turn the Page is my first publicly released product! Everything — a distilled 4-layer multilingual neural ranker, a context-aware nonlinear meta scorer, a learned crawl scheduler, and local PDF/Office parsers — ships inside a **single 48.3 MB self-contained Chrome extension** with **zero runtime downloads and zero cloud servers**. Expect rough edges on exotic SPAs, and please open an issue whenever it misses something you looked for.

---

## Why Turn the Page?

- **`Ctrl+F` only searches the current page.**
- **Google cannot see behind logins** (Canvas LMS, internal Redmine/Wiki.js, Jira, Confluence, school & enterprise portals).
- **Many portals have no search, broken search, or lock key details inside linked PDF/DOCX/PPTX/XLSX attachments.**
- **Browser AI agents burn minutes and context tokens** in click → screenshot → click loops just to find one doc page.

**Turn the Page** starts from your open tab and gives you three local tools in Chrome's Side Panel — **without ever sending your browsing history, credentials, or page content to any server**.

---

## Key Features (`v0.7.0`)

- **48.3 MB 100% Self-Contained & Zero Runtime Downloads**: All ONNX weights are bundled right inside the extension ZIP. Install once and search offline immediately — no waiting on external model downloads.
- **Three Modes in One Clean Side Panel**:
  1. **Smart Search**: Follows links outward from your current tab via a distilled multilingual encoder (`mmBERT-small`, 4 layers, FP16) + V3.4 nonlinear meta scorer + FP32 learned crawl scheduler. Automatically groups matching pages into clean, collapsible section/course filter chips.
  2. **Site Scan (`Site-Grep`)**: Batch-scans up to 500 pages under a same-origin path prefix into volatile session memory (32 MiB cap, never persisted to disk) for instant literal or regex grep (<10 ms).
  3. **Search Files (PDF / Office)**: Penetrates linked **PDF, DOCX, PPTX, and XLSX** attachments locally inside an isolated worker, returning exact locators (PDF page number, slide number, spreadsheet sheet & cell).
- **Built for Everyday Laptops (Not Just Desktop GPUs)**:
  - Runs at **11 ms/batch** on Apple Silicon WebGPU (**13× faster** than our 22-layer model) and **72 ms/batch** on a 2020 AMD Ryzen 5 4500U integrated GPU (**20.4× faster** — no Low-Spec toggle needed).
  - Pure CPU WASM fallback works without any GPU (~305 ms/batch on Mac, 14.5× faster than the 22-layer model).
- **Works on Logged-In Portals & Speaks 10 Languages**: Reuses your active browser login (toggleable in Settings) with strict same-origin/path redirect checks; UI supports English, Simplified/Traditional Chinese, Spanish, Japanese, Korean, French, German, Portuguese, and Russian.
- **Built-in MCP Server for AI Agents**: Exposes multi-hop semantic search (`pgs_search`, `pgs_expand_search`, `pgs_read_page`, `pgs_get_results`) plus session-cached site & file grep (`pgs_scan_site`, `pgs_grep_cache`, `pgs_read_cached`, `pgs_site_status`, `pgs_stop_site_scan`, `pgs_clear_site_cache`) over Chrome Native Messaging.

---

## Real-Browser & MCP Agent Benchmarks (`v0.7.0` / Engine v3.4, 310 Tasks)

### 1. Human Browser Search (Real Chromium WebGPU, Strict Budgets)

| Edition / Hardware | Package ZIP | Speed | Real Chrome Benchmark | Result | Notes |
|---|---:|---:|---|---:|---|
| **Turn the Page (`v0.7.0`, Flagship)** — Mac Apple Silicon | **48.3 MB** | **11.1 ms** (`b4×256`) | **Private Enterprise Portals** (Redmine + Wiki.js, **96 tasks**, strict 5s) | **90.6% Top-10 (87/96)** · **86.5% Top-5 (83/96)** | 0 overtime, 0 errors, avg 92.4 pages/5s (Wiki.js 42/48, Redmine 45/48) |
| **Turn the Page (`v0.7.0`, Flagship)** — Mac Apple Silicon | **48.3 MB** | **11.1 ms** (`b4×256`) | **Everyday Public Websites** (26 diverse sites × 4, **104 tasks**, strict 5s) | **76.0% (79/104)** · Docs **81.5% (75/92)** · ZH **100% (8/8)** | 70/79 hits at Top-1, 0 errors; deep civic sites jump 33% → **83.3%** at 15s |
| **Turn the Page (`v0.7.0`, Flagship)** — Mac Apple Silicon | **48.3 MB** | **1–2 ms grep** | **Batch Scan (25) + PDF/Office Penetration (25)** (**50 tasks**, Depth 2–6) | **100% (50/50)** | 224-page 6-hop scan in 1.2–1.5s; 60p PDF p.54, shuffled PPTX, Chinese XLSX; **6/6 adversarial decoys blocked** |
| **Turn the Page (`v0.7.0`, Flagship)** — 2020 AMD 4500U Laptop (iGPU, no dGPU) | **48.3 MB** | **72 ms** (`b8×64`) | **10 Public Docs Sites** (no Low-Spec mode) | **4/10 (5s, all #1)** · **8/10 (15s, all #1)** | Cold start **2.7–3.2s**; **20.4× faster** than Engine v3.3 (which stalled at 0/10 in 5s) |
| **Turn the Page (`v0.7.0`, Flagship)** — Pure CPU WASM (no GPU) | **48.3 MB** | 305 ms (`b4×256`) | **Redmine 2-hop** (48 tasks, strict 5s) | **70.8% (34/48)** · Top-1 **41.7%** | Usable on 2-hop sites even with WebGPU completely disabled |
| **Turn the Page Max (`v0.7.0`, Optional)** — Mac Apple Silicon | 282.0 MB | 144 ms (`b4×256`) | **Private Enterprise Portals** (96 tasks, strict 5s) | **86.5% (83/96)** · Top-1 **52.1% (50/96)** | 22-layer `mmBERT-base` for max shallow-site Top-1 precision on fast GPUs |

> **Why did the 48.3 MB flagship beat the 282 MB 22-layer edition on 5-second intranet recall (90.6% vs 86.5%)?**  
> Under a strict 5-second budget, 13× faster inference lets the flagship explore **2× more pages** (`92` vs `43`), reaching deep 3-hop pages that slower models never visit — while our V3.4 nonlinear meta scorer filters out navigation/hub noise at high page counts (`+6` Top-5 and `+3` Top-10 over the linear V3.3 meta scorer).

### 2. AI Agent MCP: Turn the Page `v0.7.0` vs Microsoft `@playwright/mcp`

#### A. Unseen Multi-Depth Portal + Batch Aggregation + PDF/Office Attachments (**30 Tasks**, 10 Multi-Hop + 10 Batch + 10 Files, Depth 2–6)

| Agent Backend | Engine | **Pass Rate** | **Avg Time** | **Avg Tools** | **Avg Context / Prompt Tokens** | Cost / Notes |
|---|---|---:|---:|---:|---:|---|
| **Claude Code (DeepSeek API)** | Microsoft `@playwright/mcp` | 86.7% (26/30, 4 TO) | 68.9 s | 31.4 | 600K *(692K/completed)* | $0.819 DeepSeek ($10.86 Sonnet-4 eq.) |
| | **🏆 Turn the Page `v0.7.0` (48 MB)** | **100.0% (30/30, 0 TO)** | **30.9 s (2.23× faster)** | **18.6 (-41%)** | **268K (-55% / -61% completed)** | **$0.489 (-40%)** · Wins all 3 categories & all 3 difficulty tiers |
| **100% Local `Qwen4-35B-A3B` (Generous 32K ctx, $0 API)** | Microsoft `@playwright/mcp` | 50.0% (15/30) | 64.9 s | 12.4 | 50.3K | Multi-hop 10/10 · **Batch 2/10 (20%)** · **Files 3/10 (30%)** · **Hard 3/9 (33%)** |
| | **🏆 Turn the Page `v0.7.0` (48 MB)** | **93.3% (28/30, +43.3 pp!)** | **49.9 s (23% faster)** | **3.9 (3.2× fewer)** | **16.1K (-68.1%!)** | Multi-hop 10/10 · **Batch 10/10 (100%)** · **Files 8/10 (80%)** · **Hard 8/9 (89%)** |

#### B. Public Multi-Hop Docs Lookup (**20 Public Tasks**, Engine v3.3 baseline)

<p align="center">
  <img src="assets/mcp-benchmark.png" width="760" alt="Turn the Page MCP vs Microsoft Playwright MCP Benchmark">
</p>

- **Claude Code (DeepSeek API)**: **-54% less cumulative context bloat** (`174.5k → 80.7k` tokens/task), **2.0× fewer LLM turns** (`11.0 → 5.5`), **-55% fewer tool calls**, **-28% faster median** (`16.8s → 12.1s`), and **-29% to -48% lower API cost** (both 20/20 verified pass).
- **100% Local `Qwen4-35B-A3B` (8K vs 32K ctx on public docs)**: At **8K ctx**, **95% (19/20) vs 85% (17/20)** with **0 context crashes** (Playwright overflowed 8K twice); at **32K ctx**, **19/20 vs 20/20** with **-26% fewer tool calls**.
- Full task lists & raw per-task JSON results for all benchmarks: [`benchmarks/`](benchmarks/).

---

## Installation

### Option 1: Ready-to-Use Self-Contained ZIP (Recommended — Zero Downloads Needed)
1. Download **`turn-the-page-v0.7.0.zip` (48.3 MB)** from [GitHub Releases](https://github.com/The-Tree-Diagram-designer/turn-the-page/releases) *(or grab the optional 282 MB `turn-the-page-max-v0.7.0.zip` if you have a fast GPU and want maximum shallow-site Top-1 precision)*.
2. Unzip it and open `chrome://extensions`.
3. Enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder.
4. Pin **Turn the Page** to your toolbar, open any webpage, click the icon, and start searching immediately.

*(Chrome Web Store listing coming soon! If you instead `git clone` this repository directly, the `extension/` folder excludes binary weights from Git and will automatically fetch verified weights from Hugging Face on first run.)*

### Option 2: Connect the MCP Server for AI Agents
See [`mcp/README.md`](mcp/README.md) for setting up Chrome Native Messaging and wiring `mcp/mcp-server.mjs` into Claude Code, Cursor, or any MCP client.

---

## Privacy

- **Zero data collection, zero analytics, zero cloud APIs.**
- **Zero external model downloads** in the packaged Chrome Web Store / GitHub Release builds — every weight file is bundled directly inside the ZIP.
- See [`PRIVACY.md`](PRIVACY.md) for the exact breakdown of every Chrome permission (including read-only `webRequest` redirect scoping for Site Scan).

---

## Feedback & License

This is an experimental beta — real-world misses are gold! If Turn the Page fails to find a page you expected, please open a [Missed Search Issue](https://github.com/The-Tree-Diagram-designer/turn-the-page/issues/new?template=missed-search.md) with the starting URL, query, and target URL.

Both the source code and the released ONNX model weights are licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE).
