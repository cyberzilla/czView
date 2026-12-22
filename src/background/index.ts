import type { RuntimeMessage, RuntimeResponse } from '../shared/types';
import { SETTINGS_STORAGE_KEY, getSettings } from '../shared/settings';
import { canonicalizeTargetUrl, isFileUrl, stripUrlHash } from '../shared/url';
import { syncDynamicRules } from './dnr-rules';
import { clearLocalFileRedirectState, maybeRedirectLocalFileTab } from './local-files';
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

function safeCanonicalCompareUrl(rawUrl: string): string {
  try {
    return canonicalizeTargetUrl(rawUrl);
  } catch {
    return stripUrlHash(rawUrl);
  }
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
    return { ok: true, bypassed: true, ruleId: ruleId ?? undefined };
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

chrome.webNavigation?.onBeforeNavigate?.addListener(
  (details) => {
    if (details.frameId !== 0 || !isFileUrl(details.url)) return;
    void maybeRedirectLocalFileTab(details.tabId, details.url).catch((err) => {
      console.error('czView local file navigation redirect failed:', err);
    });
  },
  { url: [{ schemes: ['file'] }] }
);

chrome.tabs.onCreated?.addListener((tab) => {
  const candidateUrl = tab.pendingUrl || tab.url;
  if (typeof tab.id === 'number' && candidateUrl && isFileUrl(candidateUrl)) {
    void maybeRedirectLocalFileTab(tab.id, candidateUrl).catch((err) => {
      console.error('czView local file onCreated redirect failed:', err);
    });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearLocalFileRedirectState(tabId);
  void clearTabBypass(tabId).catch((err) => {
    console.error('czView clearTabBypass onRemoved failed:', err);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const candidateUrl =
    changeInfo.url && isFileUrl(changeInfo.url)
      ? changeInfo.url
      : changeInfo.status === 'loading' && tab.url && isFileUrl(tab.url)
        ? tab.url
        : null;

  if (candidateUrl) {
    void maybeRedirectLocalFileTab(tabId, candidateUrl).catch((err) => {
      console.error('czView local file onUpdated redirect failed:', err);
    });
  }

  if (changeInfo.status !== 'complete' || !tab.url) return;
  const viewerPrefix = chrome.runtime.getURL('src/viewer/viewer.html');
  if (tab.url.startsWith(viewerPrefix)) return;

  void (async () => {
    const bypass = await getTabBypass(tabId);
    if (!bypass) return;
    if (safeCanonicalCompareUrl(tab.url ?? '') !== bypass.url) {
      await clearTabBypass(tabId);
    }
  })().catch((err) => {
    console.error('czView clearTabBypass onUpdated failed:', err);
  });
});
