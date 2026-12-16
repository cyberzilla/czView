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

  it('rotates monotonically without 270->0 rewind, refits swapped aspect ratio in Fit mode, preserves pan center when zoomed, and ignores Ctrl+R', () => {
    const container = document.createElement('main');
    const statuses: string[] = [];
    let actions: { id: string; label: string; onClick: () => void }[] = [];

    const mounted = imageAdapter.mount(
      container,
      {
        url: 'https://cdn.example.com/wide.png',
        fragment: '',
        filename: 'wide.png',
        contentType: 'image/png',
        format: 'image',
        byteLength: 4096,
        blobUrl: 'blob:chrome-extension://id/wide-1',
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: (s) => statuses.push(s),
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    const stage = container.querySelector('.cz-img-stage') as HTMLElement;
    const img = container.querySelector('img.cz-img-element') as HTMLImageElement;

    Object.defineProperty(stage, 'clientWidth', { value: 1032, configurable: true });
    Object.defineProperty(stage, 'clientHeight', { value: 632, configurable: true });
    Object.defineProperty(img, 'naturalWidth', { value: 2000, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 1000, configurable: true });

    // Initial load enters Fit mode: (1032-32)/2000 = 0.5 (height 500 <= 600)
    img.dispatchEvent(new Event('load'));
    expect(img.style.transform).toContain('translate(calc(-50% + 0px), calc(-50% + 0px))');
    expect(img.style.transform).toContain('scale(0.5)');
    expect(statuses.at(-1)).toContain('50% · 0°');

    // Rotate 90deg in Fit mode: swapped 1000x2000 must refit to (632-32)/2000 = 0.3
    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img.style.transform).toContain('scale(0.3)');
    expect(img.style.transform).toContain('rotate(90deg)');
    expect(statuses.at(-1)).toContain('30% · 90°');

    // Rotate 3 more times: 180deg -> 270deg -> 360deg (no backward jump to 0deg!) while status wraps to 0°
    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img.style.transform).toContain('rotate(180deg)');
    expect(img.style.transform).toContain('scale(0.5)');
    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img.style.transform).toContain('rotate(270deg)');
    expect(img.style.transform).toContain('scale(0.3)');
    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img.style.transform).toContain('rotate(360deg)');
    expect(img.style.transform).toContain('scale(0.5)');
    expect(statuses.at(-1)).toContain('0°');

    // Ctrl+R must NOT rotate
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true }));
    expect(img.style.transform).toContain('rotate(360deg)');

    // Manual 100% + pan (120, -40): rotating +90 keeps scale=1 and rotates pan to (40, 120)
    actions.find((a) => a.id === 'img-100')?.onClick();
    stage.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientX: 100, clientY: 100 }));
    document.dispatchEvent(new MouseEvent('pointermove', { clientX: 220, clientY: 60 }));
    document.dispatchEvent(new MouseEvent('pointerup'));

    actions.find((a) => a.id === 'img-rotate')?.onClick();
    expect(img.style.transform).toContain('scale(1)');
    expect(img.style.transform).toContain('translate(calc(-50% + 40px), calc(-50% + 120px))');
    expect(img.style.transform).toContain('rotate(450deg)');

    // Rotate left restores pan to (120, -40) and angle back to 360deg
    actions.find((a) => a.id === 'img-rotate-left')?.onClick();
    expect(img.style.transform).toContain('translate(calc(-50% + 120px), calc(-50% + -40px))');
    expect(img.style.transform).toContain('rotate(360deg)');

    // Image decode failure reports clean error status
    img.dispatchEvent(new Event('error'));
    expect(statuses.at(-1)).toMatch(/Failed to load image/i);

    mounted.destroy();
  });
});
