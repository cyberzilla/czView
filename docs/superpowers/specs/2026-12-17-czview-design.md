# czView — Browser Default File Viewer Extension Design Spec

**Date:** 2026-12-17  
**Workspace:** `c:\Laragon\www\gitweb\czView`  
**Status:** Finalized (Builder Check Applied)

---

## 1. Intent & Why

When a user opens a direct web URL (`http://` or `https://`) pointing to a file (PDF, JSON, image, Markdown, CSV/TSV, XML/YAML, or source/plain text), browsers split into inconsistent built-in views: basic PDF tabs, unformatted or minimally formatted JSON/XML, plain monospace dumps for Markdown/CSV/code, and minimal centered image previews with no metadata or rotation.

**czView** is a Manifest V3 Chromium browser extension that becomes the unified, clean, read-only default viewer when opening direct file links in a top-level browser tab.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Intercept **top-level (`main_frame`) HTTP/HTTPS navigations** that resolve to supported file types and render them in a fast, consistent, read-only viewer UI.
- Support the core formats cleanly from v1:
  - **PDF**: paginated / continuous rendering via `pdfjs-dist`, zoom, fit-width/fit-page, rotation, page jump, text search, outline/thumbnails toggle, print/download original.
  - **JSON**: collapsible tree view, node count / type badges, path & value copy, live search/filter, expand/collapse all, formatted/raw toggle, large-payload safety guard.
  - **Images** (PNG, JPEG, WebP, GIF, AVIF, BMP, ICO, SVG): zoom (scroll/buttons/fit/100%), drag-pan, 90° rotate, checkerboard/dark/light background toggle, natural dimensions + MIME + file size metadata bar, safe SVG source toggle (sanitized or source-only view without executing embedded scripts).
  - **Markdown** (`.md`, `text/markdown`): rendered GFM-style document view (headings, tables, lists, task lists, blockquotes, fenced code) with strict XSS sanitization + raw source toggle.
  - **CSV / TSV** (`.csv`, `.tsv`, `text/csv`, `text/tab-separated-values`): virtualized/paginated data table with sticky header, column sort, search filter, delimiter detection, and raw toggle.
  - **Code / Structured Text / Plain Text** (`.xml`, `.yaml`, `.yml`, `.toml`, `.ini`, `.log`, `.txt`, `.js`, `.ts`, `.css`, `.sql`, `.sh`, etc.): line numbers, syntax highlighting, word-wrap toggle, copy, and raw view.
- Provide per-format enable/disable toggles and domain allow/exclude controls in a lightweight popup + options page.
- Support **"View Raw"** (bypass viewer for the current tab/URL) and **"Download Original"** directly from the viewer toolbar.
- Run completely offline/client-side with **zero external network calls, zero telemetry, zero remote scripts**.

### Non-Goals (Deferred / Out of Scope for v1)
- Local filesystem interception (`file://` URLs).
- Binary/executable hex viewer (`.exe`, `.dll`, `.bin`, `.wasm`, archives).
- Embedded subresources (`<img>`, `<iframe src="...">`, `<embed>`, `<object>`, `fetch()`/`XHR` calls made by host web pages).
- File editing, annotating, or saving back to servers.
- Firefox/Safari packaging in v1 (though pure TypeScript core adapters keep cross-browser porting straightforward later).

### Anti-Goals (Failure Modes to Explicitly Avoid)
- **Breaking normal file downloads:** Responses with `Content-Disposition: attachment` MUST NOT be hijacked into the viewer.
- **Hijacking normal HTML web pages:** Standard `text/html` or `application/xhtml+xml` pages must pass through untouched, even if the URL happens to end in `.json` or `.pdf` (e.g., an HTML error page or login redirect).
- **Infinite redirect loops:** Pressing "View Raw", browser Back button, or fetching the source file from inside the viewer extension page MUST NOT trigger the interception rule a second time.
- **Main-thread freeze or XSS on untrusted files:** Huge files (e.g., 50 MB JSON or 100k-row CSV) must degrade gracefully with size thresholds / pagination / raw fallback; untrusted SVG, Markdown, or text files must never execute embedded `<script>` or `javascript:` payloads inside extension pages.

---

## 3. Constraints

