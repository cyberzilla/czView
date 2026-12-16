import { describe, expect, it } from 'vitest';
import manifest from '../src/manifest.json';

describe('manifest smoke check', () => {
  it('declares MV3, Chrome 128 minimum, strict CSP, and web-accessible viewer', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.minimum_chrome_version).toBe('128');
    expect(manifest.permissions).toEqual(['declarativeNetRequestWithHostAccess', 'storage', 'tabs']);
    expect(manifest.web_accessible_resources[0].resources).toContain('src/viewer/viewer.html');
    expect(manifest.content_security_policy.extension_pages).toContain("worker-src 'self'");
  });
});
