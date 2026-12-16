import type { ThemeMode, ToolbarAction } from '../../shared/types';

export interface ToolbarInit {
  filename: string;
  url: string;
  formatLabel: string;
  theme: ThemeMode;
  downloadDisabled?: boolean;
  onViewRaw: () => void;
  onDownload: () => void;
  onThemeCycle: () => void;
}

export interface ToolbarHandle {
  setActions: (actions: ToolbarAction[]) => void;
  setMeta: (meta: { filename?: string; url?: string; formatLabel?: string }) => void;
  setTheme: (theme: ThemeMode) => void;
  setDownloadEnabled: (enabled: boolean) => void;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function mountToolbar(host: HTMLElement, init: ToolbarInit): ToolbarHandle {
  const doc = host.ownerDocument;
  host.textContent = '';

  const left = doc.createElement('div');
  left.className = 'cz-toolbar-left';

  const badge = doc.createElement('span');
  badge.className = 'cz-badge';
  badge.dataset.role = 'format-badge';
  badge.textContent = init.formatLabel;

  const metaBox = doc.createElement('div');
  metaBox.className = 'cz-file-meta';

  const filenameEl = doc.createElement('span');
  filenameEl.className = 'cz-filename';
  filenameEl.dataset.role = 'filename';
  filenameEl.textContent = init.filename;

  const urlEl = doc.createElement('span');
  urlEl.className = 'cz-url';
  urlEl.dataset.role = 'url';
  urlEl.textContent = init.url;
  urlEl.title = init.url;

  metaBox.append(filenameEl, urlEl);
  left.append(badge, metaBox);

  const actionsContainer = doc.createElement('div');
  actionsContainer.className = 'cz-toolbar-actions';
  actionsContainer.dataset.role = 'adapter-actions';

  const right = doc.createElement('div');
  right.className = 'cz-toolbar-right';

  const copyBtn = doc.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'cz-btn';
  copyBtn.dataset.role = 'copy-url';
  copyBtn.textContent = 'Copy URL';
  copyBtn.addEventListener('click', () => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(urlEl.textContent ?? '');
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy URL';
        }, 1200);
      } catch {
        copyBtn.textContent = 'Copy Failed';
      }
    })();
  });

  const downloadBtn = doc.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'cz-btn';
  downloadBtn.dataset.role = 'download';
  downloadBtn.textContent = 'Download';
  downloadBtn.disabled = Boolean(init.downloadDisabled);
  downloadBtn.addEventListener('click', init.onDownload);

  const rawBtn = doc.createElement('button');
  rawBtn.type = 'button';
  rawBtn.className = 'cz-btn';
  rawBtn.dataset.role = 'view-raw';
  rawBtn.textContent = 'View Raw';
  rawBtn.addEventListener('click', init.onViewRaw);

  const themeBtn = doc.createElement('button');
  themeBtn.type = 'button';
  themeBtn.className = 'cz-btn';
  themeBtn.dataset.role = 'theme-toggle';
  const formatThemeLabel = (t: ThemeMode) => `Theme: ${t[0].toUpperCase()}${t.slice(1)}`;
  themeBtn.textContent = formatThemeLabel(init.theme);
  themeBtn.addEventListener('click', init.onThemeCycle);

  right.append(copyBtn, downloadBtn, rawBtn, themeBtn);
  host.append(left, actionsContainer, right);

  return {
    setActions(actions: ToolbarAction[]) {
      actionsContainer.textContent = '';
      for (const action of actions) {
        if (action.kind === 'divider') {
          const div = doc.createElement('span');
          div.className = 'cz-divider';
          actionsContainer.appendChild(div);
          continue;
        }
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = action.active ? 'cz-btn cz-btn-active' : 'cz-btn';
        btn.dataset.actionId = action.id;
        btn.textContent = action.label;
        if (action.title) btn.title = action.title;
        if (action.disabled) btn.disabled = true;
        btn.addEventListener('click', action.onClick);
        actionsContainer.appendChild(btn);
      }
    },
    setMeta(meta) {
      if (meta.filename !== undefined) filenameEl.textContent = meta.filename;
      if (meta.url !== undefined) {
        urlEl.textContent = meta.url;
        urlEl.title = meta.url;
      }
      if (meta.formatLabel !== undefined) badge.textContent = meta.formatLabel;
    },
    setTheme(theme) {
      themeBtn.textContent = formatThemeLabel(theme);
    },
    setDownloadEnabled(enabled) {
      downloadBtn.disabled = !enabled;
    },
  };
}
