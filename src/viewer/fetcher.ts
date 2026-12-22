import type { FetchOutcome, FileDescriptor, ViewerFormat, ViewerSettings } from '../shared/types';
import { detectFormat, inferMimeTypeFromUrl } from '../shared/formats';
import { extractFilename, isFileUrl, isSupportedViewerUrl } from '../shared/url';

export interface FetchOptions {
  signal?: AbortSignal;
  forceLarge?: boolean;
  fetchImpl?: typeof fetch;
}

export function isAttachmentDisposition(value: string | null): boolean {
  if (!value) return false;
  const leadingToken = value.split(';')[0].trim().toLowerCase();
  return leadingToken === 'attachment';
}

function stripMimeParameters(rawMime: string | null): string {
  if (!rawMime) return '';
  return rawMime.split(';')[0].trim().toLowerCase();
}

function parseDispositionFilename(disposition: string | null): string | null {
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return utf8Match[1].trim();
    }
  }
  const quotedMatch = disposition.match(/filename\s*=\s*"([^"\r\n]+)"/i);
  if (quotedMatch) return quotedMatch[1].trim();

  const plainMatch = disposition.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (plainMatch) return plainMatch[1].trim();
  return null;
}

async function cancelBodyQuietly(response: Response): Promise<void> {
  try {
    if (response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel();
    }
  } catch {
    // Best-effort cancellation on aborted header inspection
  }
}

async function readLimitedBytes(
  response: Response,
  maxBytes: number | null
): Promise<{ abortedOversize: true; readBytes: number } | { abortedOversize: false; bytes: Uint8Array }> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (maxBytes !== null && bytes.byteLength > maxBytes) {
      return { abortedOversize: true, readBytes: bytes.byteLength };
    }
    return { abortedOversize: false, bytes };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (maxBytes !== null && total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
      return { abortedOversize: true, readBytes: total };
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { abortedOversize: false, bytes: merged };
}

function isSvgResource(mime: string, url: string): boolean {
  if (mime === 'image/svg+xml') return true;
  if (mime === 'text/plain' || mime === '') {
    try {
      return new URL(url).pathname.toLowerCase().endsWith('.svg');
    } catch {
      return false;
    }
  }
  return false;
}

function readLocalFileViaXhr(url: string, signal?: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (typeof XMLHttpRequest === 'undefined') {
      reject(new Error('Unable to read local file via XMLHttpRequest.'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status !== 200 && xhr.status !== 0) {
        reject(new Error(`Local file request failed with status ${xhr.status}`));
        return;
      }
      const buffer = xhr.response instanceof ArrayBuffer ? xhr.response : new ArrayBuffer(0);
      resolve(new Response(buffer, { status: 200 }));
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error('Unable to read local file. Check that it exists and file access is allowed.'));
    };

    xhr.send();
  });
}

