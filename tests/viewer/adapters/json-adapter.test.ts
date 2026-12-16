import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import {
  filterJsonValue,
  formatJsonPath,
  jsonAdapter,
} from '../../../src/viewer/adapters/json-adapter';

describe('JSON adapter helpers', () => {
  it('formats standard and bracketed JSONPath expressions', () => {
    expect(formatJsonPath(['users', 0, 'first-name'])).toBe("$.users[0]['first-name']");
    expect(formatJsonPath(['a', 'b'])).toBe('$.a.b');
    expect(formatJsonPath([])).toBe('$');
  });

  it('filters JSON trees recursively by key or primitive value', () => {
    const data = { users: [{ name: 'Alice', role: 'admin' }, { name: 'Bob', role: 'guest' }] };
    expect(filterJsonValue(data, 'alice')).toBe(true);
    expect(filterJsonValue(data, 'role')).toBe(true);
    expect(filterJsonValue(data, 'nonexistent')).toBe(false);
  });
});

describe('jsonAdapter', () => {
  it('renders tree nodes safely without executing XSS strings and supports copy/mode toggles', () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const container = document.createElement('main');
    const statuses: string[] = [];
    let actions: { id: string; label: string; onClick: () => void }[] = [];

    const payload = JSON.stringify({
      '<script>alert(1)</script>': '<img onerror=alert(1)>',
      nested: { count: 42 },
    });

    const mounted = jsonAdapter.mount(
      container,
      {
        url: 'https://api.example.com/data.json',
        fragment: '',
        filename: 'data.json',
        contentType: 'application/json',
        format: 'json',
        byteLength: payload.length,
        text: payload,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: (s) => statuses.push(s),
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    expect(container.querySelectorAll('script, img')).toHaveLength(0);
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img onerror=alert(1)>');
    expect(statuses.at(-1)).toContain('JSON');

    const copyPathBtn = container.querySelector('[data-role="copy-path"]') as HTMLButtonElement | null;
    expect(copyPathBtn).not.toBeNull();
    copyPathBtn?.click();
    expect(writeText).toHaveBeenCalled();

    const rawToggle = actions.find((a) => a.id === 'json-mode-raw');
    expect(rawToggle).toBeDefined();
    rawToggle?.onClick();
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe(payload);

    mounted.destroy();
  });

  it('falls back to raw text with parse notice on invalid JSON or oversize payloads', () => {
    const container = document.createElement('main');
    jsonAdapter.mount(
      container,
      {
        url: 'https://api.example.com/broken.json',
        fragment: '',
        filename: 'broken.json',
        contentType: 'application/json',
        format: 'json',
        byteLength: 10,
        text: '{invalid',
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    );
    expect(container.querySelector('.cz-notice')?.textContent).toMatch(/Invalid JSON/i);
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe('{invalid');

    const hugeContainer = document.createElement('main');
    const bigJson = JSON.stringify({ items: [1, 2, 3] });
    jsonAdapter.mount(
      hugeContainer,
      {
        url: 'https://api.example.com/huge.json',
        fragment: '',
        filename: 'huge.json',
        contentType: 'application/json',
        format: 'json',
        byteLength: DEFAULT_SETTINGS.textRichLimitBytes + 100,
        text: bigJson,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    );
    expect(hugeContainer.querySelector('[data-role="render-tree-anyway"]')).not.toBeNull();
    expect(hugeContainer.querySelector('pre.cz-code-raw')?.textContent).toBe(bigJson);
  });
});
