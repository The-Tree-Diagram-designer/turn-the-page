# Privacy Policy — Turn the Page

**Last Updated:** December 29, 2026

Turn the Page ("the Extension") is designed to operate **100% locally inside your browser**.

## 1. Data We Do NOT Collect
- We do **not** collect, transmit, sell, or store your browsing history, search queries, cookies, authentication tokens, document attachments, or webpage contents on any external server.
- We do **not** include third-party analytics, tracking pixels, telemetry, or advertising SDKs.
- We do **not** require user accounts or cloud API keys.

## 2. How Permissions Are Used
- **Host access (`<all_urls>`)**: Used strictly when you actively trigger a search, site scan, or file search (or invoke a local MCP tool) so the Extension can fetch linked pages and attachments from the website you are searching and process them locally.
- **`activeTab`, `tabs`, `scripting`**: Used to read the URL and rendered DOM of your current active tab as the starting point of your search, and to open result links you click.
- **`sidePanel`, `offscreen`**: Used to display search results in Chrome's Side Panel and run local WebGPU/WASM neural inference and local PDF/Office parsing in an offscreen document.
- **`webRequest`**: Activated **only** while a user-initiated Site Scan is actively running, solely in read-only mode to inspect HTTP redirect targets before following them—enforcing strict same-origin/path-prefix boundaries and preventing credentials from leaking across domains. No general browsing traffic is inspected, modified, or logged.
- **`storage`**: Used solely to persist your local settings (such as duration preference, Low-Spec Mode toggle, UI language, and recent local search history) on your device. Site Scan session caches live strictly in volatile memory (32 MiB cap) and are never written to disk.
- **`nativeMessaging`**: Optional local-only bridge allowing locally installed AI coding agents (MCP clients) on your own computer to call the Extension. No data leaves your machine.

## 3. Zero External Network Calls (Packaged Releases)
The official Chrome Web Store and GitHub Release ZIP packages (`turn-the-page-v3.4-beta.zip` and `turn-the-page-max-v3.4-beta.zip`) bundle all open-source ONNX model weights locally inside the extension package and make **zero external model-download requests**.

*(Developers who clone the Git source repository without binary weights may optionally load weights on first run from the public read-only Hugging Face mirror `huggingface.co/The-Tree-Diagram-designer/turn-the-page`, verified via cryptographic SHA-256 hashes with zero user data transmitted.)*

## 4. Contact
If you have questions about privacy or security, please open an issue at:
https://github.com/The-Tree-Diagram-designer/turn-the-page/issues
