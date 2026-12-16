import { describe, expect, it } from 'vitest';
import {
  DOMAIN_ALLOW_RULE_ID_BASE,
  FORMAT_RULE_ID_MAP,
  RICH_TEXT_FALLBACK_RULE_ID,
  buildDynamicRules,
  syncDynamicRules,
} from '../../src/background/dnr-rules';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

const VIEWER_BASE = 'chrome-extension://czview-test-extension-id/src/viewer/viewer.html';

describe('buildDynamicRules', () => {
  it('returns empty array when extension is globally disabled', () => {
    const rules = buildDynamicRules(
      { ...DEFAULT_SETTINGS, enabled: false, excludedDomains: ['example.com'] },
      VIEWER_BASE
    );
    expect(rules).toEqual([]);
  });

  it('builds redirect rules 1..6 with attachment* and HTML exclusions when all formats enabled', () => {
    const rules = buildDynamicRules(DEFAULT_SETTINGS, VIEWER_BASE);
    expect(rules.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6]);

    for (const rule of rules) {
      expect(rule.priority).toBe(10);
      expect(rule.action).toEqual({
        type: 'redirect',
        redirect: { regexSubstitution: `${VIEWER_BASE}?src=\\0` },
      });
      expect(rule.condition.regexFilter).toBe('^https?://.*');
      expect(rule.condition.isUrlFilterCaseSensitive).toBe(false);
      expect(rule.condition.requestMethods).toEqual(['get']);
      expect(rule.condition.resourceTypes).toEqual(['main_frame']);
      expect(rule.condition.excludedResponseHeaders).toEqual([
        { header: 'content-disposition', values: ['attachment*'] },
        { header: 'content-type', values: ['text/html*', 'application/xhtml+xml*'] },
      ]);
    }
    expect(rules.find((r) => r.id === FORMAT_RULE_ID_MAP.pdf)?.condition.responseHeaders).toEqual([
      { header: 'content-type', values: ['application/pdf*', 'application/x-pdf*'] },
    ]);
  });

  it('emits Rule 50 scoped to enabled rich-text extensions when text format is disabled', () => {
    const rules = buildDynamicRules(
      {
        ...DEFAULT_SETTINGS,
        formats: {
          pdf: true,
          json: true,
          image: true,
          markdown: true,
          table: false,
          text: false,
        },
      },
      VIEWER_BASE
    );

    expect(rules.find((r) => r.id === FORMAT_RULE_ID_MAP.text)).toBeUndefined();
    const fallback = rules.find((r) => r.id === RICH_TEXT_FALLBACK_RULE_ID);
    expect(fallback).toBeDefined();
    expect(fallback?.priority).toBe(10);
    expect(fallback?.condition.responseHeaders).toEqual([
      { header: 'content-type', values: ['text/plain*'] },
    ]);
    expect(fallback?.condition.regexFilter).toBe(
      '^https?://[^?#]+\\.(json|md|markdown|svg)(\\?.*)?$'
    );
  });

  it('omits Rule 50 when text is disabled and no rich-text formats are enabled', () => {
    const rules = buildDynamicRules(
      {
        ...DEFAULT_SETTINGS,
        formats: {
          pdf: true,
          json: false,
          image: false,
          markdown: false,
          table: false,
          text: false,
        },
      },
      VIEWER_BASE
    );

    expect(rules.map((r) => r.id)).toEqual([FORMAT_RULE_ID_MAP.pdf]);
  });

  it('creates priority-100 allow rules for valid excluded domains', () => {
    const rules = buildDynamicRules(
      {
        ...DEFAULT_SETTINGS,
        excludedDomains: ['docs.example.com', 'Invalid Domain!', 'api.test.org'],
      },
      VIEWER_BASE
    );

    const allowRules = rules.filter((r) => r.id >= DOMAIN_ALLOW_RULE_ID_BASE);
    expect(allowRules).toEqual([
      {
        id: 1000,
        priority: 100,
        action: { type: 'allow' },
        condition: {
          requestDomains: ['docs.example.com'],
          resourceTypes: ['main_frame'],
        },
      },
      {
        id: 1001,
        priority: 100,
        action: { type: 'allow' },
        condition: {
          requestDomains: ['api.test.org'],
          resourceTypes: ['main_frame'],
        },
      },
    ]);
  });
});

describe('syncDynamicRules', () => {
  it('replaces existing dynamic rules atomically via chrome.declarativeNetRequest', async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      addRules: [
        {
          id: 999,
          priority: 1,
          action: { type: 'allow' },
          condition: { urlFilter: '*example.com*', resourceTypes: ['main_frame'] },
        },
      ],
    });

    await syncDynamicRules({
      ...DEFAULT_SETTINGS,
      formats: { ...DEFAULT_SETTINGS.formats, text: false, table: false },
      excludedDomains: ['skip.example.com'],
    });

    const active = await chrome.declarativeNetRequest.getDynamicRules();
    expect(active.find((r) => r.id === 999)).toBeUndefined();
    expect(active.find((r) => r.id === RICH_TEXT_FALLBACK_RULE_ID)).toBeDefined();
    expect(active.find((r) => r.id === 1000)?.condition.requestDomains).toEqual([
      'skip.example.com',
    ]);
  });
});
