import { describe, expect, it } from 'vitest';
import {
  buildViewerUrl,
  extractFilename,
  isHttpUrl,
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

  it('decodes manually encoded ?src= values', () => {
    const href =
      'chrome-extension://abc123/src/viewer/viewer.html?src=https%3A%2F%2Fapi.example.com%2Fdata%3Fa%3D1%26b%3D2#sec';
    expect(parseViewerLocation(href)).toEqual({
      src: 'https://api.example.com/data?a=1&b=2',
      fragment: 'sec',
    });
  });

  it('rejects non-http(s) schemes such as javascript:, file:, data:, and chrome-extension:', () => {
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=javascript:alert(1)')).toBeNull();
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=file:///C:/secret.txt')).toBeNull();
    expect(parseViewerLocation('chrome-extension://abc123/src/viewer/viewer.html?src=chrome-extension://abc123/a.js')).toBeNull();
    expect(isHttpUrl('https://example.com/a.pdf')).toBe(true);
    expect(isHttpUrl('http://localhost:8080/test.json')).toBe(true);
    expect(isHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });
});

describe('buildViewerUrl, extractFilename, and normalizeDomain', () => {
  it('builds encoded viewer URL and extracts clean filenames and domains', () => {
    expect(buildViewerUrl('chrome-extension://abc/src/viewer/viewer.html', 'https://a.com/x?p=1&q=2')).toBe(
      'chrome-extension://abc/src/viewer/viewer.html?src=https%3A%2F%2Fa.com%2Fx%3Fp%3D1%26q%3D2'
    );
    expect(extractFilename('https://example.com/files/quarterly%20report.pdf?dl=0')).toBe('quarterly report.pdf');
    expect(extractFilename('https://api.example.com/')).toBe('api.example.com');
    expect(normalizeDomain('HTTPS://Raw.GitHubUserContent.com/path')).toBe('raw.githubusercontent.com');
    expect(normalizeDomain('invalid domain!')).toBeNull();
    expect(normalizeDomain('chrome://extensions')).toBeNull();
    expect(normalizeDomain('edge://settings')).toBeNull();
    expect(normalizeDomain('file:///C:/secret.pdf')).toBeNull();
    expect(normalizeDomain('about:blank')).toBeNull();
    expect(normalizeDomain('javascript:alert(1)')).toBeNull();
  });
});
