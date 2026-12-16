import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import ini from 'highlight.js/lib/languages/ini';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import type { AdapterContext, FileDescriptor, MountedAdapter, ViewerAdapter } from '../../shared/types';
import { formatBytes } from '../components/toolbar';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('css', css);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('python', python);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);

const EXT_TO_LANG: Record<string, string> = {
  xml: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  rss: 'xml',
  atom: 'xml',
  plist: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  conf: 'ini',
  env: 'ini',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  tsx: 'typescript',
  css: 'css',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  py: 'python',
  json: 'json',
};

export function inferCodeLanguage(filename: string, contentType: string): string | null {
  const cleanName = filename.split('?')[0].toLowerCase();
  const dotIdx = cleanName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < cleanName.length - 1) {
    const ext = cleanName.slice(dotIdx + 1);
    if (EXT_TO_LANG[ext]) return EXT_TO_LANG[ext];
  }

  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (mime === 'text/xml' || mime === 'application/xml' || mime.endsWith('+xml')) return 'xml';
  if (mime.includes('yaml')) return 'yaml';
  if (mime.includes('toml')) return 'ini';
  if (mime.includes('javascript')) return 'javascript';
  if (mime === 'text/css') return 'css';
  return null;
}

function parseTargetLine(fragment: string): number | null {
  const match = fragment.match(/^L(\d+)$/i);
  if (!match) return null;
  const line = Number.parseInt(match[1], 10);
  return Number.isFinite(line) && line >= 1 ? line : null;
}

function sanitizeHighlightedHtml(html: string, doc: Document): DocumentFragment {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  const fragment = doc.createDocumentFragment();
  for (const node of Array.from(tpl.content.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      fragment.appendChild(doc.createTextNode(node.textContent ?? ''));
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const span = doc.createElement('span');
      if (el.className) span.className = el.className;
      span.textContent = el.textContent ?? '';
      fragment.appendChild(span);
    }
  }
  return fragment;
}

export const textAdapter: ViewerAdapter = {
  format: 'text',
  label: 'Text / Code',
  mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
    const doc = container.ownerDocument;
    const rawText = file.text ?? '';
    const language = inferCodeLanguage(file.filename, file.contentType);
    const isOversize = (file.byteLength ?? rawText.length) > ctx.settings.textRichLimitBytes;
    const targetLine = parseTargetLine(file.fragment);

    let wrap = false;
    let mode: 'formatted' | 'raw' = isOversize ? 'raw' : 'formatted';

    const shell = doc.createElement('div');
    shell.className = 'cz-code-shell';

    const noticeHost = doc.createElement('div');
    const codeHost = doc.createElement('div');
    codeHost.className = 'cz-code-host';

    shell.append(noticeHost, codeHost);
    container.textContent = '';
    container.appendChild(shell);

    const copyAll = () => {
      void (async () => {
        try {
          await navigator.clipboard?.writeText(rawText);
        } catch {
          // Ignore clipboard errors in headless environments
        }
      })();
    };

    const syncActions = () => {
      ctx.onHeaderActions([
        {
          id: 'text-mode-formatted',
          label: 'Formatted',
          active: mode === 'formatted',
          disabled: isOversize,
          onClick: () => {
            mode = 'formatted';
            render();
          },
        },
        {
          id: 'text-mode-raw',
          label: 'Raw',
          active: mode === 'raw',
          onClick: () => {
            mode = 'raw';
            render();
          },
        },
        { kind: 'divider', id: 'text-div-1' },
        {
          id: 'text-wrap',
          label: 'Wrap',
          active: wrap,
          onClick: () => {
            wrap = !wrap;
            shell.classList.toggle('cz-wrap', wrap);
            syncActions();
          },
        },
        {
          id: 'text-copy',
          label: 'Copy All',
          onClick: copyAll,
        },
      ]);
    };

    const render = () => {
      noticeHost.textContent = '';
      if (isOversize) {
        const notice = doc.createElement('div');
        notice.className = 'cz-notice';
        notice.textContent = `Large file (${formatBytes(file.byteLength)}): syntax highlighting disabled to keep the tab fast.`;
        noticeHost.appendChild(notice);
      }

      syncActions();
      shell.classList.toggle('cz-wrap', wrap);
      codeHost.textContent = '';

      const lines = rawText.split(/\r?\n/);

      if (mode === 'raw' || isOversize) {
        const pre = doc.createElement('pre');
        pre.className = 'cz-code-raw cz-text-raw';
        pre.textContent = rawText;
        codeHost.appendChild(pre);
      } else {
        const table = doc.createElement('div');
        table.className = 'cz-code-lines';

        lines.forEach((lineText, idx) => {
          const lineNum = idx + 1;
          const row = doc.createElement('div');
          row.className = 'cz-code-line';
          row.dataset.line = String(lineNum);
          if (targetLine === lineNum) {
            row.classList.add('cz-line-target');
          }

          const numEl = doc.createElement('span');
          numEl.className = 'cz-line-num';
          numEl.textContent = String(lineNum);

          const codeEl = doc.createElement('code');
          codeEl.className = 'cz-line-code';
          if (language && lineText.length <= 2000) {
            try {
              const highlighted = hljs.highlight(lineText, {
                language,
                ignoreIllegals: true,
              });
              codeEl.appendChild(sanitizeHighlightedHtml(highlighted.value, doc));
            } catch {
              codeEl.textContent = lineText;
            }
          } else {
            codeEl.textContent = lineText;
          }

          row.append(numEl, codeEl);
          table.appendChild(row);
        });

        codeHost.appendChild(table);
        if (targetLine !== null) {
          const el = table.querySelector(`[data-line="${targetLine}"]`) as HTMLElement | null;
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'auto', block: 'center' });
          }
        }
      }

      ctx.onStatusChange(
        `${language ? language.toUpperCase() : 'PLAIN'} · ${lines.length} lines · ${formatBytes(file.byteLength)}`
      );
    };

    render();

    return {
      destroy: () => {
        codeHost.textContent = '';
      },
    };
  },
};
