import type { ViewerFormat } from './types';
import { isFileUrl } from './url';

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
  topojson: 'json',
  webmanifest: 'json',
  jsonld: 'json',
  har: 'json',
  ipynb: 'json',
  png: 'image',
  apng: 'image',
  jpg: 'image',
  jpeg: 'image',
  jfif: 'image',
  pjpeg: 'image',
  pjp: 'image',
  webp: 'image',
  gif: 'image',
  avif: 'image',
  bmp: 'image',
  ico: 'image',
  cur: 'image',
  svg: 'image',
  md: 'markdown',
  markdown: 'markdown',
  mkd: 'markdown',
  mdown: 'markdown',
  mdwn: 'markdown',
  csv: 'table',
  tsv: 'table',
  txt: 'text',
  text: 'text',
  log: 'text',
  diff: 'text',
  patch: 'text',
  srt: 'text',
  vtt: 'text',
  nfo: 'text',
  xml: 'text',
  xsd: 'text',
  xsl: 'text',
  xslt: 'text',
  rss: 'text',
  atom: 'text',
  plist: 'text',
  gpx: 'text',
  kml: 'text',
  yaml: 'text',
  yml: 'text',
  toml: 'text',
  ini: 'text',
  conf: 'text',
  cfg: 'text',
  properties: 'text',
  env: 'text',
  js: 'text',
  mjs: 'text',
  cjs: 'text',
  jsx: 'text',
  ts: 'text',
  mts: 'text',
  tsx: 'text',
  css: 'text',
  scss: 'text',
  less: 'text',
  sh: 'text',
  bash: 'text',
  zsh: 'text',
  ps1: 'text',
  sql: 'text',
  py: 'text',
  pyw: 'text',
  java: 'text',
  c: 'text',
  h: 'text',
  cpp: 'text',
  hpp: 'text',
  cs: 'text',
  go: 'text',
  rs: 'text',
  rb: 'text',
  php: 'text',
  swift: 'text',
  kt: 'text',
  lua: 'text',
  r: 'text',
  bat: 'text',
  cmd: 'text',
};

const TEXT_DOTFILES = new Set([
  '.env',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.npmrc',
]);

const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  json: 'application/json',
  geojson: 'application/geo+json',
  topojson: 'application/json',
  webmanifest: 'application/manifest+json',
  jsonld: 'application/ld+json',
  har: 'application/json',
  ipynb: 'application/json',
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  pjp: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  cur: 'image/x-icon',
  svg: 'image/svg+xml',
  md: 'text/markdown',
  markdown: 'text/markdown',
  mkd: 'text/markdown',
  mdown: 'text/markdown',
  mdwn: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  xsd: 'application/xml',
  xsl: 'application/xml',
  xslt: 'application/xml',
  rss: 'application/rss+xml',
  atom: 'application/atom+xml',
  plist: 'application/xml',
  gpx: 'application/gpx+xml',
  kml: 'application/vnd.google-earth.kml+xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  jsx: 'text/javascript',
  ts: 'text/typescript',
  mts: 'text/typescript',
  tsx: 'text/typescript',
  css: 'text/css',
  txt: 'text/plain',
  text: 'text/plain',
  log: 'text/plain',
};

function stripMimeParameters(rawMime?: string): string {
  if (!rawMime) return '';
  return rawMime.split(';')[0].trim().toLowerCase();
}

function getPathnameParts(rawUrl: string): { lastSegment: string; endsWithSlash: boolean; ext: string } {
  try {
    const pathname = new URL(rawUrl).pathname;
    if (pathname.endsWith('/')) {
      return { lastSegment: '', endsWithSlash: true, ext: '' };
    }
    const lastSegment = pathname.split('/').pop() ?? '';
    const dotIdx = lastSegment.lastIndexOf('.');
    const ext =
      dotIdx > 0 && dotIdx < lastSegment.length - 1
        ? lastSegment.slice(dotIdx + 1).toLowerCase()
        : '';
    return { lastSegment, endsWithSlash: false, ext };
  } catch {
    return { lastSegment: '', endsWithSlash: false, ext: '' };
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

export function inferMimeTypeFromUrl(rawUrl: string): string | null {
  const { lastSegment, endsWithSlash, ext } = getPathnameParts(rawUrl);
  if (endsWithSlash || !lastSegment) return null;
  if (ext && EXTENSION_TO_MIME[ext]) {
    return EXTENSION_TO_MIME[ext];
  }
  if (TEXT_DOTFILES.has(lastSegment.toLowerCase()) || EXTENSION_TO_FORMAT[ext] === 'text') {
    return 'text/plain';
  }
  return null;
}

export function detectLocalFileFormat(rawUrl: string): ViewerFormat | null {
  if (!isFileUrl(rawUrl)) return null;
  const { endsWithSlash } = getPathnameParts(rawUrl);
  if (endsWithSlash) return null;
  return detectFormat({ url: rawUrl });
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
    const { lastSegment, endsWithSlash, ext } = getPathnameParts(input.url);
    if (!endsWithSlash) {
      const extFormat = EXTENSION_TO_FORMAT[ext];
      if (extFormat) {
        return extFormat;
      }
      if (TEXT_DOTFILES.has(lastSegment.toLowerCase())) {
        return 'text';
      }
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
