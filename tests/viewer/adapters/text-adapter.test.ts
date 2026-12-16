import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import { inferCodeLanguage, textAdapter } from '../../../src/viewer/adapters/text-adapter';

describe('inferCodeLanguage', () => {
  it('maps filename extensions and XML/YAML/JS/CSS MIME types accurately', () => {
    expect(inferCodeLanguage('config.yaml', 'text/plain')).toBe('yaml');
    expect(inferCodeLanguage('feed.xml', 'application/xml')).toBe('xml');
    expect(inferCodeLanguage('app.ts', 'text/plain')).toBe('typescript');
    expect(inferCodeLanguage('styles.css', 'text/css')).toBe('css');
    expect(inferCodeLanguage('readme.txt', 'text/plain')).toBeNull();
  });
});

describe('textAdapter', () => {
  it('renders line numbers, treats script text safely, toggles wrap, and copies source', () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const container = document.createElement('main');
    let actions: { id: string; onClick: () => void }[] = [];
    const code = 'const msg = "<script>alert(1)</script>";\nconsole.log(msg);';

    const mounted = textAdapter.mount(
      container,
      {
        url: 'https://example.com/app.ts',
        fragment: 'L2',
        filename: 'app.ts',
        contentType: 'text/plain',
        format: 'text',
        byteLength: code.length,
        text: code,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    expect(container.querySelectorAll('script')).toHaveLength(0);
    expect(container.querySelectorAll('.cz-code-line')).toHaveLength(2);
    expect(container.querySelector('[data-line="2"]')?.classList.contains('cz-line-target')).toBe(
      true
    );

    actions.find((a) => a.id === 'text-wrap')?.onClick();
    expect(container.querySelector('.cz-code-shell')?.classList.contains('cz-wrap')).toBe(true);

    actions.find((a) => a.id === 'text-copy')?.onClick();
    expect(writeText).toHaveBeenCalledWith(code);

    mounted.destroy();
  });

  it('skips syntax highlighting above textRichLimitBytes and renders fast plain pre', () => {
    const container = document.createElement('main');
    textAdapter.mount(
      container,
      {
        url: 'https://example.com/huge.yaml',
        fragment: '',
        filename: 'huge.yaml',
        contentType: 'application/yaml',
        format: 'text',
        byteLength: DEFAULT_SETTINGS.textRichLimitBytes + 100,
        text: 'key: value\n',
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    );

    expect(container.querySelector('.cz-notice')?.textContent).toMatch(/highlighting disabled/i);
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe('key: value\n');
  });
});