- **Platform & Target Version:** Chromium Manifest V3 (`minimum_chrome_version: "128"` to guarantee `declarativeNetRequest` `responseHeaders` & `excludedResponseHeaders` condition matching).
- **CSP Strictness:** Strict MV3 extension CSP (`script-src 'self'; object-src 'self'; worker-src 'self'`). No `eval()`, no `new Function()`, no inline `<script>` or inline event handlers.
- **State Persistence:** Service worker stores zero mutable runtime state in globals; all settings and per-URL bypass tokens live in `chrome.storage.sync` / `chrome.storage.session`.
- **Origin & Auth Handling:**
  - Extension runs in TypeScript + Vite (`@crxjs/vite-plugin`), Vitest for unit/integration tests.
  - Manifest uses `permissions: ["declarativeNetRequestWithHostAccess", "storage", "tabs"]`, `host_permissions: ["http://*/*", "https://*/*"]`, and `web_accessible_resources` exposing `src/viewer/viewer.html` to `["http://*/*", "https://*/*"]` (without `use_dynamic_url: true`, so static extension ID works with DNR `regexSubstitution`).
  - Because `chrome-extension://<id>/src/viewer/viewer.html` runs in the extension's origin, fetching protected (`401`/`403`, cookie-auth, `SameSite=Lax/Strict`) resources from `viewer.html` checks whether session credentials work and falls back cleanly with an inline error + "Open Directly in Browser" action. We avoid `"cookies"` permission in v1 so Chrome Web Store permissions remain minimal.
  - `viewer/main.ts` verifies `window.top === window.self` before rendering to prevent third-party iframe clickjacking of the web-accessible viewer page.
- **Large File Guardrails:**
  - Text-based rich formatting (JSON tree, syntax highlight, Markdown parse, CSV table) enforces safe thresholds (e.g., auto-fallback/prompt above 5 MB for rich AST rendering, streaming/byte-limit guard above 25 MB, while PDF.js streams or loads binary buffers up to browser memory limits).

---

## 4. Approaches Considered

### Approach A: Pure Content-Script Injection (`document_start` / `document_idle` DOM replacement)
Inject a content script into matching pages (`<all_urls>`), inspect `document.contentType`, and replace `document.documentElement` with the viewer UI.
- **Pros:** Keeps original URL in the address bar; preserves POST responses and in-page cookies natively; no extra network fetch for text/images.
- **Cons:** **Fails for PDFs**, because Chrome hands `application/pdf` to its built-in PDF viewer component extension where third-party content scripts cannot run; causes visible flash of unstyled browser synthetic page on images/JSON before DOM replacement; page CSP or Chrome's synthetic XML/JSON DOM quirks interfere with extension assets/workers (like `pdfjs-dist` worker).

### Approach B: Hybrid Content-Script (JSON/Text/Images) + DNR Redirect (PDF only)
Use `declarativeNetRequest` redirect to `viewer.html` for PDFs, and content scripts for JSON/Markdown/CSV/Images/Code.
- **Pros:** Keeps original URL in address bar for non-PDFs and avoids re-fetching non-PDF payloads.
- **Cons:** Splits the entire codebase into two totally different runtime architectures (isolated content-script DOM host vs extension-page host), forces Shadow DOM isolation battles with browser synthetic image/XML/pre styles, exposes the viewer UI to two different CSP/worker rulesets, and cannot intercept `Content-Type`-only URLs (like `/api/export?id=42` returning `application/json` or `image/png`) cleanly without loading the native browser synthetic view first.

### Approach C: Unified Extension Viewer Shell (`viewer.html`) via DNR `responseHeaders` + `declarativeNetRequest` (Recommended)
Use Chrome 128+ `declarativeNetRequest` rules (`updateDynamicRules` + `updateSessionRules`) on `main_frame` HTTP/HTTPS requests, matching **both** `responseHeaders` (`content-type`) and excluding `Content-Disposition: attachment` via `excludedResponseHeaders`, to redirect supported top-level file navigations to `chrome-extension://<id>/src/viewer/viewer.html?src=<raw_matched_url>`.
- **Pros:**
  1. **Single unified viewer shell & theme**: PDF, JSON, Image, Markdown, CSV, and Code share one toolbar, one keyboard shortcut model, one settings state, and one CSP-safe extension origin (`worker-src 'self'` works out of the box for `pdfjs-dist`).
  2. **True MIME detection (`responseHeaders`)**: Catches extensionless endpoints (e.g., `https://api.example.com/v1/users`, `https://cdn.example.com/img?id=9`, `https://docs.example.com/download?doc=1`) as well as `.pdf`, `.json`, `.png`, `.md`, `.csv` URLs—and **never** hijacks a `text/html` error/login page or a `Content-Disposition: attachment` download!
  3. **Zero flash of native viewer**: Redirection happens at `onHeadersReceived` inside Chromium's network stack before rendering the synthetic page or built-in PDF viewer.
  4. **Clean "View Raw" bypass**: Clicking "View Raw" registers a temporary `updateSessionRules` `allow` rule (priority > redirect rules) for that exact URL/tab or appends an internal bypass flow, then navigates cleanly back to the raw resource without looping.
