# MCP Agent Benchmark — Turn the Page vs Microsoft `@playwright/mcp`

All **20 tasks** in [`tasks_public_20.json`](tasks_public_20.json) are 100% public, live-verified multi-hop documentation questions spanning 15 major developer documentation sites.

Every run enforces **live tool verification** (a pass requires: live tool call reaching the target URL + exact target URL in the answer + all objective factual keywords verified).

## Track 1 — Real Claude Code (`ccds` / DeepSeek Anthropic API)

| Metric (20 Public Multi-Hop Tasks) | Microsoft `@playwright/mcp` | **Turn the Page MCP (`v3.3-beta`)** | Delta |
|---|---:|---:|---:|
| Verified Pass Rate | 20/20 (100%) | **20/20 (100%)** | Tied |
| Avg Cumulative Context Tokens / Task | 174,452 | **80,723** | **-54% (-93.7k tokens/task)** |
| Avg LLM Turns | 11.0 | **5.5** | **-50% (2.0× fewer)** |
| Avg Tool Calls | 10.0 | **4.5** | **-55% (2.2× fewer)** |
| Median Wall-Clock Time | 16.8s | **12.1s** | **-28% faster median** |
| Avg Wall-Clock Time | 19.1s | **18.3s** | -4% *(1 outlier: `docker-multi`)* |
| Actual DeepSeek API Spend (20 tasks) | $0.202 | **$0.142** | **-29%** |
| Equivalent Claude Sonnet 4 Spend | $2.46 | **$1.70** | **-31%** |
| Equivalent GPT-4o Spend | $5.10 | **$2.63** | **-48%** |

## Track 2 — 100% Local AI (`Qwen4-35B-A3B-UD-IQ3_XXS`, Zero Cloud APIs, 24 GB Mac)

To avoid cherry-picking, we tested **both** tight-memory **8K context** and generous **32K context** on the exact same 20 public tasks:

| Local `Qwen4-35B-A3B` Setup | Metric | `@playwright/mcp` | **Turn the Page MCP** | Notes |
|---|---|---:|---:|---|
| **8K Context** (tight RAM) | Verified Pass | 17/20 (85%) | **19/20 (95%)** | Playwright crashed **2×** exceeding 8K (`cf-kv`, `ts-narrow`); Turn the Page had **0 crashes** |
| **8K Context** (tight RAM) | Avg Turns / Tool Calls | 5.5 / 4.55 | **4.0 / 3.15** | **-27% turns / -31% tool calls** |
| **32K Context** (generous) | Verified Pass | **20/20 (100%)** | 19/20 (95%) | With 32K ctx, Playwright no longer overflows and leverages direct URL navigation on well-known public docs |
| **32K Context** (generous) | Avg Turns / Tool Calls | 5.7 / 4.70 | **4.4 / 3.50** | **-23% turns / -26% tool calls** |
| **32K Context** (generous) | Avg Wall Time | **28.0s** | 41.8s | On a 24 GB unified-memory Mac, Chrome WebGPU + a 27 GB local GGUF contend for Metal GPU; Turn the Page still won on complex hubs (`cf-kv`, `sqlite-fts5`, `go-defer`) |

### Honest Takeaway
- **Biggest MCP win**: Production coding harnesses like **Claude Code** (where large system prompts amplify every wasted navigation turn → **-54% cumulative context, 2× fewer turns, -28% faster median, -31% to -48% cost**) and **memory-constrained local LLMs (8K ctx)** where raw Playwright accessibility trees overflow context.
- **Where Playwright still wins**: On well-known public URLs where a 32K-context local LLM can jump directly via `browser_navigate` without crawling, or on 24 GB Macs where a 27 GB local LLM and Chrome WebGPU share the same Metal GPU.

> Raw per-task JSON traces are archived right here: [`track1_ccds_results.json`](track1_ccds_results.json), [`track2_qwen4_8k_results.json`](track2_qwen4_8k_results.json), and [`track2_qwen4_32k_results.json`](track2_qwen4_32k_results.json).
