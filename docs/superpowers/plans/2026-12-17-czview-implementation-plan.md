# czView Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `czView`, a Chromium Manifest V3 browser extension that acts as a unified, read-only default viewer for direct HTTP/HTTPS file links (PDF, JSON, Images/SVG, Markdown, CSV/TSV, and Code/Plain Text).

**Architecture:** A service worker uses Chrome 128+ `declarativeNetRequest` `responseHeaders` rules (`updateDynamicRules` + `updateSessionRules`) on `main_frame` `GET` navigations—excluding `Content-Disposition: attachment*` and HTML responses—to redirect matching file requests to `src/viewer/viewer.html?src=<raw_url>`. The extension viewer shell safely parses the target URL, fetches and sniffs the payload with size/auth/HTML guards, and mounts a format-specific adapter under a unified toolbar and theme.

**Tech Stack:** TypeScript, Vite, `@crxjs/vite-plugin`, `chrome-types`, `pdfjs-dist`, `marked`, `dompurify`, `highlight.js`, Vitest (`jsdom`).

**Spec:** [2026-12-17-czview-design.md](../../specs/2026-12-17-czview-design.md)

## Global Constraints

- Chromium Manifest V3 only, `"minimum_chrome_version": "128"`.
- Strict extension CSP: `"script-src 'self'; object-src 'self'; worker-src 'self'"`. Zero `eval()`, `new Function()`, inline `<script>`, or inline event handlers.
- Minimal permissions: `"permissions": ["declarativeNetRequestWithHostAccess", "storage", "tabs"]` and `"host_permissions": ["http://*/*", "https://*/*"]` (no `"cookies"` permission).
- `web_accessible_resources` exposes `["src/viewer/viewer.html"]` to `["http://*/*", "https://*/*"]` without `use_dynamic_url: true`.
- Service worker keeps zero mutable runtime state in globals; persist user config in `chrome.storage.sync` and transient bypass state in `chrome.storage.session`; all listeners registered synchronously at top level; async `onMessage` listeners return `true`.
- Use `async`/`await` everywhere (no `.then()` chains).
- Out of scope for v1: `file://` URLs, `.exe`/binary hex viewer, embedded subresources (`<img>`/`<iframe>`/`<embed>`/`fetch()`), editing/saving.
- Top-frame clickjacking guard: `viewer/main.ts` refuses rendering if `window.top !== window.self`.
- Large-file thresholds: rich text/AST formatting prompts or falls back to raw mode above `5 * 1024 * 1024` bytes (`5 MB`), and guards streaming above `25 * 1024 * 1024` bytes (`25 MB`) for non-PDF text formats.
- Zero external network calls or telemetry beyond fetching the user-navigated target file.

## Review Focus

1. **Raw DNR `regexSubstitution` with `&`, `+`, and `#fragment` (`https://s3.example.com/a.pdf?X-Amz=1&Sig=a+b#page=4`):** `parseViewerLocation()` must preserve `&` and `+` verbatim instead of splitting/decoding via `URLSearchParams`, while isolating `#page=4` as `fragment`. Pinned in **Task 2** (`tests/shared/url.test.ts`).
2. **Inline `Content-Disposition` containing `"attachment"` (`Content-Disposition: inline; filename="my-attachment.pdf"`):** DNR `excludedResponseHeaders` must match `["attachment*"]` (not `["*attachment*"]`) and `isAttachmentDisposition()` must inspect only the leading disposition token so inline files named `my-attachment.pdf` are not wrongly excluded. Pinned in **Task 4** (`tests/background/dnr-rules.test.ts`) and **Task 6** (`tests/viewer/fetcher.test.ts`).
3. **HTML login/error page or `401`/`403` returned for a file URL (including `SameSite=Lax` auth walls):** `fetchFileForViewer()` must abort body buffering on `text/html` / `application/xhtml+xml` or `401`/`403` and return a typed fallback outcome rendering `error-view.ts` with a one-click `OPEN_RAW_BYPASS` button. Pinned in **Task 6** (`tests/viewer/fetcher.test.ts`) and **Task 7** (`tests/viewer/main.test.ts`).
4. **Untrusted XSS payloads in SVG (`<script>`, `onload=`), Markdown (`<script>`, `onerror`, `javascript:` links), and JSON/CSV/Code keys:** SVG renders via `<img src="blob:...">` (never inlined into extension DOM), Markdown runs through `DOMPurify` with `javascript:`/`on*`/`<script>`/`<iframe>` stripped, and JSON/Table/Code never inject raw file text into `innerHTML`. Pinned in **Task 9** (`tests/viewer/adapters/json-adapter.test.ts`), **Task 10** (`tests/viewer/adapters/image-adapter.test.ts`), **Task 11** (`tests/viewer/adapters/markdown-adapter.test.ts`), **Task 12** (`tests/viewer/adapters/table-adapter.test.ts`), and **Task 13** (`tests/viewer/adapters/text-adapter.test.ts`).
5. **`text/plain`-served rich files (`.json`, `.md`, `.csv`, `.svg`) when Code/Plain Text is toggled OFF, and `"View Raw"` bypass loop cleanup:** `buildDynamicRules()` emits Rule ID `50` scoped to enabled rich-format extensions when `text` is disabled, and `bypass.ts` manages unique priority-`200` session allow rules per `tabId` with automatic cleanup on tab removal/navigation completion. Pinned in **Task 4** (`tests/background/dnr-rules.test.ts`) and **Task 5** (`tests/background/bypass.test.ts`).

---

### Task 1: Project Scaffolding, Icons, MV3 Manifest & Test Harness

**Files:**
- Create: `package.json`
- Create: `.gitignore` (`node_modules`, `dist`, `.vite`)
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `vitest.config.ts`
- Create: `src/vite-env.d.ts`
- Create: `src/manifest.json`
- Create: `scripts/generate-icons.mjs`
- Create: `public/icons/icon-16.png`
- Create: `public/icons/icon-48.png`
- Create: `public/icons/icon-128.png`
- Create: `src/background/index.ts` (stub for initial build)
- Create: `src/viewer/viewer.html` (stub for initial build)
- Create: `src/viewer/main.ts` (stub for initial build)
- Create: `src/popup/popup.html` (stub for initial build)
- Create: `src/popup/popup.ts` (stub for initial build)
- Create: `src/options/options.html` (stub for initial build)
- Create: `src/options/options.ts` (stub for initial build)
- Create: `tests/setup.ts`
- Create: `tests/smoke.test.ts`

