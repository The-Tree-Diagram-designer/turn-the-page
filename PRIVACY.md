# Privacy Policy — Turn the Page

**Last Updated:** December 28, 2026

Turn the Page ("the Extension") is designed to operate **100% locally inside your browser**.

## 1. Data We Do NOT Collect
- We do **not** collect, transmit, sell, or store your browsing history, search queries, cookies, authentication tokens, or webpage contents on any external server.
- We do **not** include third-party analytics, tracking pixels, telemetry, or advertising SDKs.
- We do **not** require user accounts or cloud API keys.

## 2. How Permissions Are Used
- **Host access (`<all_urls>`)**: Used strictly when you actively trigger a search (or invoke a local MCP tool) so the Extension can fetch linked pages from the website you are searching and rank them locally.
- **`activeTab`, `tabs`, `scripting`**: Used to read the URL and rendered DOM of your current active tab as the starting point of your search, and to open result links you click.
- **`sidePanel`, `offscreen`**: Used to display search results in Chrome's Side Panel and run local WebGPU/WASM model inference in an offscreen document.
- **`storage`**: Used solely to persist your local settings (such as duration preference, Low-Spec Mode toggle, and recent local search history) on your device.
- **`nativeMessaging`**: Optional local-only bridge allowing locally installed AI coding agents (MCP clients) on your own computer to call the Extension. No data leaves your machine.

## 3. External Network Requests (Model Download Only)
When using the lightweight distribution package, the Extension downloads static, read-only open-source ONNX model weight files (~425 MB) once on first run from public hosting mirrors (`huggingface.co/The-Tree-Diagram-designer/turn-the-page` or GitHub Releases), verifies each file's cryptographic SHA-256 digest, and caches them locally in your browser's Cache Storage. No user data is sent during these read-only file downloads. You can clear the cached model files at any time inside the Extension's Settings panel.

## 4. Contact
If you have questions about privacy or security, please open an issue at:
https://github.com/The-Tree-Diagram-designer/turn-the-page/issues
