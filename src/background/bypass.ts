import { isHttpUrl } from '../shared/url';

export const BYPASS_RULE_ID_BASE = 2000;
const BYPASS_RULE_ID_MAX = 2999;
export const SESSION_BYPASS_KEY = 'czview_session_bypasses';

export interface TabBypassRecord {
  ruleId: number;
  url: string;
  createdAt: number;
}

type BypassMap = Record<string, TabBypassRecord>;

let bypassQueue: Promise<unknown> = Promise.resolve();

function enqueueBypassOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = bypassQueue.then(fn, fn);
  bypassQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function stripHash(rawUrl: string): string {
  const idx = rawUrl.indexOf('#');
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

function canonicalizeBypassUrl(targetUrl: string): string {
  const parsed = new URL(stripHash(targetUrl));
  return parsed.href.replace(/\|/g, '%7C').replace(/\^/g, '%5E');
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function readBypassMap(): Promise<BypassMap> {
  const data = await chrome.storage.session.get(SESSION_BYPASS_KEY);
  const raw = data[SESSION_BYPASS_KEY];
  if (!raw || typeof raw !== 'object') return {};
  return raw as BypassMap;
}

async function writeBypassMap(map: BypassMap): Promise<void> {
  await chrome.storage.session.set({ [SESSION_BYPASS_KEY]: map });
}

function allocateRuleId(tabId: number, existingMap: BypassMap): number {
  const existingForTab = existingMap[String(tabId)];
  if (existingForTab) return existingForTab.ruleId;

  const usedIds = new Set<number>(Object.values(existingMap).map((item) => item.ruleId));
  const span = BYPASS_RULE_ID_MAX - BYPASS_RULE_ID_BASE + 1;
  const startOffset = Math.abs(tabId) % span;

  for (let i = 0; i < span; i++) {
    const candidate = BYPASS_RULE_ID_BASE + ((startOffset + i) % span);
    if (!usedIds.has(candidate)) {
      return candidate;
    }
  }
  throw new Error('Exhausted session bypass rule IDs');
}

function buildSessionBypassRule(
  tabId: number,
  ruleId: number,
  canonicalUrl: string
): chrome.declarativeNetRequest.Rule {
  return {
    id: ruleId,
    priority: 200,
    action: { type: 'allow' as chrome.declarativeNetRequest.RuleActionType },
    condition: {
      tabIds: [tabId],
      regexFilter: `^${escapeRegexLiteral(canonicalUrl)}$`,
      isUrlFilterCaseSensitive: true,
      resourceTypes: ['main_frame' as chrome.declarativeNetRequest.ResourceType],
    },
  };
}

export async function getTabBypass(tabId: number): Promise<TabBypassRecord | null> {
  const map = await readBypassMap();
  return map[String(tabId)] ?? null;
}

export async function registerTabBypass(tabId: number, targetUrl: string): Promise<number> {
  if (!isHttpUrl(targetUrl)) {
    throw new Error('Bypass URL must be an HTTP or HTTPS URL');
  }

  const canonicalUrl = canonicalizeBypassUrl(targetUrl);

  return enqueueBypassOp(async () => {
    const map = await readBypassMap();
    const ruleId = allocateRuleId(tabId, map);
    const rule = buildSessionBypassRule(tabId, ruleId, canonicalUrl);

    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [rule],
    });

    map[String(tabId)] = {
      ruleId,
      url: canonicalUrl,
      createdAt: Date.now(),
    };
    await writeBypassMap(map);
    return ruleId;
  });
}

export async function clearTabBypass(tabId: number): Promise<void> {
  return enqueueBypassOp(async () => {
    const map = await readBypassMap();
    const key = String(tabId);
    const existing = map[key];
    if (!existing) return;

    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [existing.ruleId],
    });

    delete map[key];
    await writeBypassMap(map);
  });
}

export async function reconcileBypassRules(): Promise<void> {
  return enqueueBypassOp(async () => {
    const map = await readBypassMap();
    const validIds = new Set<number>(Object.values(map).map((item) => item.ruleId));
    const sessionRules = await chrome.declarativeNetRequest.getSessionRules();
    const staleIds = sessionRules
      .filter(
        (rule) =>
          rule.id >= BYPASS_RULE_ID_BASE && rule.id <= BYPASS_RULE_ID_MAX && !validIds.has(rule.id)
      )
      .map((rule) => rule.id);

    if (staleIds.length > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: staleIds });
    }
  });
}
