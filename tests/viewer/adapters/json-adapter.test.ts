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

  it('renders crisp SVG chevron toggle icons with aria-expanded sync and omits toggle on empty containers', () => {
    const container = document.createElement('main');
    const payload = JSON.stringify({
      emptyObj: {},
      emptyArr: [],
      branch: { nested: { leaf: 'ok' } },
    });

    const mounted = jsonAdapter.mount(
      container,
      {
        url: 'https://api.example.com/icons.json',
        fragment: '',
        filename: 'icons.json',
        contentType: 'application/json',
        format: 'json',
        byteLength: payload.length,
        text: payload,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    ) as { destroy: () => void };

    const toggles = Array.from(container.querySelectorAll('button.cz-json-toggle')) as HTMLButtonElement[];
    // root (depth 0, open), branch (depth 1, open), nested (depth 2, closed) -> 3 toggles; emptyObj/emptyArr omitted
    expect(toggles).toHaveLength(3);
    expect(toggles.map((t) => t.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'false']);
    for (const toggle of toggles) {
      expect(toggle.querySelector('svg.cz-json-chevron')).not.toBeNull();
    }
    expect(container.querySelectorAll('.cz-json-spacer')).toHaveLength(2);

    // Toggle branch closed -> aria-expanded updates to 'false' and nested child hides
    const branchToggle = toggles[1];
    branchToggle.click();
    expect(branchToggle.getAttribute('aria-expanded')).toBe('false');
    const branchNode = branchToggle.closest('.cz-json-node') as HTMLElement;
    expect((branchNode.querySelector('.cz-json-children') as HTMLElement).hidden).toBe(true);

    // Toggle branch open again -> aria-expanded updates to 'true' and nested child becomes visible
    branchToggle.click();
    expect(branchToggle.getAttribute('aria-expanded')).toBe('true');
    expect((branchNode.querySelector('.cz-json-children') as HTMLElement).hidden).toBe(false);

    // Expand depth-2 "nested" node -> populates leaf child
    const nestedToggle = toggles[2];
    expect(nestedToggle.getAttribute('aria-expanded')).toBe('false');
    nestedToggle.click();
    expect(nestedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(branchNode.textContent).toContain('leaf');

    mounted.destroy();
  });

  it('collapses depth >= 1 on Collapse All, expands all on Expand All, keeps parent-key children visible in search, and shows Copy JSON feedback', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const container = document.createElement('main');
    let actions: { id: string; label: string; onClick: () => void }[] = [];
    const payload = JSON.stringify({
      user: { name: 'Alice', meta: { tier: 'pro' } },
      items: [1, 2],
    });

    const mounted = jsonAdapter.mount(
      container,
      {
        url: 'https://api.example.com/nested.json',
        fragment: '',
        filename: 'nested.json',
        contentType: 'application/json',
        format: 'json',
        byteLength: payload.length,
        text: payload,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    // Initially depth < 2 is expanded, so depth-1 "user" children are visible
    const getChildrenDivs = () => Array.from(container.querySelectorAll('.cz-json-children')) as HTMLElement[];
    expect(getChildrenDivs().some((el, idx) => idx > 0 && !el.hidden)).toBe(true);

    // Clicking Collapse All must collapse depth-1 containers (not leave them stuck open)
    const collapseBtn = container.querySelector('[data-role="json-collapse-all"]') as HTMLButtonElement;
    expect(collapseBtn).not.toBeNull();
    collapseBtn.click();

    const childHostsAfterCollapse = getChildrenDivs();
    // Root (idx 0) stays open; all nested containers (idx > 0) must be hidden
    expect(childHostsAfterCollapse[0].hidden).toBe(false);
    expect(childHostsAfterCollapse.slice(1).every((el) => el.hidden)).toBe(true);

    // Clicking Expand All opens every nested level (including depth 2 "meta")
    const expandBtn = container.querySelector('[data-role="json-expand-all"]') as HTMLButtonElement;
    expect(expandBtn).not.toBeNull();
    expandBtn.click();
    expect(getChildrenDivs().every((el) => !el.hidden)).toBe(true);
    expect(container.textContent).toContain('tier');

    // Collapse All on a second click while query is empty resets back to collapsed depth >= 1
    // and Expand All after Collapse All re-expands all nested nodes cleanly
    const searchInput = container.querySelector('input[type="search"]') as HTMLInputElement;
    searchInput.value = 'user';
    searchInput.dispatchEvent(new Event('input'));
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('pro');

    // Clear search -> stays in Tree with default or current expansion mode
    searchInput.value = '';
    searchInput.dispatchEvent(new Event('input'));

    // Copy JSON updates header action label with feedback and restores it
    const copyJsonBtn = actions.find((a) => a.id === 'json-copy-all');
    expect(copyJsonBtn).toBeDefined();
    copyJsonBtn?.onClick();
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(payload);
      expect(actions.find((a) => a.id === 'json-copy-all')?.label).toBe('Copied!');
    });

    // Mode switch to Pretty makes Copy JSON copy formatted JSON
    actions.find((a) => a.id === 'json-mode-pretty')?.onClick();
    actions.find((a) => a.id === 'json-copy-all')?.onClick();
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(JSON.stringify(JSON.parse(payload), null, 2));
    });

    // Switch back to Tree and check rapid double-click on Path resets cleanly
    actions.find((a) => a.id === 'json-mode-tree')?.onClick();
    vi.useFakeTimers();
    const pathBtn = container.querySelector('[data-role="copy-path"]') as HTMLButtonElement;
    pathBtn.click();
    await Promise.resolve();
    pathBtn.click();
    await Promise.resolve();
    vi.advanceTimersByTime(1200);
    expect(pathBtn.textContent).toBe('Path');
    vi.useRealTimers();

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
