import type { ViewerFormat } from './types';

export const FORMAT_ORDER: readonly ViewerFormat[] = [
  'pdf',
  'json',
  'image',
  'markdown',
  'table',
  'text',
];

export const FORMAT_DNR_MIME_PATTERNS: Record<ViewerFormat, string[]> = {
  pdf: ['application/pdf*', 'application/x-pdf*'],
  json: ['application/json*', 'application/*+json*', 'text/json*'],
  image: ['image/*'],
  markdown: ['text/markdown*', 'text/x-markdown*'],
  table: ['text/csv*', 'text/tab-separated-values*', 'application/csv*'],
  text: [
    'text/plain*',
    'text/xml*',
    'application/xml*',
    'application/*+xml*',
    'application/yaml*',
    'text/yaml*',
    'application/x-yaml*',
    'text/x-yaml*',
    'application/toml*',
    'text/javascript*',
    'application/javascript*',
    'text/css*',
  ],
};

const RICH_TEXT_EXTENSIONS: Partial<Record<ViewerFormat, readonly string[]>> = {
  json: ['json'],
  markdown: ['md', 'markdown'],
  table: ['csv', 'tsv'],
  image: ['svg'],
};

const EXTENSION_TO_FORMAT: Record<string, ViewerFormat> = {
  pdf: 'pdf',
  json: 'json',
  geojson: 'json',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  avif: 'image',
  bmp: 'image',
  ico: 'image',
  svg: 'image',
  md: 'markdown',
  markdown: 'markdown',
  csv: 'table',
  tsv: 'table',
};

function stripMimeParameters(rawMime?: string): string {
  if (!rawMime) return '';
  return rawMime.split(';')[0].trim().toLowerCase();
}

function getPathnameExtension(rawUrl: string): string {
  try {
    const pathname = new URL(rawUrl).pathname;
    const lastSegment = pathname.split('/').pop() ?? '';
    const dotIdx = lastSegment.lastIndexOf('.');
    if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return '';
    return lastSegment.slice(dotIdx + 1).toLowerCase();
  } catch {
    return '';
  }
}

function looksLikeJsonSample(sample?: string): boolean {
  if (!sample) return false;
  const trimmed = sample.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function detectFormat(input: {
  mime?: string;
  url: string;
  textSample?: string;
}): ViewerFormat | null {
  const mime = stripMimeParameters(input.mime);

  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    return null;
  }

  if (mime === 'application/pdf' || mime === 'application/x-pdf') {
    return 'pdf';
  }
  if (mime === 'application/json' || mime === 'text/json' || mime.endsWith('+json')) {
    return 'json';
  }
  if (mime.startsWith('image/')) {
    return 'image';
  }
  if (mime === 'text/markdown' || mime === 'text/x-markdown') {
    return 'markdown';
  }
  if (mime === 'text/csv' || mime === 'application/csv' || mime === 'text/tab-separated-values') {
    return 'table';
  }
  if (
    mime === 'text/xml' ||
    mime === 'application/xml' ||
    mime.endsWith('+xml') ||
    mime === 'application/yaml' ||
    mime === 'text/yaml' ||
    mime === 'application/x-yaml' ||
    mime === 'text/x-yaml' ||
    mime === 'application/toml' ||
    mime === 'text/javascript' ||
    mime === 'application/javascript' ||
    mime === 'text/css'
  ) {
    return 'text';
  }

  if (mime === 'text/plain' || mime === '') {
    const ext = getPathnameExtension(input.url);
    const extFormat = EXTENSION_TO_FORMAT[ext];
    if (extFormat) {
      return extFormat;
    }
    if (looksLikeJsonSample(input.textSample)) {
      return 'json';
    }
    if (mime === 'text/plain') {
      return 'text';
    }
  }

  return null;
}

const RICH_TEXT_FORMAT_ORDER: readonly ViewerFormat[] = ['json', 'markdown', 'table', 'image'];

export function getRichTextFallbackExtensions(formats: Record<ViewerFormat, boolean>): string[] {
  const extensions: string[] = [];
  for (const format of RICH_TEXT_FORMAT_ORDER) {
    if (!formats[format]) continue;
    const list = RICH_TEXT_EXTENSIONS[format];
    if (list) extensions.push(...list);
  }
  return extensions;
}
