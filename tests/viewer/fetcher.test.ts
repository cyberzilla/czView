import { describe, expect, it, vi } from 'vitest';
import { chromeMock } from '../setup';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { fetchFileForViewer, isAttachmentDisposition } from '../../src/viewer/fetcher';

describe('isAttachmentDisposition', () => {
  it('matches attachment disposition token without false-matching inline filenames', () => {
    expect(isAttachmentDisposition('attachment; filename="a.pdf"')).toBe(true);
    expect(isAttachmentDisposition('Attachment')).toBe(true);
    expect(isAttachmentDisposition('inline; filename="my-attachment.pdf"')).toBe(false);
    expect(isAttachmentDisposition(null)).toBe(false);
  });
});

describe('fetchFileForViewer', () => {
  it('returns auth-required without buffering body on 401 or 403', async () => {
    const cancel = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/pdf' }),
      body: { cancel },
    })) as unknown as typeof fetch;

    const outcome = await fetchFileForViewer(
      'https://private.example.com/report.pdf',
      'page=2',
      DEFAULT_SETTINGS,
      { fetchImpl: fetchMock }
    );

    expect(outcome).toMatchObject({ kind: 'auth-required', status: 401 });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('returns html-response when server responds with text/html login page', async () => {
    const cancel = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      body: { cancel },
    })) as unknown as typeof fetch;

    const outcome = await fetchFileForViewer(
      'https://example.com/report.pdf',
      '',
      DEFAULT_SETTINGS,
      { fetchImpl: fetchMock }
    );

    expect(outcome).toMatchObject({ kind: 'html-response', contentType: 'text/html' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('returns attachment-response when Content-Disposition starts with attachment', async () => {
    const cancel = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers({
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="invoice.pdf"',
      }),
      body: { cancel },
    })) as unknown as typeof fetch;

    const outcome = await fetchFileForViewer(
      'https://example.com/invoice.pdf',
      '',
      DEFAULT_SETTINGS,
      { fetchImpl: fetchMock }
    );

    expect(outcome).toMatchObject({ kind: 'attachment-response' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('guards oversize non-PDF responses unless forceLarge is true', async () => {
    const settings = { ...DEFAULT_SETTINGS, maxTextBytes: 1024 };
    const fetchMock = vi.fn(async () =>
      new Response('x'.repeat(2048), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-length': '2048',
        },
      })
    ) as unknown as typeof fetch;

    const blocked = await fetchFileForViewer(
      'https://example.com/big.json',
      '',
      settings,
      { fetchImpl: fetchMock }
    );
    expect(blocked).toMatchObject({ kind: 'oversize', contentLength: 2048 });

    const forced = await fetchFileForViewer(
      'https://example.com/big.json',
      '',
      settings,
      { fetchImpl: fetchMock, forceLarge: true }
    );
    expect(forced.kind).toBe('ready');
    if (forced.kind === 'ready') {
      expect(forced.file.format).toBe('json');
      expect(forced.file.byteLength).toBe(2048);
    }
  });

  it('upgrades text/plain JSON payloads and keeps SVG text + blobUrl', async () => {
    const jsonFetch = vi.fn(async () =>
      new Response('{"hello":"world"}', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    ) as unknown as typeof fetch;

    const jsonOutcome = await fetchFileForViewer(
      'https://api.example.com/raw-endpoint',
      '',
      DEFAULT_SETTINGS,
      { fetchImpl: jsonFetch }
    );
    expect(jsonOutcome.kind).toBe('ready');
    if (jsonOutcome.kind === 'ready') {
      expect(jsonOutcome.file.format).toBe('json');
      expect(jsonOutcome.file.text).toBe('{"hello":"world"}');
    }

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chrome-extension://id/svg-1');
    const svgFetch = vi.fn(async () =>
      new Response('<svg xmlns="http://www.w3.org/2000/svg"><circle/></svg>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      })
    ) as unknown as typeof fetch;

    const svgOutcome = await fetchFileForViewer(
      'https://cdn.example.com/logo.svg',
      '',
      DEFAULT_SETTINGS,
      { fetchImpl: svgFetch }
    );
    expect(svgOutcome.kind).toBe('ready');
    if (svgOutcome.kind === 'ready') {
      expect(svgOutcome.file.format).toBe('image');
      expect(svgOutcome.file.blobUrl).toBe('blob:chrome-extension://id/svg-1');
      expect(svgOutcome.file.text).toContain('<svg');
    }
  });

  it('respects disabled format toggles for text/plain upgrades and sniffs extensionless JSON > 64 KB', async () => {
    const largeJson = `{"padding":"${'a'.repeat(70000)}"}`;
    const largeJsonFetch = vi.fn(async () =>
      new Response(largeJson, {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    ) as unknown as typeof fetch;

    const upgraded = await fetchFileForViewer(
      'https://api.example.com/large-blob',
      '',
      DEFAULT_SETTINGS,
      { fetchImpl: largeJsonFetch }
    );
    expect(upgraded.kind).toBe('ready');
    if (upgraded.kind === 'ready') {
      expect(upgraded.file.format).toBe('json');
    }

    const noJsonSettings = {
      ...DEFAULT_SETTINGS,
      formats: { ...DEFAULT_SETTINGS.formats, json: false, text: true },
    };
    const fallbackText = await fetchFileForViewer(
      'https://raw.githubusercontent.com/u/r/main/data.json',
      '',
      noJsonSettings,
      {
        fetchImpl: vi.fn(async () =>
          new Response('{"a":1}', {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          })
        ) as unknown as typeof fetch,
      }
    );
    expect(fallbackText.kind).toBe('ready');
    if (fallbackText.kind === 'ready') {
      expect(fallbackText.file.format).toBe('text');
    }

    const bothDisabled = {
      ...DEFAULT_SETTINGS,
      formats: { ...DEFAULT_SETTINGS.formats, json: false, text: false },
    };
    const disabledOutcome = await fetchFileForViewer(
      'https://raw.githubusercontent.com/u/r/main/data.json',
      '',
      bothDisabled,
      {
        fetchImpl: vi.fn(async () =>
          new Response('{"a":1}', {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          })
        ) as unknown as typeof fetch,
      }
    );
    expect(disabledOutcome.kind).toBe('network-error');
  });

  it('loads local file:/// PDF, SVG, JSON, and text files (including status 0 and missing header MIME) and blocks when file access is denied', async () => {
    chromeMock._setAllowedFileSchemeAccess(false);
    const denied = await fetchFileForViewer(
      'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      'page=1',
      DEFAULT_SETTINGS
    );
    expect(denied.kind).toBe('file-access-denied');

    chromeMock._setAllowedFileSchemeAccess(true);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const pdfFetch = vi.fn(async () => ({
      ok: false,
      status: 0,
      statusText: '',
      headers: new Headers(),
      arrayBuffer: async () => pdfBytes.buffer,
    })) as unknown as typeof fetch;

    const pdfOutcome = await fetchFileForViewer(
      'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      'page=2',
      DEFAULT_SETTINGS,
      { fetchImpl: pdfFetch }
    );
    expect(pdfOutcome.kind).toBe('ready');
    if (pdfOutcome.kind === 'ready') {
      expect(pdfOutcome.file.format).toBe('pdf');
      expect(pdfOutcome.file.filename).toBe('Kartu Keluarga.pdf');
      expect(pdfOutcome.file.contentType).toBe('application/pdf');
      expect(pdfOutcome.file.fragment).toBe('page=2');
      expect(pdfOutcome.file.arrayBuffer?.byteLength).toBe(4);
    }

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chrome-extension://id/local-svg');
    const localSvgFetch = vi.fn(async () =>
      new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
        status: 200,
      })
    ) as unknown as typeof fetch;
    // Strip content-type header to match Chromium FileURLLoader behavior
    const localSvgOutcome = await fetchFileForViewer(
      'file:///D:/icons/logo.svg',
      '',
      DEFAULT_SETTINGS,
      {
        fetchImpl: (async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          arrayBuffer: async () => new TextEncoder().encode('<svg/>').buffer,
        })) as unknown as typeof fetch,
      }
    );
    expect(localSvgFetch).not.toHaveBeenCalled();
    expect(localSvgOutcome.kind).toBe('ready');
    if (localSvgOutcome.kind === 'ready') {
      expect(localSvgOutcome.file.format).toBe('image');
      expect(localSvgOutcome.file.contentType).toBe('image/svg+xml');
      expect(localSvgOutcome.file.text).toBe('<svg/>');
      expect(localSvgOutcome.file.blobUrl).toBe('blob:chrome-extension://id/local-svg');
    }

    const localTxtOutcome = await fetchFileForViewer(
      'file:///D:/logs/notes.txt',
      'L10',
      DEFAULT_SETTINGS,
      {
        fetchImpl: (async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          arrayBuffer: async () => new TextEncoder().encode('hello local').buffer,
        })) as unknown as typeof fetch,
      }
    );
    expect(localTxtOutcome.kind).toBe('ready');
    if (localTxtOutcome.kind === 'ready') {
      expect(localTxtOutcome.file.format).toBe('text');
      expect(localTxtOutcome.file.contentType).toBe('text/plain');
      expect(localTxtOutcome.file.text).toBe('hello local');
    }
  });
});
