import { describe, expect, it, vi } from 'vitest';
import { chromeMock } from '../setup';
import { DEFAULT_SETTINGS, getSettings } from '../../src/shared/settings';
import { initOptionsPage } from '../../src/options/options';
import { initPopup, resolveActiveTabTarget } from '../../src/popup/popup';

describe('resolveActiveTabTarget', () => {
  it('resolves original target domain even when active tab is inside viewer.html', () => {
    const resolved = resolveActiveTabTarget(
      'chrome-extension://czview-test-extension-id/src/viewer/viewer.html?src=https://api.example.com/v1/users?page=2',
      'chrome-extension://czview-test-extension-id/src/viewer/viewer.html'
    );
    expect(resolved).toEqual({
      domain: 'api.example.com',
      targetUrl: 'https://api.example.com/v1/users?page=2',
      isViewerTab: true,
    });

    const regular = resolveActiveTabTarget(
      'https://docs.example.org/guide.pdf',
      'chrome-extension://czview-test-extension-id/src/viewer/viewer.html'
    );
    expect(regular).toEqual({
      domain: 'docs.example.org',
      targetUrl: 'https://docs.example.org/guide.pdf',
      isViewerTab: false,
    });

    expect(
      resolveActiveTabTarget(
        'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
        'chrome-extension://czview-test-extension-id/src/viewer/viewer.html'
      )
    ).toEqual({
      domain: null,
      targetUrl: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      isViewerTab: false,
      isLocalFile: true,
    });

    expect(
      resolveActiveTabTarget(
        'chrome-extension://czview-test-extension-id/src/viewer/viewer.html?src=file%3A%2F%2F%2FD%3A%2FPRIVATE%2Fakta%26kk%2FKartu%2520Keluarga.pdf',
        'chrome-extension://czview-test-extension-id/src/viewer/viewer.html'
      )
    ).toEqual({
      domain: null,
      targetUrl: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      isViewerTab: true,
      isLocalFile: true,
    });

    expect(
      resolveActiveTabTarget(
        'chrome://extensions',
        'chrome-extension://czview-test-extension-id/src/viewer/viewer.html'
      )
    ).toBeNull();
  });
});

describe('popup UI', () => {
  it('renders switches, toggles per-format settings, and pauses active viewer domain', async () => {
    const doc = document.implementation.createHTMLDocument('Popup');
    doc.body.innerHTML = '<div id="popup-root"></div>';

    vi.spyOn(chrome.tabs, 'query').mockImplementation(
      (async () => [
        {
          id: 77,
          url: 'chrome-extension://czview-test-extension-id/src/viewer/viewer.html?src=https://api.example.com/data.json',
        } as chrome.tabs.Tab,
      ]) as unknown as typeof chrome.tabs.query
    );

    await initPopup(doc);

    const domainBtn = doc.querySelector('[data-role="toggle-site"]') as HTMLButtonElement;
    expect(domainBtn.textContent).toContain('api.example.com');
    domainBtn.click();

    await vi.waitFor(async () => {
      const s = await getSettings();
      expect(s.excludedDomains).toEqual(['api.example.com']);
    });

    const textToggle = doc.querySelector('input[data-format="text"]') as HTMLInputElement;
    expect(textToggle.checked).toBe(true);
    textToggle.checked = false;
    textToggle.dispatchEvent(new Event('change'));

    await vi.waitFor(async () => {
      const s = await getSettings();
      expect(s.formats.text).toBe(false);
    });
  });
});

describe('options UI', () => {
  it('adds/removes excluded domains, updates preferences, and resets defaults', async () => {
    const doc = document.implementation.createHTMLDocument('Options');
    doc.body.innerHTML = '<div id="options-root"></div>';

    await initOptionsPage(doc);

    const domainInput = doc.querySelector('[data-role="domain-input"]') as HTMLInputElement;
    const domainForm = doc.querySelector('[data-role="domain-form"]') as HTMLFormElement;
    domainInput.value = 'HTTPS://Intranet.Local/docs';
    domainForm.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(async () => {
      const s = await getSettings();
      expect(s.excludedDomains).toEqual(['intranet.local']);
    });

    const themeSelect = doc.querySelector('[data-role="theme-select"]') as HTMLSelectElement;
    themeSelect.value = 'dark';
    themeSelect.dispatchEvent(new Event('change'));

    await vi.waitFor(async () => {
      const s = await getSettings();
      expect(s.theme).toBe('dark');
    });

    const resetBtn = doc.querySelector('[data-role="reset-defaults"]') as HTMLButtonElement;
    resetBtn.click();

    await vi.waitFor(async () => {
      const s = await getSettings();
      expect(s).toEqual(DEFAULT_SETTINGS);
    });
  });

  it('shows local file access warning and raw bypass button when file access is restricted or local tab is open', async () => {
    chromeMock._setAllowedFileSchemeAccess(false);
    const popDoc = document.implementation.createHTMLDocument('PopupLocal');
    popDoc.body.innerHTML = '<div id="popup-root"></div>';

    vi.spyOn(chrome.tabs, 'query').mockImplementation(
      (async () => [
        {
          id: 91,
          url: 'chrome-extension://czview-test-extension-id/src/viewer/viewer.html?src=file%3A%2F%2F%2FD%3A%2FPRIVATE%2Fakta%26kk%2FKartu%2520Keluarga.pdf',
        } as chrome.tabs.Tab,
      ]) as unknown as typeof chrome.tabs.query
    );

    await initPopup(popDoc);

    expect(popDoc.querySelector('[data-role="file-access-warning"]')).not.toBeNull();
    expect(popDoc.querySelector('[data-role="toggle-site"]')).toBeNull();
    const rawBtn = popDoc.querySelector('[data-role="open-raw-tab"]') as HTMLButtonElement;
    expect(rawBtn).not.toBeNull();
    rawBtn.click();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'OPEN_RAW_BYPASS',
      url: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
      tabId: 91,
    });
  });
});