**Interfaces:**
- Consumes: Node v26+, npm, `@crxjs/vite-plugin`, `chrome-types`, `pdfjs-dist`, `marked`, `dompurify`, `highlight.js`, `vitest`, `jsdom`.
- Produces: Working `npm test`, `npx tsc --noEmit`, `npm run build` (`dist/` MV3 bundle), and Chrome API test mock harness in `tests/setup.ts`.

- [ ] **Step 1: Initialize `package.json` and install dependencies**

Create `.gitignore` (`node_modules/`, `dist/`), `package.json` with scripts (`"dev": "vite"`, `"build": "tsc --noEmit && vite build"`, `"test": "vitest run"`, `"test:watch": "vitest"`, `"icons": "node scripts/generate-icons.mjs"`), and install runtime (`pdfjs-dist`, `marked`, `dompurify`, `highlight.js`) and dev (`typescript`, `vite`, `@crxjs/vite-plugin`, `chrome-types`, `vitest`, `jsdom`, `@types/dompurify`) dependencies.

- [ ] **Step 2: Generate real `16x16`, `48x48`, and `128x128` PNG icons**

Write `scripts/generate-icons.mjs` using Node built-in `zlib` (valid PNG signature, IHDR, compressed RGBA IDAT, IEND — zero native canvas dependency) to generate `public/icons/icon-16.png`, `public/icons/icon-48.png`, and `public/icons/icon-128.png` with exact pixel dimensions matching their names. Run `npm run icons`.

- [ ] **Step 3: Create `src/manifest.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, and `src/vite-env.d.ts`**

`src/manifest.json` must declare:
```json
{
  "manifest_version": 3,
  "name": "czView — Default File Viewer",
  "version": "0.1.0",
  "description": "Clean default viewer for PDF, JSON, images, Markdown, CSV, and code opened from direct web links.",
  "minimum_chrome_version": "128",
  "icons": {
    "16": "icons/icon-16.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png"
  },
  "action": {
    "default_popup": "src/popup/popup.html",
    "default_title": "czView Settings",
    "default_icon": {
      "16": "icons/icon-16.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    }
  },
  "options_page": "src/options/options.html",
  "background": {
    "service_worker": "src/background/index.ts",
    "type": "module"
  },
  "permissions": [
    "declarativeNetRequestWithHostAccess",
    "storage",
    "tabs"
  ],
  "host_permissions": [
    "http://*/*",
    "https://*/*"
  ],
  "web_accessible_resources": [
    {
      "resources": ["src/viewer/viewer.html"],
      "matches": ["http://*/*", "https://*/*"]
    }
  ],
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'self'; worker-src 'self'"
  }
}
```
Configure `vite.config.ts` with `crx({ manifest })` and `build.rollupOptions.input: { viewer: resolve(__dirname, 'src/viewer/viewer.html') }`. Configure `vitest.config.ts` with `environment: 'jsdom'`, `globals: true`, `setupFiles: ['./tests/setup.ts']`. Add `*?url` declaration in `src/vite-env.d.ts`.

- [ ] **Step 4: Add minimal compiling entry stubs, `tests/setup.ts`, and `tests/smoke.test.ts`**

Create valid HTML/TS entry stubs (external `<script type="module" src="...">` only, no inline scripts). In `tests/setup.ts`, attach a resettable `globalThis.chrome` mock covering `runtime`, `storage.sync`, `storage.session`, `storage.onChanged`, `declarativeNetRequest`, and `tabs`.

```ts
// tests/smoke.test.ts
import { describe, expect, it } from 'vitest';
import manifest from '../src/manifest.json';

describe('manifest smoke check', () => {
  it('declares MV3, Chrome 128 minimum, strict CSP, and web-accessible viewer', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.minimum_chrome_version).toBe('128');
    expect(manifest.permissions).toEqual(['declarativeNetRequestWithHostAccess', 'storage', 'tabs']);
    expect(manifest.web_accessible_resources[0].resources).toContain('src/viewer/viewer.html');
    expect(manifest.content_security_policy.extension_pages).toContain("worker-src 'self'");
  });
});
```

- [ ] **Step 5: Verify tests, type-check, and production build pass, then initialize git and commit**

Run: `npm test && npm run build`
Expected: `tests/smoke.test.ts` PASS, `tsc --noEmit` exits 0, `dist/manifest.json`, `dist/icons/icon-16.png`, and `dist/src/viewer/viewer.html` exist.

```bash
git init
git add .gitignore package.json package-lock.json tsconfig.json vite.config.ts vitest.config.ts scripts src public tests
git commit -m "chore: scaffold MV3 extension with Vite, CRXJS, icons, and Vitest"
```

---

### Task 2: Shared Contracts, Format Registry & URL Parser (`types.ts`, `formats.ts`, `url.ts`)

**Files:**
- Create: `src/shared/types.ts`
- Create: `src/shared/formats.ts`
- Create: `src/shared/url.ts`
- Test: `tests/shared/formats.test.ts`
- Test: `tests/shared/url.test.ts`

**Interfaces:**
- Consumes: None (foundation module).
- Produces:
  - `src/shared/types.ts`: `ViewerFormat` (`'pdf' | 'json' | 'image' | 'markdown' | 'table' | 'text'`), `ThemeMode` (`'system' | 'light' | 'dark'`), `ViewerSettings`, `ParsedViewerLocation`, `FileDescriptor`, `FetchOutcome`, `ViewerAdapter`, `RuntimeMessage`, `RuntimeResponse`.
  - `src/shared/formats.ts`: `FORMAT_DNR_MIME_PATTERNS: Record<ViewerFormat, string[]>`, `detectFormat(input: { mime?: string; url: string; textSample?: string }): ViewerFormat | null`, `getRichTextFallbackExtensions(formats: Record<ViewerFormat, boolean>): string[]`.
  - `src/shared/url.ts`: `isHttpUrl(raw: string): boolean`, `parseViewerLocation(locationHref: string): ParsedViewerLocation | null`, `buildViewerUrl(viewerBaseUrl: string, targetUrl: string): string`, `extractFilename(rawUrl: string): string`, `normalizeDomain(input: string): string | null`.

- [ ] **Step 1: Write failing tests in `tests/shared/formats.test.ts` and `tests/shared/url.test.ts`**

```ts
// tests/shared/formats.test.ts
import { describe, expect, it } from 'vitest';
import { detectFormat, getRichTextFallbackExtensions } from '../../src/shared/formats';

