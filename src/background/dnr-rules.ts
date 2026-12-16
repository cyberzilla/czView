import type { ViewerFormat, ViewerSettings } from '../shared/types';
import {
  FORMAT_DNR_MIME_PATTERNS,
  FORMAT_ORDER,
  getRichTextFallbackExtensions,
} from '../shared/formats';
import { normalizeDomain } from '../shared/url';

export const FORMAT_RULE_ID_MAP: Record<ViewerFormat, number> = {
  pdf: 1,
  json: 2,
  image: 3,
  markdown: 4,
  table: 5,
  text: 6,
};

export const RICH_TEXT_FALLBACK_RULE_ID = 50;
export const DOMAIN_ALLOW_RULE_ID_BASE = 1000;
const MAX_DOMAIN_ALLOW_RULES = 999;

const COMMON_EXCLUDED_RESPONSE_HEADERS: chrome.declarativeNetRequest.HeaderInfo[] = [
  { header: 'content-disposition', values: ['attachment*'] },
  { header: 'content-type', values: ['text/html*', 'application/xhtml+xml*'] },
];

function createRedirectRule(
  id: number,
  regexFilter: string,
  mimeValues: string[],
  viewerBaseUrl: string
): chrome.declarativeNetRequest.Rule {
  return {
    id,
    priority: 10,
    action: {
      type: 'redirect' as chrome.declarativeNetRequest.RuleActionType,
      redirect: {
        regexSubstitution: `${viewerBaseUrl}?src=\\0`,
      },
    },
    condition: {
      regexFilter,
      isUrlFilterCaseSensitive: false,
      requestMethods: ['get' as chrome.declarativeNetRequest.RequestMethod],
      resourceTypes: ['main_frame' as chrome.declarativeNetRequest.ResourceType],
      responseHeaders: [{ header: 'content-type', values: mimeValues }],
      excludedResponseHeaders: COMMON_EXCLUDED_RESPONSE_HEADERS.map((item) => ({
        header: item.header,
        values: [...(item.values ?? [])],
      })),
    },
  };
}

export function buildDynamicRules(
  settings: ViewerSettings,
  viewerBaseUrl: string
): chrome.declarativeNetRequest.Rule[] {
  if (!settings.enabled) {
    return [];
  }

  const rules: chrome.declarativeNetRequest.Rule[] = [];

  for (const format of FORMAT_ORDER) {
    if (!settings.formats[format]) continue;
    rules.push(
      createRedirectRule(
        FORMAT_RULE_ID_MAP[format],
        '^https?://.*',
        [...FORMAT_DNR_MIME_PATTERNS[format]],
        viewerBaseUrl
      )
    );
  }

  if (!settings.formats.text) {
    const richExtensions = getRichTextFallbackExtensions(settings.formats);
    if (richExtensions.length > 0) {
      const extPattern = richExtensions.join('|');
      rules.push(
        createRedirectRule(
          RICH_TEXT_FALLBACK_RULE_ID,
          `^https?://[^?#]+\\.(${extPattern})(\\?.*)?$`,
          ['text/plain*'],
          viewerBaseUrl
        )
      );
    }
  }

  let domainOffset = 0;
  const seenDomains = new Set<string>();
  for (const rawDomain of settings.excludedDomains) {
    if (domainOffset >= MAX_DOMAIN_ALLOW_RULES) break;
    const domain = normalizeDomain(rawDomain);
    if (!domain || seenDomains.has(domain)) continue;
    seenDomains.add(domain);
    rules.push({
      id: DOMAIN_ALLOW_RULE_ID_BASE + domainOffset,
      priority: 100,
      action: { type: 'allow' as chrome.declarativeNetRequest.RuleActionType },
      condition: {
        requestDomains: [domain],
        resourceTypes: ['main_frame' as chrome.declarativeNetRequest.ResourceType],
      },
    });
    domainOffset++;
  }

  return rules;
}

export async function syncDynamicRules(settings: ViewerSettings): Promise<void> {
  const viewerBaseUrl = chrome.runtime.getURL('src/viewer/viewer.html');
  const nextRules = buildDynamicRules(settings, viewerBaseUrl);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules: nextRules,
  });
}
