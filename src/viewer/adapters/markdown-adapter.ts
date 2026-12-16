import DOMPurify from 'dompurify';
import { marked } from 'marked';
import type { AdapterContext, FileDescriptor, MountedAdapter, ViewerAdapter } from '../../shared/types';
import { formatBytes } from '../components/toolbar';

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-');
}

export function renderSafeMarkdown(source: string): string {
  const rawHtml = marked.parse(source, {
    gfm: true,
    breaks: false,
    async: false,
  });
  return DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['style'],
  });
}

export const markdownAdapter: ViewerAdapter = {
  format: 'markdown',
  label: 'Markdown',
  mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
    const doc = container.ownerDocument;
    const rawText = file.text ?? '';
    const isOversize = (file.byteLength ?? rawText.length) > ctx.settings.textRichLimitBytes;
    let mode: 'rendered' | 'raw' = isOversize ? 'raw' : 'rendered';
    let forceRich = false;

    const shell = doc.createElement('div');
    shell.className = 'cz-md-shell';
    const noticeHost = doc.createElement('div');
    const bodyHost = doc.createElement('div');
    bodyHost.className = 'cz-md-host';

    shell.append(noticeHost, bodyHost);
    container.textContent = '';
    container.appendChild(shell);

    const syncActions = () => {
      ctx.onHeaderActions([
        {
          id: 'md-mode-rendered',
          label: 'Rendered',
          active: mode === 'rendered',
          onClick: () => {
            mode = 'rendered';
            render();
          },
        },
        {
          id: 'md-mode-raw',
          label: 'Raw',
          active: mode === 'raw',
          onClick: () => {
            mode = 'raw';
            render();
          },
        },
      ]);
    };

    const render = () => {
      noticeHost.textContent = '';
      if (isOversize && !forceRich && mode === 'raw') {
        const notice = doc.createElement('div');
        notice.className = 'cz-notice';
        const msg = doc.createElement('span');
        msg.textContent = `Large Markdown (${formatBytes(file.byteLength)}) opened in raw mode.`;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'cz-btn cz-btn-primary';
        btn.dataset.role = 'render-md-anyway';
        btn.textContent = 'Render Markdown Anyway';
        btn.addEventListener('click', () => {
          forceRich = true;
          mode = 'rendered';
          render();
        });
        notice.append(msg, btn);
        noticeHost.appendChild(notice);
      }

      syncActions();
      bodyHost.textContent = '';

      if (mode === 'raw') {
        const pre = doc.createElement('pre');
        pre.className = 'cz-code-raw cz-md-raw';
        pre.textContent = rawText;
        bodyHost.appendChild(pre);
      } else {
        const article = doc.createElement('article');
        article.className = 'cz-markdown-body';
        article.innerHTML = renderSafeMarkdown(rawText);

        for (const anchor of article.querySelectorAll('a')) {
          anchor.setAttribute('rel', 'noopener noreferrer');
          const href = anchor.getAttribute('href') ?? '';
          if (/^https?:/i.test(href)) {
            anchor.setAttribute('target', '_blank');
          }
        }

        for (const heading of article.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
          if (!heading.id) {
            heading.id = slugifyHeading(heading.textContent ?? '');
          }
        }

        bodyHost.appendChild(article);

        if (file.fragment) {
          const target = article.querySelector(`#${CSS.escape(file.fragment)}`) as HTMLElement | null;
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: 'auto', block: 'start' });
          }
        }
      }

      const lineCount = rawText ? rawText.split(/\r?\n/).length : 0;
      ctx.onStatusChange(`Markdown · ${lineCount} lines · ${formatBytes(file.byteLength)}`);
    };

    render();

    return {
      destroy: () => {
        bodyHost.textContent = '';
      },
    };
  },
};
