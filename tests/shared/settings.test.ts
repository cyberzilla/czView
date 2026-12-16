import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  getSettings,
  normalizeSettings,
  resetSettings,
  saveSettings,
  toggleDomainExclusion,
} from '../../src/shared/settings';

describe('normalizeSettings', () => {
  it('fills defaults when storage is empty or partially corrupted', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);

    const partial = normalizeSettings({
      enabled: false,
      theme: 'invalid-theme',
      formats: { pdf: false, bogus: true },
      excludedDomains: ['HTTPS://Example.com/path', 'bad domain!', 'example.com'],
      textRichLimitBytes: 100,
      maxTextBytes: -5,
    });

    expect(partial.enabled).toBe(false);
    expect(partial.theme).toBe('system');
    expect(partial.formats).toEqual({
      pdf: false,
      json: true,
      image: true,
      markdown: true,
      table: true,
      text: true,
    });
    expect(partial.excludedDomains).toEqual(['example.com']);
    expect(partial.textRichLimitBytes).toBe(512 * 1024);
    expect(partial.maxTextBytes).toBe(DEFAULT_SETTINGS.maxTextBytes);
  });
});

describe('chrome.storage.sync settings helpers', () => {
  it('reads, saves, toggles domain exclusion, and resets settings', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);

    const updated = await saveSettings({
      theme: 'dark',
      formats: { ...DEFAULT_SETTINGS.formats, text: false },
    });
    expect(updated.theme).toBe('dark');
    expect(updated.formats.text).toBe(false);

    const added = await toggleDomainExclusion('https://docs.example.com/a.pdf');
    expect(added.excludedDomains).toEqual(['docs.example.com']);

    const removed = await toggleDomainExclusion('docs.example.com');
    expect(removed.excludedDomains).toEqual([]);

    const reset = await resetSettings();
    expect(reset).toEqual(DEFAULT_SETTINGS);
  });
});
