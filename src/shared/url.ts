import type { ParsedViewerLocation } from './types';

export function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseViewerLocation(locationHref: string): ParsedViewerLocation | null {
  let parsedLocation: URL;
  try {
    parsedLocation = new URL(locationHref);
  } catch {
    return null;
  }

  const rawSearch = parsedLocation.search;
  if (!rawSearch) return null;

  const markerMatch = rawSearch.match(/^\?src=(.*)$/s) ?? rawSearch.match(/[?&]src=(.*)$/s);
  if (!markerMatch) return null;

  let candidate = markerMatch[1];
  if (/^https?%3A/i.test(candidate)) {
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      return null;
    }
  }

  if (!isHttpUrl(candidate)) {
    return null;
  }

  const fragment = parsedLocation.hash.startsWith('#')
    ? parsedLocation.hash.slice(1)
    : parsedLocation.hash;

  return { src: candidate, fragment };
}

export function buildViewerUrl(viewerBaseUrl: string, targetUrl: string): string {
  return `${viewerBaseUrl}?src=${encodeURIComponent(targetUrl)}`;
}

export function extractFilename(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const segments = url.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) {
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    }
    return url.hostname;
  } catch {
    return 'file';
  }
}

export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  if (trimmed.includes('://')) {
    if (!/^https?:\/\//i.test(trimmed)) return null;
  } else if (/^[a-z][a-z0-9+.-]*:(?!\d+(?:\/|$))/i.test(trimmed)) {
    return null;
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
    if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) return null;
    if (hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
      return null;
    }
    return hostname;
  } catch {
    return null;
  }
}
