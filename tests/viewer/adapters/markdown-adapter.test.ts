import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import {
  markdownAdapter,
  renderSafeMarkdown,
} from '../../../src/viewer/adapters/markdown-adapter';

describe('renderSafeMarkdown', () => {
  it('converts GFM headings, tables, task lists, and fenced code blocks', () => {
    const html = renderSafeMarkdown(
      '# Title\n\n- [x] Done\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = 1;\n```'
    );
    expect(html).toContain('<h1');
    expect(html).toContain('<table>');
    expect(html).toContain('<input');
    expect(html).toContain('<pre>');
  });

  it('strips scripts, iframes, inline event handlers, and javascript: links', () => {
    const unsafe = [
      '# Safe Heading',
      '<script>alert(1)</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="x" onerror="alert(2)">',
      '[Click me](javascript:alert(3))',
    ].join('\n\n');

    const safeHtml = renderSafeMarkdown(unsafe);
    const holder = document.createElement('div');
    holder.innerHTML = safeHtml;

    expect(holder.querySelectorAll('script, iframe')).toHaveLength(0);
    const img = holder.querySelector('img');
    expect(img?.getAttribute('onerror')).toBeNull();
    const anchor = holder.querySelector('a');
    expect(anchor?.getAttribute('href') ?? '').not.toMatch(/^javascript:/i);
  });
});

describe('markdownAdapter', () => {
  it('renders sanitized markdown, toggles Raw source, and respects textRichLimitBytes', () => {
    const container = document.createElement('main');
    let actions: { id: string; onClick: () => void }[] = [];

    const md = '# Hello\n\n[Docs](https://example.com)';
    const mounted = markdownAdapter.mount(
      container,
      {
        url: 'https://example.com/README.md',
        fragment: '',
        filename: 'README.md',
        contentType: 'text/markdown',
        format: 'markdown',
        byteLength: md.length,
        text: md,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    expect(container.querySelector('.cz-markdown-body h1')?.textContent).toBe('Hello');
    const link = container.querySelector('.cz-markdown-body a') as HTMLAnchorElement | null;
    expect(link?.getAttribute('rel')).toContain('noopener');

    actions.find((a) => a.id === 'md-mode-raw')?.onClick();
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe(md);
    mounted.destroy();

    const bigContainer = document.createElement('main');
    markdownAdapter.mount(
      bigContainer,
      {
        url: 'https://example.com/HUGE.md',
        fragment: '',
        filename: 'HUGE.md',
        contentType: 'text/markdown',
        format: 'markdown',
        byteLength: DEFAULT_SETTINGS.textRichLimitBytes + 50,
        text: '# Big',
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    );
    expect(bigContainer.querySelector('pre.cz-code-raw')?.textContent).toBe('# Big');
    expect(bigContainer.querySelector('[data-role="render-md-anyway"]')).not.toBeNull();
  });
});
