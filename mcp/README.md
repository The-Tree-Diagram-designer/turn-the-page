# Page Graph search — MCP & Pi Bridge

通过 Chrome Native Messaging + 常驻离屏引擎（`offscreen.html` + `WebGPU fp16`），让终端 AI Agent（如 `pi` + Qwen、Claude Code、Cursor、Codex、Antigravity）直接调用运行在用户真实登录态 Chrome 中的站内图谱搜寻与正文提取能力，免去每跳点击截图的耗时与海量 Token 消耗。

---

## 架构概览

```text
  MCP Client (Claude / Cursor / pi-mcp-adapter) ── stdio JSON-RPC ──▶ mcp-server.mjs ─┐
                                                                                        ├── Unix Socket (~/.page-graph-search/bridge.sock, 0600)
  Pi (`bash` tool) / 终端 ─────────────────────────── CLI JSON ─────▶ pgs-cli.mjs ─────┘
                                                                                        │
                                                     Chrome Native Messaging (stdin/stdout, 无开放 TCP 端口)
                                                                                        ▼
  background.js (chrome.tabs / scripting DOM 直注) ──▶ offscreen.html (WebGPU fp16 + IndexedDB)
```

---

## 快速安装

1. 打开 Chrome `chrome://extensions`，开启右上角开发者模式，加载已解压的扩展程序：[Page Graph search](../Page%20Graph%20search)。
2. 首次授权站点权限：在任意普通网页打开扩展侧边栏点一次 **「授权并搜索」**（或在扩展详情页把网站访问权限设为 **在所有网站上**，方便 AI 无弹窗直接后台检索）。
3. 运行自动注册脚本（写入本机 `NativeMessagingHosts` 清单，并锁定当前 Node 绝对路径避免 Chrome GUI `PATH` 丢失）：

```bash
node mcp/install-native-host.mjs
# 若手动指定扩展 ID：
# node mcp/install-native-host.mjs --id <YOUR_EXTENSION_ID>
```

---

## 会话级站内批量查找

对已授权的只读目录调用 `pgs_scan_site`，使用返回的 `scanId` 反复调用 `pgs_grep_cache`。可用 `pgs_site_status` 查看进度、`pgs_stop_site_scan` 停止、`pgs_clear_site_cache` 清除。显式设置 `includeAttachments: true` 可将 DOCX、PPTX、XLSX 和 PDF 的文字层加入同一快照，结果含 `kind` 与 `locator`。登录态快照不会随账号切换自动更新。详见[参数示例、缓存边界与浏览器验收](../docs/site-grep.md)。

## 其他常用工具

| MCP 工具名 | `pgs-cli` 命令 | 能力说明 |
|---|---|---|
| `pgs_list_tabs` | `node mcp/pgs-cli.mjs tabs` | 列出 Chrome 中可检索的 `http/https` 标签页及当前活跃 Tab |
| `pgs_search` | `node mcp/pgs-cli.mjs search "<关键词>"` | 优先取当前/指定 Tab 已渲染 DOM 作 `0ms` 第 0 跳，5 秒并发抓取 + `WebGPU` 精排返回紧凑结果与 `taskId`（支持 `--type interactive\|docs\|downloads\|slides\|pdf` 筛选） |
| `pgs_expand_search` | `node mcp/pgs-cli.mjs expand <taskId>` | 对已有任务追加 `30s` 深度续爬或修改深度/凭证/语义/目标类型开关 |
| `pgs_read_page` | `node mcp/pgs-cli.mjs read <url>` | 带登录态抓取并用正文去噪器直接返回干净标题、段落与重要子链（比整页 HTML/截图省 ~90% Token） |
| `pgs_get_results` | `node mcp/pgs-cli.mjs results <taskId>` | 分页翻看或按 `--type` 即时 `0ms` 重排某次搜索的命中页与高分未抓线索 |
| CLI `export` | `node mcp/pgs-cli.mjs export <taskId> --out task.json` | 导出完整发现图、全部 URL 状态、可见链接上下文和已抓页面摘要；按页分块传输 |
| `pgs_list_history` | `node mcp/pgs-cli.mjs history` | 列出扩展 IndexedDB 中最近保存的搜索任务 |
| `pgs_open_tab` | `node mcp/pgs-cli.mjs open <url>` | 精确定位目标后在 Chrome 打开对应标签页 |

---

## `pi` 与标准 MCP 接入方式

### 方式 A：标准 MCP 配置（Claude / Cursor / `pi-mcp-adapter` 等）
安装脚本最后会打印绝对路径配置，示例：

```json
{
  "mcpServers": {
    "page-graph-search": {
      "command": "node",
      "args": ["/path/to/turn-the-page/mcp/mcp-server.mjs"]
    }
  }
}
```

### 方式 B：`pi` 原生极简 `bash` 调用（零系统提示词膨胀）
无需任何第三方 MCP 适配器，直接在 `pi` 规则或提示词里告诉它需要站内多跳检索时执行：

```bash
node /path/to/turn-the-page/mcp/pgs-cli.mjs tabs
node /path/to/turn-the-page/mcp/pgs-cli.mjs search "报错排查手册"
node /path/to/turn-the-page/mcp/pgs-cli.mjs read "https://example.com/docs/troubleshoot"
node /path/to/turn-the-page/mcp/pgs-cli.mjs export <taskId> --out task.json
```
