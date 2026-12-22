import type { ViewerFormat, ViewerSettings } from '../shared/types';
import { FORMAT_ORDER, detectLocalFileFormat } from '../shared/formats';
import { getSettings, saveSettings, toggleDomainExclusion } from '../shared/settings';
import {
  buildViewerUrl,
  isFileUrl,
  isHttpUrl,
  normalizeDomain,
  parseViewerLocation,
} from '../shared/url';

const FORMAT_LABELS: Record<ViewerFormat, string> = {
  pdf: 'PDF',
  json: 'JSON',
  image: 'Images & SVG',
  markdown: 'Markdown',
  table: 'CSV / TSV',
  text: 'Code & Text',
};

export interface ActiveTabTarget {
  domain: string | null;
  targetUrl: string;
  isViewerTab: boolean;
  isLocalFile?: boolean;
}

export function resolveActiveTabTarget(
  tabUrl: string | undefined,
  viewerBaseUrl: string
): ActiveTabTarget | null {
  if (!tabUrl) return null;

  if (tabUrl.startsWith(viewerBaseUrl)) {
    const parsed = parseViewerLocation(tabUrl);
    if (!parsed) return null;
    if (isFileUrl(parsed.src)) {
      return { domain: null, targetUrl: parsed.src, isViewerTab: true, isLocalFile: true };
    }
    const domain = normalizeDomain(parsed.src);
    if (!domain) return null;
    return { domain, targetUrl: parsed.src, isViewerTab: true };
  }

  if (isFileUrl(tabUrl)) {
    return { domain: null, targetUrl: tabUrl, isViewerTab: false, isLocalFile: true };
  }

  if (!isHttpUrl(tabUrl)) return null;
  const domain = normalizeDomain(tabUrl);
  if (!domain) return null;
  return { domain, targetUrl: tabUrl, isViewerTab: false };
}

