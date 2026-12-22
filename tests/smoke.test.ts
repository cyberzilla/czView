import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../src/manifest.json';
import pkg from '../package.json';

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  // PNG signature (8 bytes) + IHDR length/type (8 bytes) + width (4) + height (4)
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('manifest smoke check', () => {
  it('declares MV3, matching package version, Chrome 128 minimum, strict CSP, file:// host permission, and web-accessible viewer', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.minimum_chrome_version).toBe('128');
    expect(manifest.permissions).toEqual([
      'declarativeNetRequestWithHostAccess',
      'storage',
      'tabs',
      'webNavigation',
    ]);
    expect(manifest.host_permissions).toEqual(['http://*/*', 'https://*/*', 'file:///*']);
    expect(manifest.web_accessible_resources[0].resources).toContain('src/viewer/viewer.html');
    expect(manifest.web_accessible_resources[0].matches).toContain('file:///*');
    expect(manifest.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(manifest.content_security_policy.extension_pages).toContain("object-src 'self'");
    expect(manifest.content_security_policy.extension_pages).toContain("worker-src 'self'");
  });

  it('references existing PNG icon files matching every declared dimension', () => {
    const iconEntries = [
      ...Object.entries(manifest.icons),
      ...Object.entries(manifest.action.default_icon),
    ];

    expect(iconEntries.length).toBeGreaterThan(0);
    for (const [sizeStr, relPath] of iconEntries) {
      const expected = Number(sizeStr);
      const absPath = resolve(process.cwd(), 'public', relPath);
      expect(readPngDimensions(absPath)).toEqual({ width: expected, height: expected });
    }
  });

  it('keeps PDF.js hidden scratch canvas out of flex layout and preserves [hidden] overrides in viewer.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src', 'viewer', 'viewer.css'), 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/s);
    expect(css).toMatch(/\.hiddenCanvasElement[\s\S]*display:\s*none\s*!important/s);
    expect(css).toMatch(/\.cz-stage\s*\{[^}]*flex:\s*1\s+1\s+0%/s);
  });
});
