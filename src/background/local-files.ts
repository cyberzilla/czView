import type { ViewerSettings } from '../shared/types';
import { detectLocalFileFormat } from '../shared/formats';
import { getSettings } from '../shared/settings';
import { buildViewerUrl, canonicalizeTargetUrl, isFileUrl } from '../shared/url';
import { getTabBypass } from './bypass';

const RECENT_REDIRECT_WINDOW_MS = 1500;

const tabQueues = new Map<number, Promise<unknown>>();
const recentRedirects = new Map<number, { url: string; at: number }>();

function enqueueForTab<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = tabQueues.get(tabId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => undefined,
    () => undefined
  );
  tabQueues.set(tabId, cleanup);
  void cleanup.then(() => {
    if (tabQueues.get(tabId) === cleanup) {
      tabQueues.delete(tabId);
    }
  });
  return next;
}

export function clearLocalFileRedirectState(tabId?: number): void {
  if (typeof tabId === 'number') {
    recentRedirects.delete(tabId);
    return;
  }
  recentRedirects.clear();
}

export function resolveLocalFileViewerUrl(
  rawUrl: string,
  settings: ViewerSettings,
  viewerBaseUrl: string
): string | null {
  if (!settings.enabled || !isFileUrl(rawUrl)) {
    return null;
  }
  const format = detectLocalFileFormat(rawUrl);
  if (!format || !settings.formats[format]) {
    return null;
  }
  return buildViewerUrl(viewerBaseUrl, rawUrl);
}

/**
 * Redirects a local file:// top-level navigation to czView when permitted and not bypassed.
 */
export async function maybeRedirectLocalFileTab(tabId: number, rawUrl: string): Promise<boolean> {
  if (tabId < 0 || !isFileUrl(rawUrl)) {
    return false;
  }

  return enqueueForTab(tabId, async () => {
    const settings = await getSettings();
    const viewerBaseUrl = chrome.runtime.getURL('src/viewer/viewer.html');
    const targetViewerUrl = resolveLocalFileViewerUrl(rawUrl, settings, viewerBaseUrl);
    if (!targetViewerUrl) {
      return false;
    }

    if (typeof chrome.extension?.isAllowedFileSchemeAccess === 'function') {
      const allowed = await chrome.extension.isAllowedFileSchemeAccess();
      if (!allowed) {
        return false;
      }
    }

    const canonicalUrl = canonicalizeTargetUrl(rawUrl);
    const bypass = await getTabBypass(tabId);
    if (bypass && bypass.url === canonicalUrl) {
      return false;
    }

    const recent = recentRedirects.get(tabId);
    const now = Date.now();
    if (recent && recent.url === canonicalUrl && now - recent.at < RECENT_REDIRECT_WINDOW_MS) {
      return false;
    }

    recentRedirects.set(tabId, { url: canonicalUrl, at: now });
    try {
      await chrome.tabs.update(tabId, { url: targetViewerUrl });
      recentRedirects.set(tabId, { url: canonicalUrl, at: Date.now() });
      return true;
    } catch {
      recentRedirects.delete(tabId);
      return false;
    }
  });
}
