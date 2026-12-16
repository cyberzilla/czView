import { describe, expect, it, vi } from 'vitest';
import type { ViewerAdapter } from '../../src/shared/types';
import { bootstrapViewer } from '../../src/viewer/main';

function createViewerDocument(): Document {
  const doc = document.implementation.createHTMLDocument('czView');
  doc.body.innerHTML =
    '<header id="cz-toolbar"></header><main id="cz-stage" tabindex="-1"></main><footer id="cz-status"></footer>';
  return doc;
}

describe('bootstrapViewer', () => {
  it('refuses rendering inside an embedded iframe to block clickjacking', async () => {
    const doc = createViewerDocument();
    const fakeWindow = {
      location: new URL('chrome-extension://id/src/viewer/viewer.html?src=https://a.com/doc.pdf'),
      top: {},
      self: {},
    } as unknown as Window;

    await bootstrapViewer(doc, fakeWindow);

    expect(doc.getElementById('cz-stage')?.textContent).toMatch(/embedded frames/i);
  });

  it('shows error view for invalid or non-http src URLs', async () => {
    const doc = createViewerDocument();
    const fakeWindow = {
      location: new URL('chrome-extension://id/src/viewer/viewer.html?src=javascript:alert(1)'),
    } as unknown as Window;
    (fakeWindow as unknown as { top: unknown; self: unknown }).top = fakeWindow;
    (fakeWindow as unknown as { top: unknown; self: unknown }).self = fakeWindow;

    await bootstrapViewer(doc, fakeWindow);

    expect(doc.getElementById('cz-stage')?.textContent).toMatch(/Invalid or missing/i);
  });

  it('shows auth-required fallback and sends OPEN_RAW_BYPASS on View Raw click', async () => {
    const doc = createViewerDocument();
    const fakeWindow = {
      location: new URL('chrome-extension://id/src/viewer/viewer.html?src=https://private.a.com/doc.pdf'),
    } as unknown as Window;
    (fakeWindow as unknown as { top: unknown; self: unknown }).top = fakeWindow;
    (fakeWindow as unknown as { top: unknown; self: unknown }).self = fakeWindow;

    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      headers: new Headers({ 'content-type': 'application/pdf' }),
      body: { cancel: vi.fn(async () => undefined) },
    })) as unknown as typeof fetch;

    await bootstrapViewer(doc, fakeWindow, { fetchImpl: fetchMock, adapters: [] });

    const bypassBtn = doc.querySelector('[data-role="error-open-raw"]') as HTMLButtonElement | null;
    expect(bypassBtn).not.toBeNull();
    bypassBtn?.click();

    await vi.waitFor(() => {
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'OPEN_RAW_BYPASS',
        url: 'https://private.a.com/doc.pdf',
      });
    });
  });

  it('mounts matching adapter and triggers destroy when re-bootstrapped', async () => {
    const doc = createViewerDocument();
    const fakeWindow = {
      location: new URL('chrome-extension://id/src/viewer/viewer.html?src=https://api.a.com/a.json'),
    } as unknown as Window;
    (fakeWindow as unknown as { top: unknown; self: unknown }).top = fakeWindow;
    (fakeWindow as unknown as { top: unknown; self: unknown }).self = fakeWindow;

    const destroySpy = vi.fn();
    const adapter: ViewerAdapter = {
      format: 'json',
      label: 'JSON',
      mount: (container, file, ctx) => {
        container.textContent = `Mounted:${file.filename}`;
        ctx.onStatusChange('2 nodes');
        return { destroy: destroySpy };
      },
    };

    const fetchMock = vi.fn(async () =>
      new Response('{"k":1}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    ) as unknown as typeof fetch;

    const mounted = await bootstrapViewer(doc, fakeWindow, {
      fetchImpl: fetchMock,
      adapters: [adapter],
    });

    expect(doc.getElementById('cz-stage')?.textContent).toBe('Mounted:a.json');
    expect(doc.getElementById('cz-status')?.textContent).toBe('2 nodes');

    // Download must use a same-origin blob: URL with the loaded filename, never cross-origin https://
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chrome-extension://id/dl-1');
    const createdAnchors: HTMLAnchorElement[] = [];
    const origCreateElement = doc.createElement.bind(doc);
    vi.spyOn(doc, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {});
        createdAnchors.push(el as HTMLAnchorElement);
      }
      return el;
    }) as typeof doc.createElement);

    const downloadBtn = doc.querySelector('[data-role="download"]') as HTMLButtonElement;
    expect(downloadBtn.disabled).toBe(false);
    downloadBtn.click();

    expect(createdAnchors).toHaveLength(1);
    expect(createdAnchors[0].href).toBe('blob:chrome-extension://id/dl-1');
    expect(createdAnchors[0].download).toBe('a.json');

    mounted?.destroy();
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('disables toolbar Download when fetch fails with auth error', async () => {
    const doc = createViewerDocument();
    const fakeWindow = {
      location: new URL('chrome-extension://id/src/viewer/viewer.html?src=https://private.a.com/doc.pdf'),
    } as unknown as Window;
    (fakeWindow as unknown as { top: unknown; self: unknown }).top = fakeWindow;
    (fakeWindow as unknown as { top: unknown; self: unknown }).self = fakeWindow;

    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/pdf' }),
      body: { cancel: vi.fn(async () => undefined) },
    })) as unknown as typeof fetch;

    await bootstrapViewer(doc, fakeWindow, { fetchImpl: fetchMock, adapters: [] });

    const downloadBtn = doc.querySelector('[data-role="download"]') as HTMLButtonElement;
    expect(downloadBtn.disabled).toBe(true);
  });
});
