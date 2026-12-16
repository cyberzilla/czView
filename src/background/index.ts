import type { RuntimeMessage, RuntimeResponse } from '../shared/types';
import { SETTINGS_STORAGE_KEY, getSettings } from '../shared/settings';
import { syncDynamicRules } from './dnr-rules';
import {
  clearTabBypass,
  getTabBypass,
  reconcileBypassRules,
  registerTabBypass,
} from './bypass';

async function syncAll(): Promise<void> {
  const settings = await getSettings();
  await syncDynamicRules(settings);
  await reconcileBypassRules();
}

function stripHash(rawUrl: string): string {
  const idx = rawUrl.indexOf('#');
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

async function handleRuntimeMessage(
  message: RuntimeMessage,
  sender: chrome.runtime.MessageSender
): Promise<RuntimeResponse> {
  if (message.type === 'RESYNC_RULES') {
    await syncAll();
    return { ok: true };
  }

  if (message.type === 'GET_TAB_STATE') {
    const record = await getTabBypass(message.tabId);
    return { ok: true, bypassed: Boolean(record) };
  }

  if (message.type === 'OPEN_RAW_BYPASS') {
    const tabId = message.tabId ?? sender.tab?.id;
    if (typeof tabId !== 'number') {
      return { ok: false, error: 'Missing tabId for raw bypass' };
    }
    const ruleId = await registerTabBypass(tabId, message.url);
    await chrome.tabs.update(tabId, { url: message.url });
    return { ok: true, bypassed: true, ruleId };
  }

  return { ok: false, error: 'Unsupported runtime message' };
}

chrome.runtime.onInstalled.addListener(() => {
  void syncAll().catch((err) => {
    console.error('czView onInstalled sync failed:', err);
  });
});

chrome.runtime.onStartup.addListener(() => {
  void syncAll().catch((err) => {
    console.error('czView onStartup sync failed:', err);
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'sync' || !(SETTINGS_STORAGE_KEY in changes)) return;
  void (async () => {
    try {
      const settings = await getSettings();
      await syncDynamicRules(settings);
    } catch (err) {
      console.error('czView settings resync failed:', err);
    }
  })();
});

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) {
    return false;
  }
  const message = rawMessage as RuntimeMessage;
  void (async () => {
    try {
      const response = await handleRuntimeMessage(message, sender);
      sendResponse(response);
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearTabBypass(tabId).catch((err) => {
    console.error('czView clearTabBypass onRemoved failed:', err);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.url) return;
  const viewerPrefix = chrome.runtime.getURL('src/viewer/viewer.html');
  if (tab.url.startsWith(viewerPrefix)) return;

  void (async () => {
    const bypass = await getTabBypass(tabId);
    if (!bypass) return;
    if (stripHash(tab.url ?? '') !== bypass.url) {
      await clearTabBypass(tabId);
    }
  })().catch((err) => {
    console.error('czView clearTabBypass onUpdated failed:', err);
  });
});
