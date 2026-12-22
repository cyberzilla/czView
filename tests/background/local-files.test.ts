import { beforeEach, describe, expect, it } from 'vitest';
import { chromeMock } from '../setup';
import { DEFAULT_SETTINGS, saveSettings } from '../../src/shared/settings';
import {
  clearLocalFileRedirectState,
  maybeRedirectLocalFileTab,
  resolveLocalFileViewerUrl,
} from '../../src/background/local-files';
import { clearTabBypass, registerTabBypass } from '../../src/background/bypass';

const VIEWER_BASE = 'chrome-extension://czview-test-extension-id/src/viewer/viewer.html';

describe('local file interception', () => {
  beforeEach(() => {
    clearLocalFileRedirectState();
  });

  it('resolves viewer URLs for all browser-viewable local formats and ignores folders/HTML/disabled formats', () => {
    const cases = [
      'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      'file:///D:/anim/lottie.json',
      'file:///D:/photos/avatar.webp',
      'file:///D:/icons/badge.svg',
      'file:///D:/docs/README.md',
      'file:///D:/data/sheet.csv',
      'file:///D:/logs/notes.txt',
      'file:///D:/code/index.ts',
    ];
    for (const url of cases) {
      expect(resolveLocalFileViewerUrl(url, DEFAULT_SETTINGS, VIEWER_BASE)).toContain(
        `${VIEWER_BASE}?src=file%3A`
      );
    }

    expect(resolveLocalFileViewerUrl('file:///D:/PRIVATE/', DEFAULT_SETTINGS, VIEWER_BASE)).toBeNull();
    expect(resolveLocalFileViewerUrl('file:///D:/site/index.html', DEFAULT_SETTINGS, VIEWER_BASE)).toBeNull();
    expect(resolveLocalFileViewerUrl('file:///D:/bin/app.exe', DEFAULT_SETTINGS, VIEWER_BASE)).toBeNull();

    const pdfDisabled = {
      ...DEFAULT_SETTINGS,
      formats: { ...DEFAULT_SETTINGS.formats, pdf: false },
    };
    expect(
      resolveLocalFileViewerUrl(
        'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
        pdfDisabled,
        VIEWER_BASE
      )
    ).toBeNull();
    expect(resolveLocalFileViewerUrl('file:///D:/anim/lottie.json', pdfDisabled, VIEWER_BASE)).not.toBeNull();
  });

  it('deduplicates concurrent events for the same tab and respects file-scheme permission and bypass', async () => {
    await saveSettings(DEFAULT_SETTINGS);
    const target = 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf';

    // Concurrent calls simulate webNavigation.onBeforeNavigate + tabs.onCreated + tabs.onUpdated
    const results = await Promise.all([
      maybeRedirectLocalFileTab(12, target),
      maybeRedirectLocalFileTab(12, target),
      maybeRedirectLocalFileTab(12, target),
    ]);
    expect(results).toEqual([true, false, false]);
    expect(chrome.tabs.update).toHaveBeenCalledTimes(1);

    // When "Allow access to file URLs" is turned off, redirects must stop
    clearLocalFileRedirectState(12);
    chromeMock._setAllowedFileSchemeAccess(false);
    expect(await maybeRedirectLocalFileTab(12, target)).toBe(false);
    expect(chrome.tabs.update).toHaveBeenCalledTimes(1);

    // When bypass is active for that tab, redirects must stop
    chromeMock._setAllowedFileSchemeAccess(true);
    await registerTabBypass(12, target);
    expect(await maybeRedirectLocalFileTab(12, target)).toBe(false);
    expect(chrome.tabs.update).toHaveBeenCalledTimes(1);

    await clearTabBypass(12);
    expect(await maybeRedirectLocalFileTab(12, target)).toBe(true);
    expect(chrome.tabs.update).toHaveBeenCalledTimes(2);
  });
});