- **Cons / Trade-offs & Mitigations:**
  1. *Address bar shows `chrome-extension://<id>/viewer/viewer.html?...`* -> Mitigated by prominently displaying the clean original URL, domain badge, copy-URL button, and document `<title>` in the top bar (standard UX for PDF.js, JSONVue extension pages, etc.).
  2. *Second fetch from `viewer.html`*: DNR `redirect` discards the original response body and `viewer.html` fetches the URL using `host_permissions` (`http://*/*`, `https://*/*`). -> For `POST` responses (rare for direct file links, e.g. form downloads) or single-use signed URLs, DNR rule restricts redirection strictly to `requestMethods: ["get"]`; for `SameSite=Lax/Strict` authenticated endpoints where `fetch()` returns `401`/`403` or `text/html` login redirect, the viewer clearly surfaces an actionable banner with **"Open Raw in Browser (Bypass Viewer)"** (which adds a one-shot session allow rule and opens the original URL directly with full browser navigation cookies).
  3. *Extension ID in `regexSubstitution`*: Because DNR cannot mix `extensionPath` and `regexSubstitution`, rules are built dynamically in the service worker via `chrome.runtime.getURL(...)` + `updateDynamicRules`.

**Decision:** **Approach C** is selected because it handles PDFs, extensionless MIME endpoints, `Content-Disposition: attachment` exclusion, and unified UI/worker CSP cleanly in one architecture. *(Builder note: if an edge case appears where DNR `responseHeaders` redirect is blocked for `application/pdf` in a specific Chromium channel, `webNavigation` / fallback detection is kept isolated inside the interception layer so it can be tuned without touching any viewer adapter.)*

---

## 5. High-Level Architecture & Modules

```
package.json / tsconfig.json / vite.config.ts
public/icons/icon-{16,48,128}.png    # Real PNG icons (avoid missing icon errors)
src/
├── manifest.json                     # MV3 manifest (min Chrome 128, DNRWithHostAccess, storage, tabs, web_accessible_resources)
├── shared/
│   ├── types.ts                      # ViewerFormat, ViewerSettings, FileDescriptor, ViewerAdapter interface
│   ├── formats.ts                    # MIME <-> extension <-> format registry (single source of truth)
│   ├── settings.ts                   # Default settings + chrome.storage.sync wrapper + validation
│   └── url.ts                        # Raw/encoded src parser, http(s) guard, filename & domain helpers
├── background/
│   ├── index.ts                      # Synchronous top-level SW listeners (onInstalled, onStartup, onMessage, storage.onChanged, tabs.onUpdated/onRemoved)
│   ├── dnr-rules.ts                  # Builds and reconciles updateDynamicRules from ViewerSettings
│   └── bypass.ts                     # Manages temporary session allow rules for "View Raw" (updateSessionRules)
├── viewer/
│   ├── viewer.html                   # Extension viewer shell HTML (no inline scripts)
│   ├── viewer.css                    # Design tokens, dark/light theme, toolbar, status bar, adapter containers
│   ├── main.ts                       # Top-frame guard, parses ?src=, fetches file with size/MIME/HTML checks, routes to adapter
│   ├── fetcher.ts                    # Streamed fetch with AbortController, size limit check, MIME sniffing
│   ├── components/
│   │   ├── toolbar.ts                # Filename/URL display, format badge, theme, View Raw, Copy URL, Download
│   │   └── error-view.ts             # Friendly fallback UI (401/403 auth, CORS/network, oversize, HTML response)
│   └── adapters/
│       ├── registry.ts               # Adapter selection by detected format + MIME
│       ├── pdf-adapter.ts            # pdfjs-dist renderer (zoom, page nav, search, rotate, outline)
│       ├── json-adapter.ts           # Tree builder, search/filter, expand/collapse, path/value copy, raw toggle
│       ├── image-adapter.ts          # Pan/zoom/rotate viewport, checkerboard bg, SVG source toggle
│       ├── markdown-adapter.ts       # Safe Markdown -> sanitized DOM renderer + raw toggle
│       ├── table-adapter.ts          # CSV/TSV parser + paginated sortable table + search
│       └── text-adapter.ts           # Highlighted code / XML / YAML / plain text with line numbers & wrap
├── popup/
│   ├── popup.html / popup.ts / popup.css  # Quick global toggle, per-format toggles, current-site pause toggle
└── options/
    ├── options.html / options.ts / options.css # Excluded domains list, theme, default prefs, size limits
```