describe('detectFormat', () => {
  it('maps explicit MIME types including vendor +json suffixes', () => {
    expect(detectFormat({ mime: 'application/pdf; charset=binary', url: 'https://a.com/doc' })).toBe('pdf');
    expect(detectFormat({ mime: 'application/problem+json', url: 'https://api.a.com/v1/err' })).toBe('json');
    expect(detectFormat({ mime: 'image/svg+xml', url: 'https://cdn.a.com/logo' })).toBe('image');
    expect(detectFormat({ mime: 'text/markdown; charset=utf-8', url: 'https://a.com/readme' })).toBe('markdown');
    expect(detectFormat({ mime: 'text/csv', url: 'https://a.com/export?id=9' })).toBe('table');
  });

  it('upgrades text/plain responses using URL extension or JSON content sniff', () => {
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/a.json' })).toBe('json');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/README.md' })).toBe('markdown');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/data.tsv' })).toBe('table');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/icon.svg' })).toBe('image');
    expect(detectFormat({ mime: 'text/plain', url: 'https://api.a.com/blob', textSample: '{"ok":true}' })).toBe('json');
    expect(detectFormat({ mime: 'text/plain', url: 'https://a.com/app.log', textSample: 'INFO booted' })).toBe('text');
  });

  it('returns null for HTML and unsupported MIME types', () => {
    expect(detectFormat({ mime: 'text/html', url: 'https://a.com/bad.pdf' })).toBeNull();
    expect(detectFormat({ mime: 'application/octet-stream', url: 'https://a.com/app.exe' })).toBeNull();
  });
});

describe('getRichTextFallbackExtensions', () => {
  it('includes extensions only for enabled rich-text-capable formats', () => {
    expect(
      getRichTextFallbackExtensions({ pdf: true, json: true, image: false, markdown: true, table: false, text: false })
    ).toEqual(['json', 'md', 'markdown']);
  });
});
```

```ts
// tests/shared/url.test.ts
import { describe, expect, it } from 'vitest';
import { extractFilename, isHttpUrl, normalizeDomain, parseViewerLocation } from '../../src/shared/url';

