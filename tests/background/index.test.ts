import { describe, expect, it, vi } from 'vitest';
import { chromeMock } from '../setup';

describe('background service worker entry', () => {
  it('registers listeners synchronously and handles OPEN_RAW_BYPASS + cleanup', async () => {
    vi.resetModules();
    await import('../../src/background/index');

    expect(chrome.runtime.onInstalled.addListener).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.onStartup.addListener).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
    expect(chrome.storage.onChanged.addListener).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.onRemoved.addListener).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.onUpdated.addListener).toHaveBeenCalledTimes(1);

    chromeMock.runtime.onInstalled._emit({ reason: 'install' });
    await vi.waitFor(async () => {
      const dynamicRules = await chrome.declarativeNetRequest.getDynamicRules();
      expect(dynamicRules.length).toBe(6);
    });

    const response = await new Promise<unknown>((resolve) => {
      const keepOpen = chromeMock.runtime.onMessage._emit(
        { type: 'OPEN_RAW_BYPASS', url: 'https://example.com/doc.pdf#page=2' },
        { tab: { id: 88 } as chrome.tabs.Tab },
        resolve
      );
      expect(keepOpen).toBe(true);
    });

    expect(response).toMatchObject({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(88, {
      url: 'https://example.com/doc.pdf#page=2',
    });

    let sessionRules = await chrome.declarativeNetRequest.getSessionRules();
    expect(sessionRules).toHaveLength(1);

    // Navigating to a different non-viewer page clears the temporary bypass
    chromeMock.tabs.onUpdated._emit(
      88,
      { status: 'complete' },
      { id: 88, url: 'https://example.com/other-page' } as chrome.tabs.Tab
    );
    await vi.waitFor(async () => {
      sessionRules = await chrome.declarativeNetRequest.getSessionRules();
      expect(sessionRules).toHaveLength(0);
    });
  });
});
