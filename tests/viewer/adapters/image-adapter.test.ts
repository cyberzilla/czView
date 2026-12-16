import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import { computeFitScale, imageAdapter } from '../../../src/viewer/adapters/image-adapter';

describe('computeFitScale', () => {
  it('scales down large images to fit viewport and caps small images at 1', () => {
    expect(computeFitScale(2000, 1000, 1000, 800)).toBe(0.5);
    expect(computeFitScale(200, 100, 1000, 800)).toBe(1);
    expect(computeFitScale(0, 100, 1000, 800)).toBe(1);
  });
});

describe('imageAdapter', () => {
  it('renders SVG strictly via <img src="blob:...">, supports Source toggle, zoom/rotate/bg, and revokes blobUrl', () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
    const container = document.createElement('main');
    const statuses: string[] = [];
    let actions: { id: string; label: string; onClick: () => void }[] = [];

    const svgSource = '<svg onload="alert(1)"><script>alert(2)</script><circle r="10"/></svg>';
    const mounted = imageAdapter.mount(
      container,
      {
        url: 'https://cdn.example.com/icon.svg',
        fragment: '',
        filename: 'icon.svg',
        contentType: 'image/svg+xml',
        format: 'image',
        byteLength: svgSource.length,
        text: svgSource,
        blobUrl: 'blob:chrome-extension://id/svg-99',
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: (s) => statuses.push(s),
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    expect(container.querySelectorAll('svg, script')).toHaveLength(0);
    const img = container.querySelector('img.cz-img-element') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.src).toBe('blob:chrome-extension://id/svg-99');

    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img?.style.transform).toContain('rotate(90deg)');

    actions.find((a) => a.id === 'img-bg')?.onClick();
    expect(container.querySelector('.cz-img-stage')?.getAttribute('data-bg')).toBe('dark');

    const sourceBtn = actions.find((a) => a.id === 'img-svg-source');
    expect(sourceBtn).toBeDefined();
    sourceBtn?.onClick();
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe(svgSource);

    mounted.destroy();
    expect(revokeSpy).toHaveBeenCalledWith('blob:chrome-extension://id/svg-99');
  });
});
