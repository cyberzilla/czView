import { describe, expect, it, vi } from 'vitest';
import { formatBytes, mountToolbar } from '../../src/viewer/components/toolbar';

describe('formatBytes', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(null)).toBe('Unknown size');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});

describe('mountToolbar', () => {
  it('renders raw filename/URL safely via textContent and wires View Raw / Theme / Actions', () => {
    const host = document.createElement('header');
    const onViewRaw = vi.fn();
    const onDownload = vi.fn();
    const onThemeCycle = vi.fn();
    const onAdapterClick = vi.fn();

    const handle = mountToolbar(host, {
      filename: '<img onerror=alert(1)>',
      url: 'https://example.com/<script>alert(1)</script>',
      formatLabel: 'JSON',
      theme: 'dark',
      onViewRaw,
      onDownload,
      onThemeCycle,
    });

    expect(host.querySelectorAll('img, script')).toHaveLength(0);
    expect(host.querySelector('[data-role="filename"]')?.textContent).toBe('<img onerror=alert(1)>');
    expect(host.querySelector('[data-role="url"]')?.textContent).toBe(
      'https://example.com/<script>alert(1)</script>'
    );

    handle.setActions([{ id: 'expand', label: 'Expand All', onClick: onAdapterClick }]);
    (host.querySelector('[data-action-id="expand"]') as HTMLButtonElement).click();
    expect(onAdapterClick).toHaveBeenCalledTimes(1);

    (host.querySelector('[data-role="view-raw"]') as HTMLButtonElement).click();
    expect(onViewRaw).toHaveBeenCalledTimes(1);

    (host.querySelector('[data-role="download"]') as HTMLButtonElement).click();
    expect(onDownload).toHaveBeenCalledTimes(1);

    (host.querySelector('[data-role="theme-toggle"]') as HTMLButtonElement).click();
    expect(onThemeCycle).toHaveBeenCalledTimes(1);
  });
});