export async function fetchFileForViewer(
  url: string,
  fragment: string,
  settings: ViewerSettings,
  options: FetchOptions = {}
): Promise<FetchOutcome> {
  if (!isSupportedViewerUrl(url)) {
    return { kind: 'network-error', message: 'Invalid or unsupported URL scheme.' };
  }

  const isFile = isFileUrl(url);
  if (
    isFile &&
    typeof chrome !== 'undefined' &&
    typeof chrome.extension?.isAllowedFileSchemeAccess === 'function'
  ) {
    const allowed = await chrome.extension.isAllowedFileSchemeAccess();
    if (!allowed) {
      return {
        kind: 'file-access-denied',
        message:
          'Local file access is disabled for czView. Open Extension Details, enable "Allow access to file URLs", then click Retry.',
      };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(
      url,
      isFile
        ? { signal: options.signal }
        : {
            credentials: 'include',
            redirect: 'follow',
            signal: options.signal,
          }
    );
  } catch (err) {
    if (isFile && !options.fetchImpl && !(err instanceof DOMException && err.name === 'AbortError')) {
      try {
        response = await readLocalFileViaXhr(url, options.signal);
      } catch (xhrErr) {
        return {
          kind: 'network-error',
          message:
            xhrErr instanceof Error
              ? xhrErr.message
              : 'Unable to read local file. Confirm the file exists and "Allow access to file URLs" is enabled.',
        };
      }
    } else {
      return {
        kind: 'network-error',
        message: err instanceof Error ? err.message : 'Network request failed while fetching file.',
      };
    }
  }

  const rawContentType = response.headers.get('content-type');
  const mime = stripMimeParameters(rawContentType);
  const disposition = response.headers.get('content-disposition');
  const contentLengthHeader = response.headers.get('content-length');
  const contentLength =
    contentLengthHeader && /^\d+$/.test(contentLengthHeader.trim())
      ? Number(contentLengthHeader.trim())
      : undefined;

  if (!isFile && (response.status === 401 || response.status === 403)) {
    await cancelBodyQuietly(response);
    return {
      kind: 'auth-required',
      status: response.status,
      contentType: mime,
      message: `Server returned HTTP ${response.status}. This file may require first-party session cookies.`,
    };
  }

  const responseSucceeded = response.ok || (isFile && response.status === 0);
  if (!responseSucceeded) {
    await cancelBodyQuietly(response);
    return {
      kind: 'network-error',
      status: response.status,
      contentType: mime,
      message: isFile
        ? 'Unable to read local file. Verify the path exists and "Allow access to file URLs" is enabled.'
        : `Server responded with HTTP ${response.status} ${response.statusText}`.trim(),
    };
  }

  if (isAttachmentDisposition(disposition)) {
    await cancelBodyQuietly(response);
    return {
      kind: 'attachment-response',
      contentType: mime,
      message: 'Server marked this response as a file download attachment.',
    };
  }

  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    await cancelBodyQuietly(response);
    return {
      kind: 'html-response',
      contentType: mime,
      message: 'Server returned an HTML document instead of a raw file.',
    };
  }

  const preliminaryFormat = detectFormat({ mime, url });
  if (!preliminaryFormat) {
    await cancelBodyQuietly(response);
    return {
      kind: 'network-error',
      contentType: mime,
      message: `Unsupported file format (${mime || 'unknown content type'}).`,
    };
  }

  const isTextBounded = preliminaryFormat !== 'pdf' && (preliminaryFormat !== 'image' || isSvgResource(mime, url));
  const limit = !options.forceLarge && isTextBounded ? settings.maxTextBytes : null;

  if (limit !== null && contentLength !== undefined && contentLength > limit) {
    await cancelBodyQuietly(response);
    return {
      kind: 'oversize',
      contentType: mime,
      contentLength,
      message: 'File exceeds the configured safety size limit for automatic loading.',
    };
  }

  const readResult = await readLimitedBytes(response, limit);
  if (readResult.abortedOversize) {
    return {
      kind: 'oversize',
      contentType: mime,
      contentLength: readResult.readBytes,
      message: 'File stream exceeded the configured safety size limit.',
    };
  }

  const bytes = readResult.bytes;
  const filename = parseDispositionFilename(disposition) ?? extractFilename(url);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  let finalFormat: ViewerFormat = preliminaryFormat;
  let text: string | undefined;
  let blobUrl: string | undefined;

  if (preliminaryFormat === 'image') {
    const svg = isSvgResource(mime, url);
    if (svg) {
      text = decoder.decode(bytes);
    }
    const blobMime = svg ? 'image/svg+xml' : mime || 'application/octet-stream';
    const imageBuf = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    blobUrl = URL.createObjectURL(new Blob([imageBuf], { type: blobMime }));
  } else if (preliminaryFormat !== 'pdf') {
    text = decoder.decode(bytes);
    if (mime === 'text/plain' || mime === '') {
      const upgraded = detectFormat({
        mime,
        url,
        textSample: bytes.byteLength <= settings.textRichLimitBytes ? text : undefined,
      });
      if (upgraded) {
        if (settings.formats[upgraded]) {
          finalFormat = upgraded;
          if (finalFormat === 'image' && isSvgResource(mime, url)) {
            const svgBuf = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            ) as ArrayBuffer;
            blobUrl = URL.createObjectURL(new Blob([svgBuf], { type: 'image/svg+xml' }));
          }
        } else if (settings.formats.text) {
          finalFormat = 'text';
        } else {
          return {
            kind: 'network-error',
            contentType: mime,
            message: `Viewing "${upgraded}" files is disabled in czView settings.`,
          };
        }
      }
    }
  }

  const inferredMime = mime || inferMimeTypeFromUrl(url) || 'application/octet-stream';
  const file: FileDescriptor = {
    url,
    fragment,
    filename,
    contentType: inferredMime,
    format: finalFormat,
    byteLength: bytes.byteLength,
    arrayBuffer:
      finalFormat === 'pdf'
        ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
        : undefined,
    text,
    blobUrl,
  };

  return { kind: 'ready', file };
}
