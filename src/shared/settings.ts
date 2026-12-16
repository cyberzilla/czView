import type { PdfDefaultZoom, ThemeMode, ViewerFormat, ViewerSettings } from './types';
import { FORMAT_ORDER } from './formats';
import { normalizeDomain } from './url';

export const SETTINGS_STORAGE_KEY = 'czview_settings';

const MIN_RICH_LIMIT_BYTES = 512 * 1024;
const MIN_MAX_TEXT_BYTES = 1024 * 1024;
const MAX_BYTE_CAP = 200 * 1024 * 1024;

export const DEFAULT_SETTINGS: ViewerSettings = {
  enabled: true,
  theme: 'system',
  formats: {
    pdf: true,
    json: true,
    image: true,
    markdown: true,
    table: true,
    text: true,
  },
  excludedDomains: [],
  textRichLimitBytes: 5 * 1024 * 1024,
  maxTextBytes: 25 * 1024 * 1024,
  pdfDefaultZoom: 'page-width',
};

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isPdfZoom(value: unknown): value is PdfDefaultZoom {
  return value === 'page-width' || value === 'page-fit' || value === '100';
}

function clampBytes(value: unknown, min: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.min(MAX_BYTE_CAP, Math.max(min, Math.round(value)));
}

export function normalizeSettings(raw: unknown): ViewerSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawFormats = (
    input.formats && typeof input.formats === 'object' ? input.formats : {}
  ) as Record<string, unknown>;

  const formats = {} as Record<ViewerFormat, boolean>;
  for (const format of FORMAT_ORDER) {
    formats[format] =
      typeof rawFormats[format] === 'boolean'
        ? (rawFormats[format] as boolean)
        : DEFAULT_SETTINGS.formats[format];
  }

  const seenDomains = new Set<string>();
  const excludedDomains: string[] = [];
  if (Array.isArray(input.excludedDomains)) {
    for (const item of input.excludedDomains) {
      if (typeof item !== 'string') continue;
      const domain = normalizeDomain(item);
      if (domain && !seenDomains.has(domain)) {
        seenDomains.add(domain);
        excludedDomains.push(domain);
      }
    }
  }

  const textRichLimitBytes = clampBytes(
    input.textRichLimitBytes,
    MIN_RICH_LIMIT_BYTES,
    DEFAULT_SETTINGS.textRichLimitBytes
  );
  const maxTextBytes = Math.max(
    textRichLimitBytes,
    clampBytes(input.maxTextBytes, MIN_MAX_TEXT_BYTES, DEFAULT_SETTINGS.maxTextBytes)
  );

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_SETTINGS.enabled,
    theme: isThemeMode(input.theme) ? input.theme : DEFAULT_SETTINGS.theme,
    formats,
    excludedDomains,
    textRichLimitBytes,
    maxTextBytes,
    pdfDefaultZoom: isPdfZoom(input.pdfDefaultZoom)
      ? input.pdfDefaultZoom
      : DEFAULT_SETTINGS.pdfDefaultZoom,
  };
}

export async function getSettings(): Promise<ViewerSettings> {
  const result = await chrome.storage.sync.get(SETTINGS_STORAGE_KEY);
  return normalizeSettings(result[SETTINGS_STORAGE_KEY]);
}

export async function saveSettings(partial: Partial<ViewerSettings>): Promise<ViewerSettings> {
  const current = await getSettings();
  const merged = normalizeSettings({
    ...current,
    ...partial,
    formats: {
      ...current.formats,
      ...(partial.formats ?? {}),
    },
    excludedDomains: partial.excludedDomains ?? current.excludedDomains,
  });
  await chrome.storage.sync.set({ [SETTINGS_STORAGE_KEY]: merged });
  return merged;
}

export async function toggleDomainExclusion(domainInput: string): Promise<ViewerSettings> {
  const domain = normalizeDomain(domainInput);
  if (!domain) {
    return getSettings();
  }
  const current = await getSettings();
  const exists = current.excludedDomains.includes(domain);
  const nextDomains = exists
    ? current.excludedDomains.filter((d) => d !== domain)
    : [...current.excludedDomains, domain];
  return saveSettings({ excludedDomains: nextDomains });
}

export async function resetSettings(): Promise<ViewerSettings> {
  const defaults = normalizeSettings(DEFAULT_SETTINGS);
  await chrome.storage.sync.set({ [SETTINGS_STORAGE_KEY]: defaults });
  return defaults;
}
