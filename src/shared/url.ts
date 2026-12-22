import type { ParsedViewerLocation } from './types';

export function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isFileUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

export function isSupportedViewerUrl(raw: string): boolean {
  return isHttpUrl(raw) || isFileUrl(raw);
}

export function stripUrlHash(rawUrl: string): string {
  const idx = rawUrl.indexOf('#');
  return idx === -1 ? rawUrl : rawUrl.slice(0, idx);
}

/**
 * Normalizes a bypass/navigation target URL without fragment into a canonical ASCII URL string.
 */
export function canonicalizeTargetUrl(targetUrl: string): string {
  const parsed = new URL(stripUrlHash(targetUrl));
  return parsed.href.replace(/\|/g, '%7C').replace(/\^/g, '%5E');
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
  if (/^(?:https?|file)%3A/i.test(candidate)) {
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      return null;
    }
  }

  if (!isSupportedViewerUrl(candidate)) {
    return null;
  }

  const fragment = parsedLocation.hash.startsWith('#')
    ? parsedLocation.hash.slice(1)
    : parsedLocation.hash;

  return { src: candidate, fragment };
}

export function buildViewerUrl(viewerBaseUrl: string, targetUrl: string): string {
  const hashIdx = targetUrl.indexOf('#');
  const srcPart = hashIdx === -1 ? targetUrl : targetUrl.slice(0, hashIdx);
  const hashPart = hashIdx === -1 ? '' : targetUrl.slice(hashIdx);
  return `${viewerBaseUrl}?src=${encodeURIComponent(srcPart)}${hashPart}`;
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
    return url.hostname || 'file';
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
