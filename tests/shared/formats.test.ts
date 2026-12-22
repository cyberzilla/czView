import { describe, expect, it } from 'vitest';
import {
  detectFormat,
  detectLocalFileFormat,
  getRichTextFallbackExtensions,
  inferMimeTypeFromUrl,
} from '../../src/shared/formats';

describe('detectFormat', () => {
  it('maps explicit MIME types including vendor +json suffixes', () => {
    expect(detectFormat({ mime: 'application/pdf; charset=binary', url: 'https://a.com/doc' })).toBe('pdf');
    expect(detectFormat({ mime: 'application/x-pdf', url: 'https://a.com/doc' })).toBe('pdf');
    expect(detectFormat({ mime: 'application/problem+json', url: 'https://api.a.com/v1/err' })).toBe('json');
    expect(detectFormat({ mime: 'application/json; charset=utf-8', url: 'https://api.a.com/v1/ok' })).toBe('json');
    expect(detectFormat({ mime: 'image/svg+xml', url: 'https://cdn.a.com/logo' })).toBe('image');
    expect(detectFormat({ mime: 'image/webp', url: 'https://cdn.a.com/pic' })).toBe('image');
    expect(detectFormat({ mime: 'text/markdown; charset=utf-8', url: 'https://a.com/readme' })).toBe('markdown');
    expect(detectFormat({ mime: 'text/csv', url: 'https://a.com/export?id=9' })).toBe('table');
    expect(detectFormat({ mime: 'text/tab-separated-values', url: 'https://a.com/export?id=9' })).toBe('table');
    expect(detectFormat({ mime: 'application/xml', url: 'https://a.com/feed' })).toBe('text');
  });

  it('upgrades text/plain responses using URL extension or JSON content sniff', () => {
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/a.json' })).toBe('json');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/README.md' })).toBe('markdown');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/data.tsv' })).toBe('table');
    expect(detectFormat({ mime: 'text/plain', url: 'https://raw.githubusercontent.com/u/r/main/icon.svg' })).toBe('image');
    expect(detectFormat({ mime: 'text/plain', url: 'https://api.a.com/blob', textSample: '{"ok":true}' })).toBe('json');
    expect(detectFormat({ mime: 'text/plain', url: 'https://a.com/app.log', textSample: 'INFO booted' })).toBe('text');
  });

  it('returns null for HTML and unsupported MIME types', () => {
    expect(detectFormat({ mime: 'text/html', url: 'https://a.com/bad.pdf' })).toBeNull();
    expect(detectFormat({ mime: 'application/xhtml+xml', url: 'https://a.com/index.xhtml' })).toBeNull();
    expect(detectFormat({ mime: 'application/octet-stream', url: 'https://a.com/app.exe' })).toBeNull();
  });

  it('detects all supported local file:// extensions and skips directories, HTML, and binaries', () => {
    expect(detectLocalFileFormat('file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf')).toBe('pdf');
    expect(detectLocalFileFormat('file:///D:/Scan/DOKUMEN.PDF')).toBe('pdf');
    expect(detectLocalFileFormat('file:///D:/anim/loader.json')).toBe('json');
    expect(detectLocalFileFormat('file:///D:/img/photo.png')).toBe('image');
    expect(detectLocalFileFormat('file:///D:/img/vector.svg')).toBe('image');
    expect(detectLocalFileFormat('file:///D:/docs/README.md')).toBe('markdown');
    expect(detectLocalFileFormat('file:///D:/data/report.csv')).toBe('table');
    expect(detectLocalFileFormat('file:///D:/logs/server.log')).toBe('text');
    expect(detectLocalFileFormat('file:///D:/cfg/settings.yaml')).toBe('text');
    expect(detectLocalFileFormat('file:///D:/src/app.ts')).toBe('text');
    expect(detectLocalFileFormat('file:///D:/repo/.env')).toBe('text');

    expect(detectLocalFileFormat('file:///D:/PRIVATE/')).toBeNull();
    expect(detectLocalFileFormat('file:///D:/site/index.html')).toBeNull();
    expect(detectLocalFileFormat('file:///D:/site/archive.zip')).toBeNull();
    expect(detectLocalFileFormat('https://example.com/a.pdf')).toBeNull();

    expect(inferMimeTypeFromUrl('file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf')).toBe('application/pdf');
    expect(inferMimeTypeFromUrl('file:///D:/img/vector.svg')).toBe('image/svg+xml');
    expect(inferMimeTypeFromUrl('file:///D:/anim/loader.json')).toBe('application/json');
  });
});

describe('getRichTextFallbackExtensions', () => {
  it('includes extensions only for enabled rich-text-capable formats', () => {
    expect(
      getRichTextFallbackExtensions({ pdf: true, json: true, image: false, markdown: true, table: false, text: false })
    ).toEqual(['json', 'md', 'markdown']);
    expect(
      getRichTextFallbackExtensions({ pdf: true, json: false, image: true, markdown: false, table: true, text: false })
    ).toEqual(['csv', 'tsv', 'svg']);
  });
});