export async function initPopup(doc: Document = document): Promise<void> {
  const root = doc.getElementById('popup-root');
  if (!root) return;

  let settings: ViewerSettings = await getSettings();
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const viewerBaseUrl = chrome.runtime.getURL('src/viewer/viewer.html');
  const activeTarget = resolveActiveTabTarget(activeTab?.url, viewerBaseUrl);

  let fileSchemeAllowed: boolean | null = null;
  if (typeof chrome.extension?.isAllowedFileSchemeAccess === 'function') {
    try {
      fileSchemeAllowed = await chrome.extension.isAllowedFileSchemeAccess();
    } catch {
      fileSchemeAllowed = null;
    }
  }

  const render = () => {
    root.textContent = '';

    const header = doc.createElement('div');
    header.className = 'cz-pop-header';

    const title = doc.createElement('h1');
    title.className = 'cz-pop-title';
    title.textContent = 'czView';

    const enabledLabel = doc.createElement('label');
    enabledLabel.className = 'cz-pop-check';
    const enabledCheck = doc.createElement('input');
    enabledCheck.type = 'checkbox';
    enabledCheck.checked = settings.enabled;
    enabledCheck.dataset.role = 'global-enabled';
    enabledCheck.addEventListener('change', () => {
      void (async () => {
        settings = await saveSettings({ enabled: enabledCheck.checked });
        render();
      })();
    });
    const enabledText = doc.createElement('span');
    enabledText.textContent = settings.enabled ? 'Active' : 'Paused';
    enabledLabel.append(enabledCheck, enabledText);
    header.append(title, enabledLabel);
    root.appendChild(header);

    if (activeTarget) {
      const siteSection = doc.createElement('div');
      siteSection.className = 'cz-pop-section';

      if (activeTarget.domain) {
        const domain = activeTarget.domain;
        const isExcluded = settings.excludedDomains.includes(domain);

        const siteBtn = doc.createElement('button');
        siteBtn.type = 'button';
        siteBtn.className = 'cz-pop-btn';
        siteBtn.dataset.role = 'toggle-site';
        siteBtn.textContent = isExcluded ? `Resume on ${domain}` : `Pause on ${domain}`;
        siteBtn.addEventListener('click', () => {
          void (async () => {
            settings = await toggleDomainExclusion(domain);
            render();
          })();
        });
        siteSection.appendChild(siteBtn);
      } else if (activeTarget.isLocalFile) {
        const localInfo = doc.createElement('div');
        localInfo.className = 'cz-pop-row';
        localInfo.textContent = 'Source: Local File (file://)';
        siteSection.appendChild(localInfo);

        if (
          !activeTarget.isViewerTab &&
          fileSchemeAllowed !== false &&
          typeof activeTab?.id === 'number' &&
          detectLocalFileFormat(activeTarget.targetUrl)
        ) {
          const tabId = activeTab.id;
          const openViewerBtn = doc.createElement('button');
          openViewerBtn.type = 'button';
          openViewerBtn.className = 'cz-pop-btn';
          openViewerBtn.dataset.role = 'open-in-viewer';
          openViewerBtn.textContent = 'Open in czView';
          openViewerBtn.addEventListener('click', () => {
            void chrome.tabs.update(tabId, {
              url: buildViewerUrl(viewerBaseUrl, activeTarget.targetUrl),
            });
          });
          siteSection.appendChild(openViewerBtn);
        }
      }

      if (activeTarget.isViewerTab && typeof activeTab?.id === 'number') {
        const tabId = activeTab.id;
        const rawBtn = doc.createElement('button');
        rawBtn.type = 'button';
        rawBtn.className = 'cz-pop-btn';
        rawBtn.dataset.role = 'open-raw-tab';
        rawBtn.textContent = 'Open This File Raw';
        rawBtn.addEventListener('click', () => {
          void chrome.runtime.sendMessage({
            type: 'OPEN_RAW_BYPASS',
            url: activeTarget.targetUrl,
            tabId,
          });
        });
        siteSection.appendChild(rawBtn);
      }

      root.appendChild(siteSection);
    }

    if (fileSchemeAllowed === false) {
      const fileWarn = doc.createElement('div');
      fileWarn.className = 'cz-pop-section cz-pop-note';
      fileWarn.dataset.role = 'file-access-warning';

      const msg = doc.createElement('div');
      msg.textContent =
        'Local file access (file://) is off. Enable "Allow access to file URLs" in Extension Details.';

      const detailsBtn = doc.createElement('button');
      detailsBtn.type = 'button';
      detailsBtn.className = 'cz-pop-btn';
      detailsBtn.dataset.role = 'open-ext-details';
      detailsBtn.textContent = 'Open Extension Details';
      detailsBtn.addEventListener('click', () => {
        const id = chrome.runtime?.id;
        void chrome.tabs.create({
          url: id ? `chrome://extensions/?id=${id}` : 'chrome://extensions/',
        });
      });

      fileWarn.append(msg, detailsBtn);
      root.appendChild(fileWarn);
    }

    const formatsSection = doc.createElement('div');
    formatsSection.className = 'cz-pop-section';
    const formatsTitle = doc.createElement('div');
    formatsTitle.className = 'cz-pop-row';
    formatsTitle.textContent = 'Intercepted Formats';
    formatsSection.appendChild(formatsTitle);

    const grid = doc.createElement('div');
    grid.className = 'cz-pop-formats';
    for (const format of FORMAT_ORDER) {
      const label = doc.createElement('label');
      label.className = 'cz-pop-check';
      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = settings.formats[format];
      checkbox.dataset.format = format;
      checkbox.addEventListener('change', () => {
        void (async () => {
          settings = await saveSettings({
            formats: { ...settings.formats, [format]: checkbox.checked },
          });
          render();
        })();
      });
      const text = doc.createElement('span');
      text.textContent = FORMAT_LABELS[format];
      label.append(checkbox, text);
      grid.appendChild(label);
    }
    formatsSection.appendChild(grid);
    root.appendChild(formatsSection);

    const footer = doc.createElement('div');
    footer.className = 'cz-pop-footer';
    const status = doc.createElement('span');
    status.textContent = `${settings.excludedDomains.length} paused site(s)`;
    const optionsBtn = doc.createElement('button');
    optionsBtn.type = 'button';
    optionsBtn.className = 'cz-pop-link';
    optionsBtn.dataset.role = 'open-options';
    optionsBtn.textContent = 'All Options';
    optionsBtn.addEventListener('click', () => {
      void chrome.runtime.openOptionsPage();
    });
    footer.append(status, optionsBtn);
    root.appendChild(footer);
  };

  render();
}

if (typeof window !== 'undefined' && window.location.pathname.endsWith('/popup.html')) {
  void initPopup();
}
