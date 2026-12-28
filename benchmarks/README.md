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

## Track 2 — 100% Local AI (`Qwen4-35B-A3B-UD-IQ3_XXS` @ 8K ctx, Zero Cloud APIs)

| Metric (20 Public Multi-Hop Tasks, $0 API) | Microsoft `@playwright/mcp` | **Turn the Page MCP (`v3.3-beta`)** | Delta |
|---|---:|---:|---:|
| Verified Pass Rate | 17/20 (85%) | **19/20 (95%)** | **+10 pp** |
| 8K Context-Overflow Crashes | 2 crashes (`cf-kv` 10.3k, `ts-narrow` 9.1k) | **0 crashes** | **Zero crashes** |
| Avg LLM Turns | 5.5 | **4.0** | **-27%** |
| Avg Tool Calls | 4.55 | **3.15** | **-31%** |

> Raw per-task JSON traces are archived right here in [`track1_ccds_results.json`](track1_ccds_results.json) and [`track2_qwen4_results.json`](track2_qwen4_results.json).
