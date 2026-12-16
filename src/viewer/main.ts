import type { MountedAdapter, ThemeMode, ViewerAdapter } from '../shared/types';
import { getSettings, saveSettings } from '../shared/settings';
import { extractFilename, parseViewerLocation } from '../shared/url';
import { fetchFileForViewer } from './fetcher';
import { formatBytes, mountToolbar } from './components/toolbar';
import { renderErrorView } from './components/error-view';
import { selectAdapter } from './adapters/registry';
import { DEFAULT_ADAPTERS } from './adapters/index';

export interface BootstrapOptions {
  fetchImpl?: typeof fetch;
  adapters?: readonly ViewerAdapter[];
}

const THEME_CYCLE: ThemeMode[] = ['system', 'light', 'dark'];

function applyTheme(doc: Document, theme: ThemeMode): void {
  doc.documentElement.dataset.theme = theme;
}

async function openRawBypass(url: string): Promise<void> {
  await chrome.runtime.sendMessage({
    type: 'OPEN_RAW_BYPASS',
    url,
  });
}

function triggerDownload(doc: Document, url: string, filename: string): void {
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  doc.body.appendChild(link);
  link.click();
  link.remove();
}

export async function bootstrapViewer(
  doc: Document = document,
  win: Window = window,
  options: BootstrapOptions = {}
): Promise<MountedAdapter | null> {
  const toolbarHost = doc.getElementById('cz-toolbar');
  const stageHost = doc.getElementById('cz-stage');
  const statusHost = doc.getElementById('cz-status');
  if (!toolbarHost || !stageHost || !statusHost) {
    return null;
  }

  if (win.top !== win.self) {
    renderErrorView(
      stageHost,
      {
        kind: 'iframe-blocked',
        message: 'czView refuses to render inside embedded frames for security.',
      },
      null,
      { onOpenRaw: () => {} }
    );
    return null;
  }

  const parsed = parseViewerLocation(win.location.href);
  if (!parsed) {
    renderErrorView(
      stageHost,
      {
        kind: 'invalid-url',
        message: 'Invalid or missing HTTP/HTTPS file URL.',
      },
      null,
      { onOpenRaw: () => {} }
    );
    return null;
  }

  let settings = await getSettings();
  applyTheme(doc, settings.theme);

  const initialFilename = extractFilename(parsed.src);
  doc.title = `${initialFilename} — czView`;

  const toolbar = mountToolbar(toolbarHost, {
    filename: initialFilename,
    url: parsed.src,
    formatLabel: 'Loading',
    theme: settings.theme,
    onViewRaw: () => {
      void openRawBypass(parsed.src);
    },
    onDownload: () => {
      triggerDownload(doc, parsed.src, initialFilename);
    },
    onThemeCycle: () => {
      const nextIdx = (THEME_CYCLE.indexOf(settings.theme) + 1) % THEME_CYCLE.length;
      const nextTheme = THEME_CYCLE[nextIdx];
      settings = { ...settings, theme: nextTheme };
      applyTheme(doc, nextTheme);
      toolbar.setTheme(nextTheme);
      void saveSettings({ theme: nextTheme });
    },
  });

  let activeMounted: MountedAdapter | null = null;
  const adapters = options.adapters ?? DEFAULT_ADAPTERS;

  const loadFile = async (forceLarge = false): Promise<void> => {
    activeMounted?.destroy();
    activeMounted = null;
    toolbar.setActions([]);
    statusHost.textContent = 'Fetching file...';

    const loading = doc.createElement('div');
    loading.className = 'cz-loading';
    loading.textContent = `Loading ${initialFilename}...`;
    stageHost.textContent = '';
    stageHost.appendChild(loading);

    const outcome = await fetchFileForViewer(parsed.src, parsed.fragment, settings, {
      forceLarge,
      fetchImpl: options.fetchImpl,
    });

    if (outcome.kind !== 'ready') {
      toolbar.setMeta({ formatLabel: 'Blocked' });
      statusHost.textContent = outcome.message;
      renderErrorView(stageHost, outcome, parsed.src, {
        onOpenRaw: () => {
          void openRawBypass(parsed.src);
        },
        onForceLoadLarge:
          outcome.kind === 'oversize'
            ? () => {
                void loadFile(true);
              }
            : undefined,
        onRetry:
          outcome.kind === 'network-error'
            ? () => {
                void loadFile(forceLarge);
              }
            : undefined,
      });
      return;
    }

    const { file } = outcome;
    const adapter = selectAdapter(file.format, adapters);
    toolbar.setMeta({
      filename: file.filename,
      formatLabel: adapter?.label ?? file.format.toUpperCase(),
    });
    doc.title = `${file.filename} — czView`;

    if (!adapter) {
      statusHost.textContent = `${file.contentType} · ${formatBytes(file.byteLength)}`;
      renderErrorView(
        stageHost,
        {
          kind: 'missing-adapter',
          message: `No viewer adapter registered for format "${file.format}".`,
        },
        parsed.src,
        {
          onOpenRaw: () => {
            void openRawBypass(parsed.src);
          },
        }
      );
      return;
    }

    stageHost.textContent = '';
    statusHost.textContent = `${file.contentType} · ${formatBytes(file.byteLength)}`;

    activeMounted = await adapter.mount(stageHost, file, {
      settings,
      onStatusChange: (text) => {
        statusHost.textContent = text;
      },
      onHeaderActions: (actions) => {
        toolbar.setActions(actions);
      },
    });
  };

  await loadFile(false);

  return {
    destroy: () => {
      activeMounted?.destroy();
      activeMounted = null;
    },
  };
}

if (typeof window !== 'undefined' && window.location.pathname.endsWith('/viewer.html')) {
  void bootstrapViewer();
}
