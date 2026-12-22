import { describe, expect, it } from 'vitest';
import {
  BYPASS_RULE_ID_BASE,
  SESSION_BYPASS_KEY,
  clearTabBypass,
  getTabBypass,
  reconcileBypassRules,
  registerTabBypass,
} from '../../src/background/bypass';

describe('bypass session rule manager', () => {
  it('registers a tab-scoped priority-200 allow rule with canonical ASCII regexFilter and strips #fragments', async () => {
    const ruleId = await registerTabBypass(42, 'https://example.com/report.pdf?dl=1#page=3');

    expect(ruleId).toBeGreaterThanOrEqual(BYPASS_RULE_ID_BASE);
    expect(ruleId).toBeLessThan(3000);

    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules).toEqual([
      {
        id: ruleId,
        priority: 200,
        action: { type: 'allow' },
        condition: {
          tabIds: [42],
          regexFilter: '^https://example\\.com/report\\.pdf\\?dl=1$',
          isUrlFilterCaseSensitive: true,
          resourceTypes: ['main_frame'],
        },
      },
    ]);

    const stored = await getTabBypass(42);
    expect(stored).toMatchObject({
      ruleId,
      url: 'https://example.com/report.pdf?dl=1',
    });
  });

  it('canonicalizes IDN/UTF-8 URLs to pure ASCII regexFilter and serializes concurrent updates', async () => {
    const [id1, id2] = await Promise.all([
      registerTabBypass(1, 'https://bücher.example/résumé.pdf?q=a|b^c#top'),
      registerTabBypass(2, 'https://example.com/second.pdf'),
    ]);

    expect(id1).not.toBe(id2);
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules).toHaveLength(2);
    const firstRule = rules.find((r) => r.id === id1);
    expect(firstRule?.condition.regexFilter).toBe(
      '^https://xn--bcher-kva\\.example/r%C3%A9sum%C3%A9\\.pdf\\?q=a%7Cb%5Ec$'
    );
    expect(/^[\x20-\x7e]+$/.test(firstRule?.condition.regexFilter ?? '')).toBe(true);

    await Promise.all([clearTabBypass(1), clearTabBypass(2)]);
    expect(await chrome.declarativeNetRequest.getSessionRules()).toHaveLength(0);
    expect(await getTabBypass(1)).toBeNull();
    expect(await getTabBypass(2)).toBeNull();
  });

  it('registers session bypass for local file:// URLs without creating DNR session rules and rejects unsafe schemes', async () => {
    const result = await registerTabBypass(7, 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf#page=2');
    expect(result).toBeNull();
    expect(await chrome.declarativeNetRequest.getSessionRules()).toHaveLength(0);
    expect(await getTabBypass(7)).toMatchObject({
      ruleId: null,
      url: 'file:///D:/PRIVATE/akta&kk/Kartu%20Keluarga.pdf',
    });

    await clearTabBypass(7);
    expect(await getTabBypass(7)).toBeNull();

    await expect(registerTabBypass(7, 'javascript:alert(1)')).rejects.toThrow(/HTTP, HTTPS, or file/);
    await expect(registerTabBypass(7, 'data:text/plain,abc')).rejects.toThrow(/HTTP, HTTPS, or file/);
  });

  it('avoids rule ID collisions when tabIds share modulo 999', async () => {
    const idA = await registerTabBypass(42, 'https://a.com/1.pdf');
    const idB = await registerTabBypass(1041, 'https://b.com/2.pdf');

    expect(idA).not.toBe(idB);
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules).toHaveLength(2);
  });

  it('clears tab bypass from both session rules and chrome.storage.session', async () => {
    const ruleId = await registerTabBypass(15, 'https://example.com/data.json');
    await clearTabBypass(15);

    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules.find((r) => r.id === ruleId)).toBeUndefined();
    expect(await getTabBypass(15)).toBeNull();
  });

  it('reconciles orphaned session rules against storage records', async () => {
    await registerTabBypass(11, 'https://example.com/keep.pdf');
    await chrome.declarativeNetRequest.updateSessionRules({
      addRules: [
        {
          id: 2555,
          priority: 200,
          action: { type: 'allow' },
          condition: { tabIds: [999], urlFilter: '|https://stale.example/a.pdf|', resourceTypes: ['main_frame'] },
        },
      ],
    });
    await chrome.storage.session.set({
      [SESSION_BYPASS_KEY]: {
        '11': { ruleId: 2011, url: 'https://example.com/keep.pdf', createdAt: Date.now() },
      },
    });

    await reconcileBypassRules();

    const rules = await chrome.declarativeNetRequest.getSessionRules();
    expect(rules.map((r) => r.id)).toEqual([2011]);
  });
});