---

## 6. Key Flows & Edge Cases

### 6.1 DNR Rule Design (`src/background/dnr-rules.ts`)
- **Rule ID ranges:**
  - `1..99`: Dynamic format interception rules (one rule per enabled format category: PDF, JSON, Image, Markdown, CSV/TSV, Code/Text; plus optional Rule ID `50` when `text` is disabled to still catch `text/plain`-served `.json`/`.md`/`.csv`/`.tsv`/`.svg` files for whichever rich formats remain enabled).
  - `1000..1999`: Dynamic domain-exclusion `allow` rules (priority `100`) from user's excluded domains setting.
  - `2000..2999`: Session `allow` rules (priority `200`) created temporarily when user clicks **"View Raw"** for a URL (auto-cleaned on tab close or after navigation completes).
- **Condition template for each interception rule (priority `10`):**
  - `regexFilter`: `"^https?://.*"` (with `isUrlFilterCaseSensitive: false`), and `regexSubstitution`: `${chrome.runtime.getURL('src/viewer/viewer.html')}?src=\\0` with **nothing appended after `\0`**.
  - **URL parsing rule (`src/shared/url.ts`):** Because DNR `regexSubstitution` substitutes `\0` raw without URL-encoding, URLs containing `?a=1&b=2` or `+` (e.g. S3 presigned URLs) MUST NOT be parsed via `URLSearchParams.get('src')`. Instead, `parseViewerLocation(locationHref)` extracts everything after the first `?src=` up to `#` (preserving `&` and `+` verbatim, while also supporting single-pass `decodeURIComponent` when `src` starts with `http%3A` or `https%3A` from manual links), and preserves any `location.hash` separately as `fragment`.
  - `resourceTypes`: `["main_frame"]`
  - `requestMethods`: `["get"]`
  - `responseHeaders`: `[{ header: "content-type", values: [...] }]` (per enabled format MIME globs; e.g., `["application/pdf*", "application/x-pdf*"]`, `["application/json*", "application/*+json*"]`, `["image/*"]`, `["text/markdown*", "text/x-markdown*"]`, `["text/csv*", "text/tab-separated-values*"]`, `["text/plain*", "text/xml*", "application/xml*", "application/yaml*", "text/yaml*", "application/javascript*", "text/css*"]`)
  - `excludedResponseHeaders`:
    - `{ header: "content-disposition", values: ["attachment*"] }` (avoids false-excluding inline files whose filename contains the word `"attachment"`)
    - `{ header: "content-type", values: ["text/html*", "application/xhtml+xml*"] }`
- **Note on `text/plain` ambiguity:** Servers sometimes serve `.json`, `.md`, `.csv`, `.tsv`, or `.svg` with `Content-Type: text/plain` (for example `raw.githubusercontent.com`). Therefore:
  - When `formats.text` is **enabled**, `text/plain*` is intercepted by the `text` rule and `viewer/main.ts` upgrades payloads whose URL extension or content matches an enabled richer format (`json`, `markdown`, `table`, `image` SVG) instead of forcing plain text; regular `.txt`/`.log`/source files open in `text-adapter.ts`.
  - When `formats.text` is **disabled**, if any of `{json, markdown, table, image}` is enabled, Rule ID `50` matches `responseHeaders: [{ header: "content-type", values: ["text/plain*"] }]` scoped to `regexFilter` for the enabled rich-format extensions only (e.g. `^https?://[^?#]+\.(json|md|markdown|csv|tsv|svg)(\?.*)?$`), so plain `.txt`/`.log` stays native Chrome text while GitHub Raw `.json`/`.md`/`.csv`/`.svg` still open in czView.

