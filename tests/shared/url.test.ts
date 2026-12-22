import { describe, expect, it } from 'vitest';
import {
  buildViewerUrl,
  canonicalizeTargetUrl,
  extractFilename,
  isFileUrl,
  isHttpUrl,
  isSupportedViewerUrl,
  normalizeDomain,
  parseViewerLocation,
} from '../../src/shared/url';

describe('parseViewerLocation', () => {
  it('preserves raw DNR & and + characters in query string and isolates #fragment', () => {
    const href =
      'chrome-extension://abc123/src/viewer/viewer.html?src=https://s3.example.com/report.pdf?X-Amz-Algorithm=AWS4&Signature=a+b%2Fc#page=4';
    expect(parseViewerLocation(href)).toEqual({
      src: 'https://s3.example.com/report.pdf?X-Amz-Algorithm=AWS4&Signature=a+b%2Fc',
      fragment: 'page=4',
    });
  });

  it('decodes manually encoded ?src= values for both https:// and local file:/// URLs including & and %20', () => {
    const href =
      'chrome-extension://abc123/src/viewer/viewer.html?src=https%3A%2F%2Fapi.example.com%2Fdata%3Fa%3D1%26b%3D2#sec';
    expect(parseViewerLocation(href)).toEqual({
      src: 'https://api.example.com/data?a=1&b=2',
      fragment: 'sec',
    });

    const localTarget = 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf#page=2';
    const built = buildViewerUrl('chrome-extension://abc123/src/viewer/viewer.html', localTarget);
    expect(built).toBe(
      'chrome-extension://abc123/src/viewer/viewer.html?src=file%3A%2F%2F%2FD%3A%2FPRIVATE%2Fakta%26kk%2FKartu%2520Keluarga.pdf#page=2'
    );
    expect(parseViewerLocation(built)).toEqual({
      src: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      fragment: 'page=2',
    });

    const rawLocalHref =
      'chrome-extension://abc123/src/viewer/viewer.html?src=file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf';
    expect(parseViewerLocation(rawLocalHref)).toEqual({
      src: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      fragment: '',
    });
  });

  it('accepts http(s) and file URLs while rejecting unsafe schemes like javascript:, data:, and chrome-extension:', () => {
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=javascript:alert(1)')).toBeNull();
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=data:text/plain,hi')).toBeNull();
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=chrome-extension://abc123/a.js')).toBeNull();
    expect(isHttpUrl('https://example.com/a.pdf')).toBe(true);
    expect(isHttpUrl('http://localhost:8080/test.json')).toBe(true);
    expect(isFileUrl('file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf')).toBe(true);
    expect(isSupportedViewerUrl('file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf')).toBe(true);
    expect(isHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSupportedViewerUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('buildViewerUrl, extractFilename, canonicalizeTargetUrl, and normalizeDomain', () => {
  it('builds encoded viewer URL and extracts clean filenames and domains', () => {
    expect(buildViewerUrl('chrome-extension://abc/src/viewer/viewer.html', 'https://a.com/x?p=1&q=2')).toBe(
      'chrome-extension://abc/src/viewer/viewer.html?src=https%3A%2F%2Fa.com%2Fx%3Fp%3D1%26q%3D2'
    );
    expect(extractFilename('file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf')).toBe('Kartu Keluarga.pdf');
    expect(extractFilename('https://example.com/files/quarterly%20report.pdf?dl=0')).toBe('quarterly report.pdf');
    expect(extractFilename('https://api.example.com/')).toBe('api.example.com');
    expect(canonicalizeTargetUrl('file:///D:/PRIVATE/akta&kk/Kartu Keluarga.pdf#page=1')).toBe(
      'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf'
    );
    expect(normalizeDomain('HTTPS://Raw.GitHubUserContent.com/path')).toBe('raw.githubusercontent.com');
    expect(normalizeDomain('invalid domain!')).toBeNull();
    expect(normalizeDomain('chrome://extensions')).toBeNull();
    expect(normalizeDomain('edge://settings')).toBeNull();
    expect(normalizeDomain('file:///C:/secret.pdf')).toBeNull();
    expect(normalizeDomain('about:blank')).toBeNull();
    expect(normalizeDomain('javascript:alert(1)')).toBeNull();
  });
});
