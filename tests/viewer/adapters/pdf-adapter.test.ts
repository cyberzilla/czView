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

    // TextLayer must expose --total-scale-factor matching viewport scale
    const textLayer = container.querySelector('.cz-pdf-textlayer') as HTMLElement | null;
    expect(textLayer?.style.getPropertyValue('--total-scale-factor')).toBeTruthy();

    mounted.destroy();
    expect(fakeDoc.destroy).toHaveBeenCalledTimes(1);
  });

  it('destroys loadingTask and renders notice when user cancels password prompt', async () => {
    const taskDestroy = vi.fn(async () => undefined);
    let rejectPromise: (err: Error) => void = () => {};
    const pendingTask: {
      promise: Promise<unknown>;
      onPassword: ((cb: (pw: string) => void) => void) | null;
      destroy: () => Promise<void>;
    } = {
      promise: new Promise((_, reject) => {
        rejectPromise = reject;
      }),
      onPassword: null,
      destroy: async () => {
        await taskDestroy();
        rejectPromise(new Error('Password cancelled'));
      },
    };

    mockState.getDocument.mockReturnValue(pendingTask);

    const container = document.createElement('main');
    const mountPromise = pdfAdapter.mount(
      container,
      {
        url: 'https://example.com/locked.pdf',
        fragment: '',
        filename: 'locked.pdf',
        contentType: 'application/pdf',
        format: 'pdf',
        byteLength: 512,
        arrayBuffer: new Uint8Array([37, 80, 68, 70]).buffer,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: () => {},
      }
    );

    await vi.waitFor(() => {
      expect(typeof pendingTask.onPassword).toBe('function');
    });
    pendingTask.onPassword?.(() => {});
    await vi.waitFor(() => {
      expect(container.querySelector('form')).not.toBeNull();
    });

    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Cancel'
    );
    cancelBtn?.click();

    const mounted = await mountPromise;
    expect(taskDestroy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toMatch(/password|unlock|cancel/i);
    mounted.destroy();
  });

  it('applies pdfDefaultZoom on mount, exposes Fit Page, re-renders all visible pages, and handles array outline dests', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      {} as unknown as CanvasRenderingContext2D
    );

    const observerCallbacks: IntersectionObserverCallback[] = [];
    const observedOptions: (IntersectionObserverInit | undefined)[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
          observerCallbacks.push(cb);
          observedOptions.push(opts);
        }
        observe() {}
        disconnect() {}
      }
    );

    const renderScales: { page: number; scale: number }[] = [];
    const fakeDoc = {
      numPages: 3,
      getPage: vi.fn(async (pageNum: number) => ({
        getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => ({
          width: 600 * scale,
          height: 800 * scale,
          scale,
          rotation,
        }),
        render: ({ viewport }: { viewport: { scale: number } }) => {
          renderScales.push({ page: pageNum, scale: viewport.scale });
          return { promise: Promise.resolve(), cancel: vi.fn() };
        },
        getTextContent: async () => ({ items: [] }),
      })),
      getOutline: vi.fn(async () => [
        {
          title: 'Section Array',
          dest: [{ num: 20, gen: 0 }, { name: 'XYZ' }],
          items: [{ title: 'Nested Sub', dest: [{ num: 30, gen: 0 }], items: [] }],
        },
      ]),
      getPageIndex: vi.fn(async (ref: { num: number }) => (ref.num === 30 ? 2 : 1)),
      destroy: vi.fn(async () => undefined),
    };

    mockState.getDocument.mockReturnValue({
      promise: Promise.resolve(fakeDoc),
      onPassword: null,
      destroy: vi.fn(),
    });

    const container = document.createElement('main');
    let actions: { id: string; label: string; onClick: () => void }[] = [];
    const statuses: string[] = [];

    const mounted = await pdfAdapter.mount(
      container,
      {
        url: 'https://example.com/wide.pdf',
        fragment: '',
        filename: 'wide.pdf',
        contentType: 'application/pdf',
        format: 'pdf',
        byteLength: 1024,
        arrayBuffer: new Uint8Array([37, 80, 68, 70]).buffer,
      },
      {
        settings: { ...DEFAULT_SETTINGS, pdfDefaultZoom: 'page-fit' },
        onStatusChange: (s) => statuses.push(s),
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    );

    // IntersectionObserver uses threshold: 0 so zoomed pages >4x viewport height still trigger
    expect(observedOptions[0]?.threshold).toBe(0);

    // page-fit computed from minimum fallback workspace size (320-48 / 600 vs 240-48 / 800) != hardcoded 1.25
    expect(statuses.at(-1)).not.toContain('125%');
    expect(actions.find((a) => a.id === 'pdf-fit-page')).toBeDefined();

    // Simulate page 1 and page 2 both intersecting, then zoom in: BOTH must re-render at new scale
    const pages = container.querySelectorAll('[data-page-number]');
    observerCallbacks[0](
      [
        { isIntersecting: true, target: pages[0] } as IntersectionObserverEntry,
        { isIntersecting: true, target: pages[1] } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver
    );
    await vi.waitFor(() => {
      expect(renderScales.some((r) => r.page === 2)).toBe(true);
    });

    const prevCount = renderScales.length;
    actions.find((a) => a.id === 'pdf-zoom-in')?.onClick();
    await vi.waitFor(() => {
      const recent = renderScales.slice(prevCount);
      expect(recent.some((r) => r.page === 1)).toBe(true);
      expect(recent.some((r) => r.page === 2)).toBe(true);
    });

    // Outline handles array dest and nested items
    actions.find((a) => a.id === 'pdf-outline')?.onClick();
    await vi.waitFor(() => {
      expect(container.querySelectorAll('.cz-outline-item').length).toBe(2);
    });
    const nestedBtn = Array.from(container.querySelectorAll('.cz-outline-item')).find(
      (b) => b.textContent === 'Nested Sub'
    ) as HTMLButtonElement;
    nestedBtn.click();
    await vi.waitFor(() => {
      expect(statuses.at(-1)).toContain('Page 3 / 3');
    });

    mounted.destroy();
    vi.unstubAllGlobals();
  });

  it('highlights individual and cross-span PDF search matches in TextLayer and steps through every match', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      {} as unknown as CanvasRenderingContext2D
    );

    const page1Items = [
      { str: 'Quarte', hasEOL: false, transform: [1, 0, 0, 1, 10, 100], width: 30, height: 12 },
      { str: 'rly report and another quarterly summary', hasEOL: true, transform: [1, 0, 0, 1, 40, 100], width: 120, height: 12 },
    ];
    const page2Items = [
      { str: 'Quarterly', hasEOL: false, transform: [1, 0, 0, 1, 10, 100], width: 45, height: 12 },
      { str: 'Review', hasEOL: false, transform: [1, 0, 0, 1, 65, 100], width: 35, height: 12 },
    ];

    // Override mock TextLayer locally to populate realistic spans matching items
    const pdfjsLib = await import('pdfjs-dist');
    const OrigTextLayer = pdfjsLib.TextLayer;
    (pdfjsLib as unknown as { TextLayer: unknown }).TextLayer = class {
      #container: HTMLElement;
      #source: { items: Array<{ str?: string; hasEOL?: boolean }> };
      constructor(opts: { container: HTMLElement; textContentSource: { items: Array<{ str?: string; hasEOL?: boolean }> } }) {
        this.#container = opts.container;
        this.#source = opts.textContentSource;
      }
      async render() {
        for (const item of this.#source.items) {
          if (item.str) {
            const span = this.#container.ownerDocument.createElement('span');
            span.textContent = item.str;
            this.#container.appendChild(span);
          }
          if (item.hasEOL) {
            this.#container.appendChild(this.#container.ownerDocument.createElement('br'));
          }
        }
      }
      cancel() {}
    };

    const fakeDoc = {
      numPages: 2,
      getPage: vi.fn(async (pageNum: number) => ({
        getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => ({
          width: 600 * scale,
          height: 800 * scale,
          scale,
          rotation,
        }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        getTextContent: async () => ({ items: pageNum === 1 ? page1Items : page2Items }),
      })),
      getOutline: vi.fn(async () => null),
      destroy: vi.fn(async () => undefined),
    };

    mockState.getDocument.mockReturnValue({
      promise: Promise.resolve(fakeDoc),
      onPassword: null,
      destroy: vi.fn(),
    });

    const container = document.createElement('main');
    let actions: { id: string; onClick: () => void }[] = [];

    const mounted = await pdfAdapter.mount(
      container,
      {
        url: 'https://example.com/search.pdf',
        fragment: '',
        filename: 'search.pdf',
        contentType: 'application/pdf',
        format: 'pdf',
        byteLength: 1024,
        arrayBuffer: new Uint8Array([37, 80, 68, 70]).buffer,
      },
      {
        settings: { ...DEFAULT_SETTINGS, pdfDefaultZoom: '100' },
        onStatusChange: () => {},
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    );

    actions.find((a) => a.id === 'pdf-find')?.onClick();
    const searchInput = container.querySelector('.cz-subbar input[type="search"]') as HTMLInputElement;
    searchInput.value = 'quarterly';
    searchInput.dispatchEvent(new Event('input'));

    await vi.waitFor(() => {
      const stats = container.querySelector('.cz-subbar .cz-muted-text')?.textContent;
      expect(stats).toBe('1 / 3');
    });

    // Page 1 has 2 matches (one split across span 0 + span 1, one inside span 1) -> 3 <mark> pieces
    const page1Marks = container.querySelectorAll('[data-page-number="1"] mark.cz-pdf-highlight');
    expect(page1Marks.length).toBeGreaterThanOrEqual(3);
    expect(
      container.querySelectorAll('[data-page-number="1"] mark.cz-pdf-highlight-current').length
    ).toBe(2);

    // Next steps to match 2 on page 1 (not skipping page 1!)
    const nextBtn = Array.from(container.querySelectorAll('.cz-subbar button')).find(
      (b) => b.textContent === 'Next'
    ) as HTMLButtonElement;
    nextBtn.click();
    await vi.waitFor(() => {
      expect(container.querySelector('.cz-subbar .cz-muted-text')?.textContent).toBe('2 / 3');
    });
    expect(
      container.querySelector('[data-page-number="1"] mark.cz-pdf-highlight-current')?.textContent
    ).toBe('quarterly');

    // Next steps to match 3 on page 2 and paints highlight after page 2 renders
    nextBtn.click();
    await vi.waitFor(() => {
      expect(container.querySelector('.cz-subbar .cz-muted-text')?.textContent).toBe('3 / 3');
      expect(
        container.querySelectorAll('[data-page-number="2"] mark.cz-pdf-highlight-current').length
      ).toBe(1);
    });

    // Re-rendering via zoom preserves highlights on rendered pages
    actions.find((a) => a.id === 'pdf-zoom-in')?.onClick();
    await vi.waitFor(() => {
      expect(
        container.querySelectorAll('[data-page-number="2"] mark.cz-pdf-highlight-current').length
      ).toBe(1);
    });

    mounted.destroy();
    (pdfjsLib as unknown as { TextLayer: unknown }).TextLayer = OrigTextLayer;
  });
});
