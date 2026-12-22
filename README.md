<div align="center">
  <img src="public/icons/icon-128.png" alt="czView Logo" width="88" height="88" />
  <h1>czView</h1>
  <p>
    <strong>Default Chromium Manifest V3 viewer for direct HTTP/HTTPS and local <code>file:///</code> PDF, JSON, Lottie, Image, Markdown, CSV/TSV, and Code links</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Manifest-V3-047857?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Chromium-%3E%3D%20128-1E293B?style=flat-square" alt="Chromium 128+" />
    <img src="https://img.shields.io/badge/Stack-TypeScript%20%7C%20Vite%20%7C%20CRXJS-0F172A?style=flat-square" alt="Tech Stack" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-059669?style=flat-square" alt="MIT License" />
    </a>
  </p>
</div>

---

**czView** turns direct browser navigations to supported remote (`http://`, `https://`) and local (`file:///`) files into a clean, local, theme-aware viewer powered by Manifest V3 `declarativeNetRequest` `responseHeaders` matching and guarded local-file navigation routing—while leaving regular HTML pages, directories, and `Content-Disposition: attachment` downloads untouched.

---

## Features

- **Automatic Direct-Link Routing (DNR)**: Matches `application/pdf`, JSON (`application/json`, `*+json`, `text/json`), `image/*`, Markdown, CSV/TSV, XML/YAML/TOML/JS/CSS/plain-text responses, and `text/plain` extension fallbacks using Chrome 128+ `declarativeNetRequestWithHostAccess` rules.
- **PDF Viewer (PDF.js)**: Bundled local PDF worker (`worker-src 'self'`), continuous lazy page rendering, text layer selection, keyword search with match highlights and previous/next cycling, document outline sidebar, rotation, zoom presets (`page-width`, `page-fit`, `100%`), and print trigger.
- **JSON & Auto-Play Lottie Viewer**:
  - Interactive lazy JSON tree with SVG chevrons, centered guide lines, key/value filtering, **Expand All / Collapse All**, one-click **Path** / **Value** / **Copy JSON** actions, plus **Pretty** and **Raw** modes.
  - Automatic detection of **Lottie JSON** animations (`fr`, `ip`, `op`, `w`, `h`, `layers`), auto-playing immediately in a CSP-safe SVG player (`lottie_light`) with Play/Pause (`Space`), Restart (`R`), frame stepping (`-1f`/`+1f`), timeline scrubber, Loop toggle (`L`), playback direction & speed (`0.25x`–`2x`), `Fit` / `100%` zoom, and `checker` / `dark` / `light` stage backgrounds.
- **Image & Safe SVG Viewer**: Viewport-centered zoom/pan canvas, clean 90° rotation controls (`↺` / `↻`), background cycling (`checker` / `dark` / `light`), keyboard shortcuts, and blob-isolated SVG rendering with source toggle.
- **Markdown Viewer**: Sanitized GitHub-Flavored Markdown (`marked` + `DOMPurify`) with Raw source toggle and oversize guard.
- **CSV / TSV Table Viewer**: RFC-4180 style delimiter parsing, column sorting, filtering, pagination (200 rows/page), and raw toggle.
- **Code & Plain Text Viewer**: Syntax highlighting (`highlight.js`) with line numbers, word wrap toggle, and configurable size guards (`textRichLimitBytes` / `maxTextBytes`).
- **Local File Support (`file:///`)**: Opens supported local PDF, JSON/Lottie, Image/SVG, Markdown, CSV/TSV, XML/YAML/Code, and plain-text files when **"Allow access to file URLs"** is enabled in Extension Details.
- **Per-Site Controls & Raw Bypass**: Popup & Options pages for toggling formats, excluded domains, theme (`system` / `light` / `dark`), and one-click **View Raw** tab-scoped bypass.

---

## Installation

### From GitHub Releases (Recommended)

1. Download the latest `czview-v*-chrome.zip` archive from the [Releases](https://github.com/cyberzilla/czView/releases) page.
2. Extract the `.zip` archive into a local folder (containing `manifest.json`).
3. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder (or `dist/` when building from source).
5. *(Optional for local `file:///` files)* Click **Details** on czView and turn on **Allow access to file URLs**.

### Build from Source

Prerequisites: **Node.js** `>= 20` (CI runs Node 24) and **npm**.

```bash
git clone https://github.com/cyberzilla/czView.git
cd czView
npm install
npm run build
```

Then open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/`.

To also produce a distributable `.zip` and `SHA256SUMS.txt` in `release/`:

```bash
npm run package
```

---

## Scripts Reference

| Script | Description |
| :--- | :--- |
| `npm run dev` | Starts Vite development build with `@crxjs/vite-plugin`. |
| `npm run typecheck` | Runs TypeScript strict type checking (`tsc --noEmit`). |
| `npm test` | Runs all Vitest test suites (`tests/**/*.test.ts`). |
| `npm run build` | Type-checks and builds production MV3 assets into `dist/`. |
| `npm run package` | Builds `dist/`, validates MV3 manifest & CSP safety, and packs `release/czview-v<version>-chrome.zip` + `SHA256SUMS.txt`. |
| `npm run icons` | Regenerates `public/icons/*.png` from `assets/Glossy Document Eye Orbit Icon.png`. |

---

## Project Structure

```text
czView/
├── .github/workflows/        # CI verification & automated GitHub Release workflows
├── public/icons/             # Extension PNG icons (16, 32, 48, 128 px)
├── scripts/                  # Icon generator & MV3 zip packaging script
├── src/
│   ├── background/           # DNR rule builder, tab-scoped raw bypass, service worker
│   ├── options/              # Full settings page (formats, excluded domains, limits)
│   ├── popup/                # Quick extension/domain/format toggles
│   ├── shared/               # Types, MIME/URL format detection, settings storage
│   └── viewer/               # Toolbar, guarded fetcher, and format adapters (PDF, JSON/Lottie, Image, Markdown, Table, Text)
└── tests/                    # Vitest unit & integration specs
```

---

## License

This project is licensed under the [MIT License](./LICENSE).