### 6.2 Fetcher & Fallback Behavior (`src/viewer/fetcher.ts`)
1. Validate `src` query parameter: must be strictly `http:` or `https:` URL (reject `javascript:`, `data:`, `file:`, `chrome-extension:` to prevent open-redirect / XSS abuse).
2. Issue `fetch(src, { credentials: 'include', redirect: 'follow' })` with an `AbortController`.
3. Inspect response headers before reading full body:
   - If server now responds with `Content-Disposition: attachment` or `Content-Type: text/html`: abort body read and render `error-view.ts` explaining why (e.g. server returned HTML login/error page) with a 1-click **"Open Original Page"** button using bypass.
   - If `Content-Length` exceeds configured limit (e.g. > 50 MB for non-PDF text formats): pause and ask user before downloading full stream into memory (PDF uses `pdfjs-dist` with `url` / range-request or `arrayBuffer` streaming).
   - If HTTP status is `401` / `403`: show clear auth-protected notice + **"Open Directly in Browser (Bypass Viewer)"** button (uses session `allow` rule so browser loads it with first-party `SameSite` cookies).
4. Determine final `ViewerFormat` from `(responseContentType, urlPathname, contentMagic/sniff)`.

### 6.3 Security & XSS Rules
- Never pass `src` into `innerHTML` or unescaped `<a href>` without protocol validation (`http:`/`https:` only).
- **SVG (`image/svg+xml`)**: Render via `<img src="blob:...">` (which disables scripts in SVG per web spec) or an isolated sandboxed display; never inline untrusted `<svg>` directly into the extension DOM.
- **Markdown**: Render via `marked` + `DOMPurify` (or strict custom sanitizer stripping `<script>`, `<iframe>`, `on*` attributes, `javascript:` links).
- **JSON / Code / Table**: Construct DOM nodes with `textContent` (never unescaped `innerHTML`).

---

## 7. Verification & Testing Strategy

- **Unit Tests (Vitest):**
  - `formats.ts`: MIME + URL extension + sniff resolution (`.json`, `application/problem+json`, `text/plain` serving `.yaml`/`.json`, extensionless URLs, fallback cases).
  - `url.ts`: `src` validation (rejecting non-HTTP/HTTPS schemes, malformed URLs, encoding/decoding preservation of query params/hashes).
  - `dnr-rules.ts`: Exact generated `chrome.declarativeNetRequest.Rule[]` structure per toggle state, priority ordering (`session allow` 200 > `domain allow` 100 > `format redirect` 10), `excludedResponseHeaders` presence.
  - `bypass.ts`: Adding/clearing session rules and avoiding ID collisions.
  - Adapter parsers: JSON tree node construction & search filter, CSV/TSV RFC-4180 quote/newline parsing & sorting, Markdown sanitization (stripping `<script>`, `onerror`, `javascript:` URLs).
- **Build & Type Check:**
  - `npx tsc --noEmit`
  - `npm run build` producing clean MV3 `dist/` with `manifest.json`, bundled `pdf.worker.min.mjs`, and valid icons.
- **Manual Browser Verification (Chrome 128+):**
  - Load `dist/` unpacked in `chrome://extensions`, test real HTTP/HTTPS URLs for PDF, JSON, PNG/SVG, Markdown, CSV, plain text, extensionless API JSON/PNG, `Content-Disposition: attachment` download preservation, and "View Raw" bypass without loop.

---

## 8. Open Calls Made by Design (Recorded for User Visibility)

1. **Manifest target version:** Targeting Chromium 128+ (`minimum_chrome_version: "128"`) to leverage native `declarativeNetRequest` `responseHeaders` + `excludedResponseHeaders` matching without `webRequestBlocking`.
2. **Minimal permissions:** Avoiding `"cookies"` permission in v1 (`declarativeNetRequestWithHostAccess`, `storage`, `tabs`); if a site requires `SameSite=Strict/Lax` auth cookies that block extension `fetch()`, the viewer presents an instant **"Open Directly in Browser"** fallback button.
3. **Icons:** Generating crisp vector-derived PNG icons (`16`, `48`, `128`) during setup so `manifest.json` never points to missing assets.
4. **Tech stack:** TypeScript + Vanilla DOM components (lightweight, fast startup for a viewer that replaces native browser tabs) + Vite + `@crxjs/vite-plugin` + `pdfjs-dist` + `marked` + `dompurify` + `highlight.js` + Vitest.
5. **`text/plain`-served rich files when Code/Text is disabled:** Keeping `.json`, `.md`, `.csv`, `.tsv`, and `.svg` files served with `Content-Type: text/plain` routed to their enabled rich viewers via one extension-scoped fallback rule (Rule ID `50`), rather than dropping `text/plain` altogether when `text` is toggled off.
