import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';

const mockState = vi.hoisted(() => ({
  getDocument: vi.fn(),
  workerSrc: '',
  destroyed: false,
}));

vi.mock('pdfjs-dist', () => {
  return {
    GlobalWorkerOptions: {
      set workerSrc(val: string) {
        mockState.workerSrc = val;
      },
      get workerSrc() {
        return mockState.workerSrc;
      },
    },
    TextLayer: class MockTextLayer {
      async render() {
        return undefined;
      }
      cancel() {
        return undefined;
      }
    },
    getDocument: mockState.getDocument,
  };
});

import { clampZoom, parsePageTarget, pdfAdapter } from '../../../src/viewer/adapters/pdf-adapter';

describe('pdf helpers', () => {
  it('clamps zoom levels and parses #page= fragments', () => {
    expect(clampZoom(0.1)).toBe(0.25);
    expect(clampZoom(6)).toBe(4);
    expect(clampZoom(1.5)).toBe(1.5);

    expect(parsePageTarget('page=4', 10)).toBe(4);
    expect(parsePageTarget('page=99', 10)).toBe(10);
    expect(parsePageTarget('page=0', 10)).toBe(1);
    expect(parsePageTarget('foo=bar', 10)).toBeNull();
  });
});

describe('pdfAdapter', () => {
  it('renders page containers, tracks status, jumps to #page=N, and cleans up on destroy', async () => {
    mockState.destroyed = false;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      {} as unknown as CanvasRenderingContext2D
    );
    const fakePage = {
      getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => ({
        width: 600 * scale,
        height: 800 * scale,
        scale,
        rotation,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      streamTextContent: () => ({}) as ReadableStream,
      getTextContent: async () => ({ items: [{ str: 'Quarterly report' }] }),
    };

    const fakeDoc = {
      numPages: 3,
      getPage: vi.fn(async () => fakePage),
      getOutline: vi.fn(async () => [{ title: 'Chapter 1', dest: null, items: [] }]),
      destroy: vi.fn(async () => {
        mockState.destroyed = true;
      }),
    };

    mockState.getDocument.mockReturnValue({
      promise: Promise.resolve(fakeDoc),
      onPassword: null,
      destroy: vi.fn(),
    });

    const container = document.createElement('main');
    const statusUpdates: string[] = [];
    const headerActionSnapshots: unknown[] = [];

    const mounted = await pdfAdapter.mount(
      container,
      {
        url: 'https://example.com/report.pdf',
        fragment: 'page=2',
        filename: 'report.pdf',
        contentType: 'application/pdf',
        format: 'pdf',
        byteLength: 1024,
        arrayBuffer: new Uint8Array([37, 80, 68, 70]).buffer,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: (text) => statusUpdates.push(text),
        onHeaderActions: (actions) => headerActionSnapshots.push(actions),
      }
    );

    expect(mockState.workerSrc).toBeTruthy();
    expect(container.querySelectorAll('[data-page-number]')).toHaveLength(3);
    expect(statusUpdates.at(-1)).toContain('Page 2 / 3');
    expect(headerActionSnapshots.length).toBeGreaterThan(0);

    mounted.destroy();
    expect(fakeDoc.destroy).toHaveBeenCalledTimes(1);
  });
});