describe('parseViewerLocation', () => {
  it('preserves raw DNR & and + characters in query string and isolates #fragment', () => {
    const href =
      'chrome-extension://abc123/src/viewer/viewer.html?src=https://s3.example.com/report.pdf?X-Amz-Algorithm=AWS4&Signature=a+b%2Fc#page=4';
    expect(parseViewerLocation(href)).toEqual({
      src: 'https://s3.example.com/report.pdf?X-Amz-Algorithm=AWS4&Signature=a+b%2Fc',
      fragment: 'page=4',
    });
  });

  it('decodes manually encoded ?src= values', () => {
    const href =
      'chrome-extension://abc123/src/viewer/viewer.html?src=https%3A%2F%2Fapi.example.com%2Fdata%3Fa%3D1%26b%3D2';
    expect(parseViewerLocation(href)).toEqual({
      src: 'https://api.example.com/data?a=1&b=2',
      fragment: '',
    });
  });

  it('rejects non-http(s) schemes such as javascript:, file:, and chrome-extension:', () => {
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=javascript:alert(1)')).toBeNull();
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=file:///C:/secret.txt')).toBeNull();
    expect(isHttpUrl('https://example.com/a.pdf')).toBe(true);
    expect(isHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });
});

describe('extractFilename and normalizeDomain', () => {
  it('extracts fallback filename and normalizes hostnames', () => {
    expect(extractFilename('https://example.com/files/quarterly%20report.pdf?dl=0')).toBe('quarterly report.pdf');
    expect(extractFilename('https://api.example.com/')).toBe('api.example.com');
    expect(normalizeDomain('HTTPS://Raw.GitHubUserContent.com/path')).toBe('raw.githubusercontent.com');
    expect(normalizeDomain('invalid domain!')).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/shared/formats.test.ts tests/shared/url.test.ts`
Expected: FAIL because `src/shared/formats.ts` and `src/shared/url.ts` do not exist.

- [ ] **Step 3: Implement `src/shared/types.ts`, `src/shared/formats.ts`, and `src/shared/url.ts`**

Create `src/shared/types.ts` with exact types consumed across background, viewer, popup, and options:
- `ViewerFormat`: `'pdf' | 'json' | 'image' | 'markdown' | 'table' | 'text'`
- `ViewerSettings`: `{ enabled: boolean; theme: ThemeMode; formats: Record<ViewerFormat, boolean>; excludedDomains: string[]; textRichLimitBytes: number; maxTextBytes: number; pdfDefaultZoom: 'page-width' | 'page-fit' | '100' }`
- `FileDescriptor`: `{ url: string; fragment: string; filename: string; contentType: string; format: ViewerFormat; byteLength: number | null; arrayBuffer?: ArrayBuffer; text?: string; blobUrl?: string }`
- `FetchOutcome`: discriminated union `{ kind: 'ready'; file: FileDescriptor } | { kind: 'auth-required' | 'html-response' | 'attachment-response' | 'oversize' | 'network-error'; status?: number; contentType?: string; contentLength?: number; message: string }`
- `ViewerAdapter`: `{ format: ViewerFormat; label: string; mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): Promise<MountedAdapter> | MountedAdapter }` where `AdapterContext` provides `{ settings: ViewerSettings; onStatusChange(text: string): void; onHeaderActions(actions: ToolbarAction[]): void }` and `MountedAdapter` provides `{ destroy(): void }`.
- `RuntimeMessage`: `{ type: 'OPEN_RAW_BYPASS'; url: string; tabId?: number } | { type: 'GET_TAB_STATE'; tabId: number } | { type: 'RESYNC_RULES' }`.

Implement `src/shared/formats.ts`:
- `FORMAT_DNR_MIME_PATTERNS` mapping each `ViewerFormat` to case-insensitive DNR `HeaderInfo.values` globs.
- `detectFormat()` stripping `; charset=...` parameters before matching MIME, never matching `text/html` / `application/xhtml+xml`, and upgrading `text/plain` via extension (`.json`, `.md`, `.markdown`, `.csv`, `.tsv`, `.svg`) or trimmed JSON `{...}` / `[...]` sniff via `JSON.parse`.
- `getRichTextFallbackExtensions()` returning `['json']`, `['md', 'markdown']`, `['csv', 'tsv']`, `['svg']` for enabled formats among `{ json, markdown, table, image }`.

Implement `src/shared/url.ts`:
- `parseViewerLocation()` slicing raw `href` after `?src=` up to `#`, single-decoding only when matching `/^https?%3A/i`, checking `isHttpUrl()`, and extracting `fragment` without leading `#`.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/shared/formats.test.ts tests/shared/url.test.ts && npx tsc --noEmit`
Expected: PASS on all test cases, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/shared/formats.ts src/shared/url.ts tests/shared/formats.test.ts tests/shared/url.test.ts
git commit -m "feat: add shared types, format registry, and raw DNR URL parser"
```

---

### Task 3: Extension Settings Storage & Normalization (`settings.ts`)

**Files:**
- Create: `src/shared/settings.ts`
- Test: `tests/shared/settings.test.ts`

**Interfaces:**
- Consumes: `ViewerSettings`, `ViewerFormat`, `ThemeMode` (`src/shared/types.ts`), `normalizeDomain()` (`src/shared/url.ts`).
- Produces: `SETTINGS_STORAGE_KEY`, `DEFAULT_SETTINGS`, `normalizeSettings(raw: unknown): ViewerSettings`, `getSettings(): Promise<ViewerSettings>`, `saveSettings(partial: Partial<ViewerSettings>): Promise<ViewerSettings>`, `toggleDomainExclusion(domain: string): Promise<ViewerSettings>`.

- [ ] **Step 1: Write failing tests in `tests/shared/settings.test.ts`**

Test `normalizeSettings()` defaults when storage is empty or partially corrupted, domain deduplication/normalization, clamped byte limits (min `512 * 1024` for `textRichLimitBytes`), and `getSettings()` / `saveSettings()` / `toggleDomainExclusion()` against `chrome.storage.sync`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/shared/settings.test.ts`
Expected: FAIL because `src/shared/settings.ts` does not exist.

- [ ] **Step 3: Implement `src/shared/settings.ts`**

Provide `DEFAULT_SETTINGS` (`enabled: true`, `theme: 'system'`, all 6 formats `true`, `excludedDomains: []`, `textRichLimitBytes: 5 * 1024 * 1024`, `maxTextBytes: 25 * 1024 * 1024`, `pdfDefaultZoom: 'page-width'`) and `async`/`await` wrappers around `chrome.storage.sync`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/shared/settings.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/shared/settings.ts tests/shared/settings.test.ts
git commit -m "feat: add normalized chrome.storage.sync settings helpers"
```

---

### Task 4: Dynamic DNR Rule Builder (`dnr-rules.ts`)

**Files:**
- Create: `src/background/dnr-rules.ts`
- Test: `tests/background/dnr-rules.test.ts`

**Interfaces:**
- Consumes: `ViewerSettings`, `ViewerFormat` (`src/shared/types.ts`), `FORMAT_DNR_MIME_PATTERNS`, `getRichTextFallbackExtensions()` (`src/shared/formats.ts`), `normalizeDomain()` (`src/shared/url.ts`).
- Produces: `FORMAT_RULE_ID_MAP`, `RICH_TEXT_FALLBACK_RULE_ID` (`50`), `DOMAIN_ALLOW_RULE_ID_BASE` (`1000`), `buildDynamicRules(settings: ViewerSettings, viewerBaseUrl: string): chrome.declarativeNetRequest.Rule[]`, `syncDynamicRules(settings: ViewerSettings): Promise<void>`.

- [ ] **Step 1: Write failing tests in `tests/background/dnr-rules.test.ts`**

Test assertions:
1. When `settings.enabled === false`, `buildDynamicRules()` returns `[]`.
2. When all formats are enabled, builds redirect rules `1..6` with `priority: 10`, `requestMethods: ['get']`, `resourceTypes: ['main_frame']`, `regexFilter: '^https?://.*'`, `isUrlFilterCaseSensitive: false`, `regexSubstitution: '${viewerBaseUrl}?src=\\0'`, `excludedResponseHeaders` containing `header: 'content-disposition', values: ['attachment*']` (NOT `'*attachment*'`) and `header: 'content-type', values: ['text/html*', 'application/xhtml+xml*']`.
3. When `settings.formats.text === false` and `{ json: true, markdown: true, table: false, image: true }`, omits the `text` rule and emits Rule ID `50` matching `responseHeaders: [{ header: 'content-type', values: ['text/plain*'] }]` and `regexFilter: '^https?://[^?#]+\\.(json|md|markdown|svg)(\\?.*)?$'`.
4. Each valid `excludedDomains` entry produces an `'allow'` rule starting at ID `1000` with `priority: 100` and `requestDomains: [domain]`.
5. `syncDynamicRules()` calls `chrome.declarativeNetRequest.getDynamicRules()` and updates `removeRuleIds` + `addRules` atomically.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/background/dnr-rules.test.ts`
Expected: FAIL because `src/background/dnr-rules.ts` does not exist.

- [ ] **Step 3: Implement `src/background/dnr-rules.ts`**

Use `FORMAT_RULE_ID_MAP` (`pdf: 1, json: 2, image: 3, markdown: 4, table: 5, text: 6`), shared `COMMON_EXCLUDED_RESPONSE_HEADERS` (`attachment*` and `text/html*`, `application/xhtml+xml*`), `RICH_TEXT_FALLBACK_RULE_ID = 50`, and `DOMAIN_ALLOW_RULE_ID_BASE = 1000`. In `syncDynamicRules()`, read existing dynamic rule IDs via `chrome.declarativeNetRequest.getDynamicRules()` so stale IDs from disabled formats or removed domains are cleanly deleted in one `updateDynamicRules()` call.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/background/dnr-rules.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/background/dnr-rules.ts tests/background/dnr-rules.test.ts
git commit -m "feat: implement Chrome 128+ DNR responseHeaders rule builder"
```

---

### Task 5: "View Raw" Session Bypass & Service Worker Entrypoint (`bypass.ts`, `background/index.ts`)

**Files:**
- Create: `src/background/bypass.ts`
- Modify: `src/background/index.ts`
- Test: `tests/background/bypass.test.ts`
- Test: `tests/background/index.test.ts`

**Interfaces:**
- Consumes: `RuntimeMessage`, `RuntimeResponse` (`src/shared/types.ts`), `isHttpUrl()` (`src/shared/url.ts`), `getSettings()`, `SETTINGS_STORAGE_KEY` (`src/shared/settings.ts`), `syncDynamicRules()` (`src/background/dnr-rules.ts`).
- Produces: `BYPASS_RULE_ID_BASE` (`2000`), `registerTabBypass(tabId: number, targetUrl: string): Promise<number>`, `clearTabBypass(tabId: number): Promise<void>`, `reconcileBypassRules(): Promise<void>`, and top-level MV3 service worker listeners in `src/background/index.ts`.

- [ ] **Step 1: Write failing tests in `tests/background/bypass.test.ts` and `tests/background/index.test.ts`**

Test assertions:
- `registerTabBypass(42, 'https://example.com/a.pdf?x=1')`:
  - Rejects non-HTTP(S) URLs.
  - Persists `tabId -> { ruleId, url, createdAt }` in `chrome.storage.session` (no global state reliance).
  - Strips any `#fragment` before setting `urlFilter` (`|https://example.com/a.pdf?x=1` or exact match via `urlFilter`), sets `priority: 200`, `action: { type: 'allow' }`, `condition: { tabIds: [42], urlFilter, resourceTypes: ['main_frame'] }`, and updates via `updateSessionRules()`.
- `clearTabBypass(42)` removes the session rule ID and updates `chrome.storage.session`.
- `src/background/index.ts` registers `onInstalled`, `onStartup`, `storage.onChanged`, `runtime.onMessage`, and `tabs.onRemoved` synchronously at module evaluation; handling `OPEN_RAW_BYPASS` calls `registerTabBypass` -> `chrome.tabs.update(tabId, { url })` and returns `true` for async `sendResponse`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/background/bypass.test.ts tests/background/index.test.ts`
Expected: FAIL because `bypass.ts` does not exist and `index.ts` is only a stub.

- [ ] **Step 3: Implement `src/background/bypass.ts` and `src/background/index.ts`**

In `bypass.ts`: store `{ [tabId]: { ruleId, url, createdAt } }` under `SESSION_BYPASS_KEY` in `chrome.storage.session`; compute deterministic non-colliding IDs in `[2000, 2999]` (`2000 + (tabId % 999)` or next free slot if collision); strip `#fragment` from `urlFilter` (`|` + baseUrl + `|` when exact or `|` + baseUrl); scope session allow rule with `tabIds: [tabId]` so other tabs still open in czView!
In `src/background/index.ts`: register all listeners synchronously at top level; on `onInstalled` / `onStartup` / `storage.onChanged` (sync), load `getSettings()` and run `syncDynamicRules()`; on `runtime.onMessage` for `OPEN_RAW_BYPASS`, resolve `const tabId = message.tabId ?? sender.tab?.id`, call `registerTabBypass(tabId, message.url)` then `chrome.tabs.update(tabId, { url: message.url })`, returning `true` to keep the async channel open; on `tabs.onRemoved`, call `clearTabBypass(tabId)`; on `tabs.onUpdated` (`status === 'complete'`), clean up any stale bypass rule when `tab.url` moves away from the bypassed URL and isn't `viewer.html`.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/background/bypass.test.ts tests/background/index.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/background/bypass.ts src/background/index.ts tests/background/bypass.test.ts tests/background/index.test.ts
git commit -m "feat: add tab-scoped raw bypass session rules and MV3 service worker"
```

---

### Task 6: File Fetcher, Header Guard & Size Limiter (`fetcher.ts`)

**Files:**
- Create: `src/viewer/fetcher.ts`
- Test: `tests/viewer/fetcher.test.ts`

**Interfaces:**
- Consumes: `FileDescriptor`, `FetchOutcome`, `ViewerSettings` (`src/shared/types.ts`), `detectFormat()` (`src/shared/formats.ts`), `extractFilename()`, `isHttpUrl()` (`src/shared/url.ts`).
- Produces: `isAttachmentDisposition(value: string | null): boolean`, `fetchFileForViewer(url: string, fragment: string, settings: ViewerSettings, options?: { signal?: AbortSignal; forceLarge?: boolean; fetchImpl?: typeof fetch }): Promise<FetchOutcome>`.

- [ ] **Step 1: Write failing tests in `tests/viewer/fetcher.test.ts`**

Test assertions:
1. `isAttachmentDisposition('attachment; filename="a.pdf"') === true`, `isAttachmentDisposition('Attachment') === true`, `isAttachmentDisposition('inline; filename="my-attachment.pdf"') === false`.
2. Returns `{ kind: 'auth-required', status: 401 }` on HTTP 401/403 without reading body.
3. Returns `{ kind: 'html-response', contentType: 'text/html' }` when response `Content-Type` is `text/html` or `application/xhtml+xml`, cancelling body stream (`body.cancel()`).
4. Returns `{ kind: 'attachment-response' }` when `Content-Disposition` starts with `attachment`.
5. Returns `{ kind: 'oversize', contentLength }` for non-PDF text payloads exceeding `settings.maxTextBytes` unless `options.forceLarge === true`.
6. Returns `{ kind: 'ready', file }` for JSON (`text` populated), PDF (`arrayBuffer` populated), Image/SVG (`blobUrl` / `arrayBuffer` + `text` for SVG), and checks `text/plain` content upgrade to JSON via `detectFormat`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/fetcher.test.ts`
Expected: FAIL because `src/viewer/fetcher.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/fetcher.ts`**

Handle stream reading via `response.body?.getReader()` when `Content-Length` header is absent on non-PDF text responses so streaming stops cleanly once `settings.maxTextBytes` is exceeded (unless `forceLarge: true`). Decode text with `new TextDecoder('utf-8', { fatal: false })`, extract filename from `Content-Disposition` (`filename*=UTF-8''...` or `filename="..."`) falling back to `extractFilename(url)`. For `image/svg+xml` (or `.svg` served as `text/plain`), keep both sanitized `blobUrl` (`new Blob([bytes], { type: 'image/svg+xml' })`) and UTF-8 `text` so `image-adapter.ts` can toggle Source without re-fetching.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/viewer/fetcher.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/fetcher.ts tests/viewer/fetcher.test.ts
git commit -m "feat: add viewer file fetcher with auth, HTML, attachment, and size guards"
```

---

### Task 7: Viewer Shell, Theme Tokens, Toolbar, Error View & Adapter Registry (`viewer/*`)

**Files:**
- Modify: `src/viewer/viewer.html`
- Create: `src/viewer/viewer.css`
- Create: `src/viewer/components/toolbar.ts`
- Create: `src/viewer/components/error-view.ts`
- Create: `src/viewer/adapters/registry.ts`
- Create: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/main.ts`
- Test: `tests/viewer/toolbar.test.ts`
- Test: `tests/viewer/main.test.ts`

**Interfaces:**
- Consumes: `parseViewerLocation()` (`src/shared/url.ts`), `getSettings()`, `saveSettings()` (`src/shared/settings.ts`), `fetchFileForViewer()` (`src/viewer/fetcher.ts`), `ViewerAdapter`, `FetchOutcome`, `FileDescriptor` (`src/shared/types.ts`).
- Produces: `mountToolbar(host, state): ToolbarHandle`, `renderErrorView(host, outcome, targetUrl, callbacks): void`, `selectAdapter(format, adapters): ViewerAdapter | null`, `bootstrapViewer(doc?: Document, win?: Window): Promise<void>`.

- [ ] **Step 1: Write failing tests in `tests/viewer/toolbar.test.ts` and `tests/viewer/main.test.ts`**

Test assertions:
1. `bootstrapViewer()` refuses rendering when `win.top !== win.self` and renders a security error notice instead of fetching `src`.
2. `bootstrapViewer()` rejects invalid/missing `?src=` URLs cleanly with `renderErrorView()`.
3. Clicking **"View Raw"** in toolbar or error view sends `{ type: 'OPEN_RAW_BYPASS', url }` via `chrome.runtime.sendMessage`.
4. `toolbar.ts` sets filename/URL text using `textContent` (never interpolating raw URL into `innerHTML`), formats human byte sizes (`1.4 MB`), toggles `data-theme` (`light`/`dark`/`system`), and cleans up adapter via `destroy()` on reload.
5. `error-view.ts` renders tailored explanation + action buttons (`"Open Directly in Browser"` for `auth-required` / `html-response` / `attachment-response`, `"Load Anyway"` calling `forceLarge: true` for `oversize`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/viewer/toolbar.test.ts tests/viewer/main.test.ts`
Expected: FAIL because `toolbar.ts`, `error-view.ts`, `registry.ts` do not exist and `main.ts` is a stub.

- [ ] **Step 3: Implement `viewer.html`, `viewer.css`, `toolbar.ts`, `error-view.ts`, `registry.ts`, `adapters/index.ts`, and `main.ts`**

Structure `viewer.html` with `<header id="cz-toolbar"></header>`, `<main id="cz-stage" tabindex="-1"></main>`, `<footer id="cz-status"></footer>`, and `<script type="module" src="./main.ts"></script>`. Design `viewer.css` with crisp light/dark CSS variables, sticky compact toolbar (`44px` height, URL pill, format badge, adapter-specific slot, theme button, Copy URL, Download, View Raw), and responsive layout. Keep `src/viewer/adapters/index.ts` exporting `DEFAULT_ADAPTERS: ViewerAdapter[] = []` initially so Tasks 8–13 plug in incrementally.

- [ ] **Step 4: Run tests, type-check, and build to verify they pass**

Run: `npx vitest run tests/viewer/toolbar.test.ts tests/viewer/main.test.ts && npm run build`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/viewer.html src/viewer/viewer.css src/viewer/components/ src/viewer/adapters/registry.ts src/viewer/adapters/index.ts src/viewer/main.ts tests/viewer/
git commit -m "feat: implement viewer shell, toolbar, theme tokens, and error fallback views"
```

---

### Task 8: PDF Viewer Adapter (`pdf-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/pdf-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (PDF layout styles)
- Test: `tests/viewer/adapters/pdf-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`), `pdfjs-dist` (`pdfjs-dist/build/pdf.worker.min.mjs?url`).
- Produces: `pdfAdapter: ViewerAdapter`, pure helper functions `clampZoom(value: number): number`, `parsePageTarget(fragment: string, maxPage: number): number | null`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/pdf-adapter.test.ts`**

Test assertions:
1. `clampZoom(0.1) === 0.25`, `clampZoom(6) === 4`, `clampZoom(1.5) === 1.5`.
2. `parsePageTarget('page=4', 10) === 4`, `parsePageTarget('page=99', 10) === 10`, `parsePageTarget('foo=bar', 10) === null`.
3. `pdfAdapter.mount()` with a mocked `pdfjsLib.getDocument` renders page containers, updates page counter + status (`Page 1 / N`), handles zoom/rotate buttons, jumps to `#page=N` from `file.fragment`, and calls `pdfDoc.destroy()` + revokes listeners on `destroy()`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/pdf-adapter.test.ts`
Expected: FAIL because `pdf-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/pdf-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Configure `pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl` using `import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'` (works under strict MV3 `worker-src 'self'`), and load via `pdfjsLib.getDocument({ data: new Uint8Array(file.arrayBuffer) })` so authenticated bytes fetched in `fetcher.ts` are never re-requested. Render pages lazily using `IntersectionObserver` so 500-page PDFs open instantaneously without allocating 500 `<canvas>` contexts upfront; include canvas + selectable text layer (`pdfjsLib.TextLayer`), search bar (`Ctrl+F` / toolbar Find button with match counter & next/prev), zoom presets (`page-width`, `page-fit`, `%`), 90° rotate, collapsible outline/bookmarks sidebar, and `window.print()` button. Handle password-protected PDFs via inline password prompt calling `onPassword`.

- [ ] **Step 4: Run tests and full build to verify `pdf.worker.min.mjs` bundles cleanly**

Run: `npx vitest run tests/viewer/adapters/pdf-adapter.test.ts && npm run build`
Expected: PASS, exit 0, `dist/assets/pdf.worker.min*.mjs` present in build output.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/pdf-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/pdf-adapter.test.ts
git commit -m "feat: add lazy-rendered PDF.js viewer adapter with search, outline, and worker bundling"
```

---

### Task 9: JSON Tree Viewer Adapter (`json-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/json-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (JSON tree styles)
- Test: `tests/viewer/adapters/json-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`).
- Produces: `jsonAdapter: ViewerAdapter`, pure helper functions `formatJsonPath(segments: (string | number)[]): string`, `filterJsonValue(value: unknown, query: string): boolean`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/json-adapter.test.ts`**

Test assertions:
1. `formatJsonPath(['users', 0, 'first-name']) === "$.users[0]['first-name']"`, `formatJsonPath(['a', 'b']) === '$.a.b'`.
2. Renders interactive collapsible tree for valid JSON, displays type/count badges (`{3}`, `[2]`), copies JSONPath or formatted value via `navigator.clipboard.writeText`, and toggles between Tree and Formatted/Raw view.
3. Escapes XSS strings like `{"<script>alert(1)</script>": "<img onerror=alert(1)>"}` cleanly via `textContent` (zero `<script>` or `<img>` elements created in DOM).
4. Falls back gracefully with clear parse-error banner + raw text view when JSON is malformed, and defaults to Raw view (with "Render Tree Anyway" button) when `byteLength > settings.textRichLimitBytes`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/json-adapter.test.ts`
Expected: FAIL because `json-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/json-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Build collapsible DOM nodes lazily (render children only when expanded beyond depth 2) so deeply nested or multi-megabyte JSON renders smoothly without blocking the main thread. Include live search filter, Expand All / Collapse All buttons, Copy Path, Copy Value, and Tree / Pretty / Raw tabs.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/viewer/adapters/json-adapter.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/json-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/json-adapter.test.ts
git commit -m "feat: add lazy JSON tree viewer adapter with path copy, search, and raw fallback"
```

---

### Task 10: Image & Safe SVG Viewer Adapter (`image-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/image-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (image viewport styles)
- Test: `tests/viewer/adapters/image-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`).
- Produces: `imageAdapter: ViewerAdapter`, pure helper `computeFitScale(naturalW: number, naturalH: number, viewW: number, viewH: number): number`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/image-adapter.test.ts`**

Test assertions:
1. `computeFitScale(2000, 1000, 1000, 800) === 0.5` and caps at `1` when image is smaller than viewport (`computeFitScale(200, 100, 1000, 800) === 1`).
2. For SVG payloads containing `<svg onload="alert(1)"><script>alert(2)</script><circle/></svg>`, renders strictly via `<img src="blob:...">` (never inserts `<svg>` or `<script>` into viewer DOM) and enables a "View SVG Source" toggle displaying escaped source text.
3. Toolbar actions update zoom (`+`, `-`, `Fit`, `100%`), 90° rotation state (`0`, `90`, `180`, `270`), background mode (`checkerboard`, `dark`, `light`), and `destroy()` revokes created `blobUrl`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/image-adapter.test.ts`
Expected: FAIL because `image-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/image-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Implement mouse-wheel cursor-centered zoom, pointer drag panning, keyboard shortcuts (`+`, `-`, `0` fit, `1` 100%, `r` rotate), status bar dimensions (`naturalWidth × naturalHeight · MIME · file size`), and background toggle.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/viewer/adapters/image-adapter.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/image-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/image-adapter.test.ts
git commit -m "feat: add image and safe blob-isolated SVG viewer adapter"
```

---

### Task 11: Markdown Viewer Adapter (`markdown-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/markdown-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (GitHub-style markdown typography)
- Test: `tests/viewer/adapters/markdown-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`), `marked`, `dompurify`, `highlight.js`.
- Produces: `markdownAdapter: ViewerAdapter`, `renderSafeMarkdown(source: string): string`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/markdown-adapter.test.ts`**

Test assertions:
1. `renderSafeMarkdown()` converts GFM headings, tables, task lists, and fenced code blocks cleanly.
2. Strips `<script>alert(1)</script>`, `<iframe src="https://evil.com">`, `onerror="..."`, and `[click](javascript:alert(1))` links via `DOMPurify`.
3. `markdownAdapter.mount()` adds `rel="noopener noreferrer"` and safe anchor handling, supports Rendered / Raw Source toggle, and respects `settings.textRichLimitBytes` fallback.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/markdown-adapter.test.ts`
Expected: FAIL because `markdown-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/markdown-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Configure `marked` with GFM (`gfm: true`, `breaks: false`), sanitize rendered HTML strictly with `DOMPurify.sanitize(html, { FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed'], FORBID_ATTR: ['style'] })`, highlight fenced `<pre><code>` blocks using `highlight.js` without allowing raw HTML script execution, and support `#heading-slug` jump from `file.fragment`.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/viewer/adapters/markdown-adapter.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/markdown-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/markdown-adapter.test.ts
git commit -m "feat: add sanitized GFM markdown viewer adapter with source toggle"
```

---

### Task 12: CSV / TSV Table Viewer Adapter (`table-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/table-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (sticky table & pagination styles)
- Test: `tests/viewer/adapters/table-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`).
- Produces: `tableAdapter: ViewerAdapter`, pure parser `parseDelimitedText(input: string, delimiter?: ',' | '\t'): { headers: string[]; rows: string[][]; delimiter: ',' | '\t' }`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/table-adapter.test.ts`**

Test assertions:
1. `parseDelimitedText()` handles RFC-4180 quoted commas, escaped `""` quotes, embedded newlines inside quotes, CRLF line endings, and auto-detects `\t` for TSV.
2. `tableAdapter.mount()` renders paginated rows (e.g. 200 rows/page), supports live row search filtering and ascending/descending column sort (numeric-aware + string fallback), escapes XSS cells via `textContent`, and supports Table / Raw toggle.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/table-adapter.test.ts`
Expected: FAIL because `table-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/table-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Implement zero-dependency RFC-4180 state-machine parser (fast and exact), sticky column headers with row index column, pagination controls (`200` rows per page so 50k-row CSVs stay 60fps), live search input, and Table / Raw toggle.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/viewer/adapters/table-adapter.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/table-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/table-adapter.test.ts
git commit -m "feat: add paginated CSV/TSV table viewer adapter with sorting and search"
```

---

### Task 13: Code / XML / YAML / Plain Text Viewer Adapter (`text-adapter.ts`)

**Files:**
- Create: `src/viewer/adapters/text-adapter.ts`
- Modify: `src/viewer/adapters/index.ts`
- Modify: `src/viewer/viewer.css` (code line-numbers & highlight theme styles)
- Test: `tests/viewer/adapters/text-adapter.test.ts`

**Interfaces:**
- Consumes: `ViewerAdapter`, `FileDescriptor`, `AdapterContext` (`src/shared/types.ts`), `highlight.js`.
- Produces: `textAdapter: ViewerAdapter`, `inferCodeLanguage(filename: string, contentType: string): string | null`.

- [ ] **Step 1: Write failing tests in `tests/viewer/adapters/text-adapter.test.ts`**

Test assertions:
1. `inferCodeLanguage('config.yaml', 'text/plain') === 'yaml'`, `inferCodeLanguage('feed.xml', 'application/xml') === 'xml'`, `inferCodeLanguage('app.ts', 'text/plain') === 'typescript'`, `inferCodeLanguage('readme.txt', 'text/plain') === null`.
2. `textAdapter.mount()` renders line numbers, supports Word Wrap toggle and Copy All button, treats `<script>` inside code/text safely without executing HTML, and skips `highlight.js` when `byteLength > settings.textRichLimitBytes` (rendering fast plain `<pre>` with a warning notice).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/viewer/adapters/text-adapter.test.ts`
Expected: FAIL because `text-adapter.ts` does not exist.

- [ ] **Step 3: Implement `src/viewer/adapters/text-adapter.ts` and register in `src/viewer/adapters/index.ts`**

Use `highlight.js/lib/core` with registered languages (`xml`, `yaml`, `json`, `javascript`, `typescript`, `css`, `bash`, `sql`, `python`, `ini`) to keep bundle size small instead of bundling all 190 languages! Escape plain text safely when language is `null` or file exceeds threshold; support `#L12` line anchor highlighting from `file.fragment`.

- [ ] **Step 4: Run tests and type-check to verify they pass**

Run: `npx vitest run tests/viewer/adapters/text-adapter.test.ts && npx tsc --noEmit`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/viewer/adapters/text-adapter.ts src/viewer/adapters/index.ts src/viewer/viewer.css tests/viewer/adapters/text-adapter.test.ts
git commit -m "feat: add code, XML, YAML, and plain-text viewer adapter with size guard"
```

---

### Task 14: Popup UI, Options Page & Full Integration Verification (`popup/*`, `options/*`)

**Files:**
- Modify: `src/popup/popup.html`
- Modify: `src/popup/popup.ts`
- Create: `src/popup/popup.css`
- Modify: `src/options/options.html`
- Modify: `src/options/options.ts`
- Create: `src/options/options.css`
- Test: `tests/ui/popup-options.test.ts`

**Interfaces:**
- Consumes: `getSettings()`, `saveSettings()`, `toggleDomainExclusion()`, `resetSettings()` (`src/shared/settings.ts`), `normalizeDomain()`, `parseViewerLocation()` (`src/shared/url.ts`), `ViewerSettings`, `ViewerFormat` (`src/shared/types.ts`).
- Produces: Complete Popup UI (global enabled switch, current-tab hostname pause/resume button—reading original hostname even when active tab is currently inside `viewer.html?src=...`, per-format checkboxes, link to Options) and Options Page (excluded domains manager, theme selector, PDF default zoom, size thresholds in MB, Reset Defaults).

- [ ] **Step 1: Write failing tests in `tests/ui/popup-options.test.ts`**

Test assertions:
1. Opening popup when active tab URL is `chrome-extension://<id>/src/viewer/viewer.html?src=https://api.example.com/a.json` resolves the active site domain as `api.example.com` (not the extension ID!) and allows toggling domain exclusion via `toggleDomainExclusion('api.example.com')`.
2. Toggling a format switch calls `saveSettings()` with updated `formats` map.
3. Adding/removing excluded domains and resetting defaults in `options.ts` validates hostnames via `normalizeDomain()` and updates `chrome.storage.sync`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/popup-options.test.ts`
Expected: FAIL because popup and options modules are still stubs.

- [ ] **Step 3: Implement `src/popup/*` and `src/options/*`**

Follow MV3 CSP strictly (external scripts only, `addEventListener` only, zero inline handlers). Keep popup compact (`340px` wide) with crisp status feedback; when user clicks "Pause on `<domain>`" while currently viewing a file in `viewer.html`, offer immediate "Reload Raw Page" or trigger tab reload cleanly.

- [ ] **Step 4: Run complete test suite, TypeScript check, production build, and inspect `dist/`**

Run: `npm test && npm run build`
Expected: All Vitest suites PASS, `tsc --noEmit` exits 0, `vite build` succeeds cleanly with `dist/manifest.json`, `dist/icons/*.png`, `dist/src/viewer/viewer.html`, `dist/src/popup/popup.html`, `dist/src/options/options.html`, and bundled PDF worker.

Manual browser smoke checklist (Chrome 128+ after loading `dist/` unpacked in `chrome://extensions`):
1. Open direct `.pdf`, `.json`, `.png`, `.svg`, `.md`, `.csv`, `.yaml`, and extensionless API JSON/image URLs -> confirm czView intercepts cleanly with zero native-viewer flash.
2. Open a `Content-Disposition: attachment` download URL and a `Content-Disposition: inline; filename="my-attachment.pdf"` URL -> confirm the first downloads normally and the second opens in czView.
3. Click **"View Raw"** inside czView -> confirm raw file loads without redirect loop.
4. Open a `text/plain`-served `.json` (e.g. `raw.githubusercontent.com`) with **Code / Plain Text** toggled OFF -> confirm JSON opens in czView while a `.txt` opens natively.

- [ ] **Step 5: Commit**

```bash
git add src/popup/ src/options/ tests/ui/popup-options.test.ts
git commit -m "feat: add popup and options UI for format toggles, domain exclusions, and viewer prefs"
```
