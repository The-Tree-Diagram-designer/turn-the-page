# Privacy Policy — Turn the Page

**Last Updated:** December 29, 2026

Turn the Page ("the Extension") is designed to operate **100% locally inside your browser**.

## 1. Data We Do NOT Collect
- We do **not** collect, transmit, sell, or store your browsing history, search queries, cookies, authentication tokens, document attachments, or webpage contents on any developer or third-party server.
- We do **not** include third-party analytics, tracking pixels, telemetry, or advertising SDKs.
- We do **not** require user accounts or cloud API keys.
- By default, Smart Search does **not** submit your raw search query to a target website's search form (`allowSiteSearch` defaults to `false`; it is only used if a local MCP caller explicitly opts in).

## 2. How Permissions & Security Boundaries Work
- **Host access (`<all_urls>`)**: Used strictly when you actively trigger a search, site scan, or file search (or invoke a local MCP tool) so the Extension can fetch linked pages and attachments from the website you are searching and process them locally.
- **`activeTab`, `tabs`, `scripting`**: Used to read the URL and rendered DOM of your current active tab as the starting point of your search, and to open result links you click. Over MCP, active-tab DOM capture enforces strict `tabId`/URL matching and defaults to disabled whenever `includeCredentials` is set to `false`.
- **`sidePanel`, `offscreen`**: Used to display search results in Chrome's Side Panel and run local WebGPU neural inference and local PDF/Office parsing in an offscreen document.
- **`webRequest`**: Activated **only** while a user-initiated credentialed search or Site Scan is actively running, solely in read-only mode to inspect HTTP redirect targets before following them. This enforces exact same-origin credential boundaries—cross-origin 301/302/307/308 redirects never receive cookies and never silently expand search into another authenticated site. No general browsing traffic is inspected, modified, or logged.
- **`storage` & local IndexedDB**: Used solely on your device to persist settings (duration preference, Low-Spec Mode toggle, UI language) and a bounded recent search history (automatically pruned to at most 40 tasks, with tasks older than 14 days pruned once history exceeds 20 items). Site Scan (`Site-Grep`) session caches live strictly in volatile memory (32 MiB cache capacity cap) and are never written to disk.
- **`nativeMessaging`**: Optional local-only bridge allowing locally installed AI coding agents (MCP clients) on your own computer to call the Extension. No data leaves your machine.

## 3. Zero External Model Requests (Packaged Releases)
The official Chrome Web Store and GitHub Release ZIP packages (`turn-the-page-v0.7.0.zip` and `turn-the-page-max-v0.7.0.zip`) bundle all open-source ONNX weights and ONNX Runtime WASM binaries locally inside the extension package and make **zero external model-download requests** across all modes—including Smart Search, step-by-step MCP mode (`stepMode`), Site Scan, attachment parsing, and no-WebGPU lightweight rule fallback.

*(Note: The Git source repository excludes large binary ONNX weights and ONNX Runtime WASM files and provides auditable source code plus SHA-256 manifests `extension/v3/bundle.json` and `extension/v3/remote-manifest.json`. End users should install the prebuilt Release ZIPs rather than loading the weightless Git source tree directly.)*

## 4. Contact
If you have questions about privacy or security, please open an issue at:
https://github.com/The-Tree-Diagram-designer/turn-the-page/issues
