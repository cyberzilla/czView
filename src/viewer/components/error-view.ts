import type { FetchOutcome } from '../../shared/types';
import { formatBytes } from './toolbar';

export interface ErrorViewCallbacks {
  onOpenRaw: () => void;
  onForceLoadLarge?: () => void;
  onRetry?: () => void;
  onOpenExtensionSettings?: () => void;
}

function getHeading(outcome: Exclude<FetchOutcome, { kind: 'ready' }> | { kind: 'invalid-url' | 'iframe-blocked' | 'missing-adapter'; message: string }): string {
  switch (outcome.kind) {
    case 'auth-required':
      return 'Authentication Required';
    case 'file-access-denied':
      return 'Local File Access Required';
    case 'html-response':
      return 'HTML Page Returned';
    case 'attachment-response':
      return 'Download Attachment Detected';
    case 'oversize':
      return 'Large File Guard Triggered';
    case 'iframe-blocked':
      return 'Embedded Viewing Blocked';
    case 'invalid-url':
      return 'Invalid File URL';
    case 'missing-adapter':
      return 'No Viewer Available';
    case 'network-error':
      return 'Unable to Load File';
  }
}

export function renderErrorView(
  host: HTMLElement,
  outcome:
    | Exclude<FetchOutcome, { kind: 'ready' }>
    | { kind: 'invalid-url' | 'iframe-blocked' | 'missing-adapter'; message: string },
  targetUrl: string | null,
  callbacks: ErrorViewCallbacks
): void {
  const doc = host.ownerDocument;
  host.textContent = '';

  const card = doc.createElement('section');
  card.className = 'cz-card';

  const heading = doc.createElement('h2');
  heading.textContent = getHeading(outcome);

  const desc = doc.createElement('p');
  if (outcome.kind === 'oversize' && typeof outcome.contentLength === 'number') {
    desc.textContent = `${outcome.message} (${formatBytes(outcome.contentLength)})`;
  } else {
    desc.textContent = outcome.message;
  }

  card.append(heading, desc);

  if (targetUrl) {
    const urlNote = doc.createElement('p');
    urlNote.className = 'cz-url';
    urlNote.textContent = targetUrl;
    card.appendChild(urlNote);
  }

  const actions = doc.createElement('div');
  actions.className = 'cz-card-actions';

  if (outcome.kind === 'file-access-denied' && callbacks.onOpenExtensionSettings) {
    const settingsBtn = doc.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'cz-btn cz-btn-primary';
    settingsBtn.dataset.role = 'error-open-ext-settings';
    settingsBtn.textContent = 'Open Extension Details';
    settingsBtn.addEventListener('click', callbacks.onOpenExtensionSettings);
    actions.appendChild(settingsBtn);
  }

  if (targetUrl && outcome.kind !== 'iframe-blocked' && outcome.kind !== 'invalid-url') {
    const openRawBtn = doc.createElement('button');
    openRawBtn.type = 'button';
    openRawBtn.className =
      outcome.kind === 'file-access-denied' && callbacks.onOpenExtensionSettings
        ? 'cz-btn'
        : 'cz-btn cz-btn-primary';
    openRawBtn.dataset.role = 'error-open-raw';
    openRawBtn.textContent = 'Open Directly in Browser';
    openRawBtn.addEventListener('click', callbacks.onOpenRaw);
    actions.appendChild(openRawBtn);
  }

  if (outcome.kind === 'oversize' && callbacks.onForceLoadLarge) {
    const loadBtn = doc.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'cz-btn';
    loadBtn.dataset.role = 'error-load-anyway';
    loadBtn.textContent = 'Load Anyway';
    loadBtn.addEventListener('click', callbacks.onForceLoadLarge);
    actions.appendChild(loadBtn);
  }

  if ((outcome.kind === 'network-error' || outcome.kind === 'file-access-denied') && callbacks.onRetry) {
    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'cz-btn';
    retryBtn.dataset.role = 'error-retry';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', callbacks.onRetry);
    actions.appendChild(retryBtn);
  }

  card.appendChild(actions);
  host.appendChild(card);
}
