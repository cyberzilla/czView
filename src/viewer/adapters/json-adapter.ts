import type { LottiePlayer } from 'lottie-web';
import type {
  AdapterContext,
  FileDescriptor,
  MountedAdapter,
  ToolbarAction,
  ViewerAdapter,
} from '../../shared/types';
import { formatBytes } from '../components/toolbar';
import { isLottiePayload, mountLottiePreview } from './lottie-preview';

type JsonViewMode = 'lottie' | 'tree' | 'pretty' | 'raw';

export interface JsonAdapterDeps {
  loadLottiePlayer?: () => Promise<LottiePlayer>;
}

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function formatJsonPath(segments: (string | number)[]): string {
  let path = '$';
  for (const segment of segments) {
    if (typeof segment === 'number') {
      path += `[${segment}]`;
    } else if (IDENTIFIER_RE.test(segment)) {
      path += `.${segment}`;
    } else {
      const escaped = segment.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      path += `['${escaped}']`;
    }
  }
  return path;
}

export function filterJsonValue(value: unknown, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;

  if (value === null) return 'null'.includes(needle);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).toLowerCase().includes(needle);
  }
  if (Array.isArray(value)) {
    return value.some((item) => filterJsonValue(item, needle));
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key.toLowerCase().includes(needle) || filterJsonValue(child, needle)) {
        return true;
      }
    }
  }
  return false;
}

function getValueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createChevronIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('cz-json-chevron');

  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M6 4l4 4-4 4');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');

  svg.appendChild(path);
  return svg;
}

function createLeafSpacer(doc: Document): HTMLElement {
  const spacer = doc.createElement('span');
  spacer.className = 'cz-json-spacer';
  spacer.setAttribute('aria-hidden', 'true');

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.classList.add('cz-json-leaf-dot');

  const circle = doc.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '8');
  circle.setAttribute('cy', '8');
  circle.setAttribute('r', '2');
  circle.setAttribute('fill', 'currentColor');

  svg.appendChild(circle);
  spacer.appendChild(svg);
  return spacer;
}

function renderRawBlock(doc: Document, text: string): HTMLElement {
  const pre = doc.createElement('pre');
  pre.className = 'cz-code-raw';
  pre.textContent = text;
  return pre;
}

export function createJsonAdapter(deps?: JsonAdapterDeps): ViewerAdapter {
  return {
    format: 'json',
    label: 'JSON',
    mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
      const doc = container.ownerDocument;
      const rawText = file.text ?? '';
      let parsedData: unknown;
      let parseError: string | null = null;

      try {
        parsedData = JSON.parse(rawText);
      } catch (err) {
        parseError = err instanceof Error ? err.message : 'Invalid JSON payload.';
      }

      const isLottie = parseError === null && isLottiePayload(parsedData);
      if (isLottie) {
        ctx.onFormatLabelChange?.('Lottie');
      }

      const isOversize = (file.byteLength ?? rawText.length) > ctx.settings.textRichLimitBytes;
      let mode: JsonViewMode = parseError || isOversize ? 'raw' : isLottie ? 'lottie' : 'tree';
      let forceRich = false;
      let expansionMode: 'default' | 'all' | 'collapsed' = 'default';
      let query = '';
      let prettyCache: string | null = null;
      let copyAllLabel = 'Copy JSON';
      let copyAllTimer: ReturnType<typeof setTimeout> | null = null;
      let mountedLottie: { destroy: () => void } | null = null;
      const buttonTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

    const shell = doc.createElement('div');
    shell.className = 'cz-json-shell';

    const noticeHost = doc.createElement('div');
    const searchBar = doc.createElement('div');
    searchBar.className = 'cz-subbar';

    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'cz-input';
    searchInput.placeholder = 'Filter keys or values...';

    const expandBtn = doc.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'cz-btn';
    expandBtn.dataset.role = 'json-expand-all';
    expandBtn.textContent = 'Expand All';

    const collapseBtn = doc.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'cz-btn';
    collapseBtn.dataset.role = 'json-collapse-all';
    collapseBtn.textContent = 'Collapse All';

    searchBar.append(searchInput, expandBtn, collapseBtn);

    const contentHost = doc.createElement('div');
    contentHost.className = 'cz-json-content';

    shell.append(noticeHost, searchBar, contentHost);
    container.textContent = '';
    container.appendChild(shell);

    const copyText = (text: string, feedbackTarget?: { btn: HTMLButtonElement; baseLabel: string }) => {
      void (async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
          } else {
            return;
          }
          if (feedbackTarget) {
            const { btn, baseLabel } = feedbackTarget;
            const prevTimer = buttonTimers.get(btn);
            if (prevTimer) clearTimeout(prevTimer);
            btn.textContent = 'Copied';
            const timer = setTimeout(() => {
              btn.textContent = baseLabel;
              buttonTimers.delete(btn);
            }, 900);
            buttonTimers.set(btn, timer);
          } else {
            if (copyAllTimer) clearTimeout(copyAllTimer);
            copyAllLabel = 'Copied!';
            syncActions();
            copyAllTimer = setTimeout(() => {
              copyAllLabel = 'Copy JSON';
              copyAllTimer = null;
              syncActions();
            }, 1200);
          }
        } catch {
          // Ignore clipboard permissions error in headless tests
        }
      })();
    };

    const renderNotice = () => {
      noticeHost.textContent = '';
      if (parseError) {
        const notice = doc.createElement('div');
        notice.className = 'cz-notice';
        notice.textContent = `Invalid JSON (${parseError}). Showing raw payload.`;
        noticeHost.appendChild(notice);
        return;
      }
      if (isOversize && !forceRich && mode === 'raw') {
        const notice = doc.createElement('div');
        notice.className = 'cz-notice';
        const msg = doc.createElement('span');
        msg.textContent = isLottie
          ? `Large Lottie JSON (${formatBytes(file.byteLength)}) opened in raw mode to keep the tab responsive.`
          : `Large JSON (${formatBytes(file.byteLength)}) opened in raw mode to keep the tab responsive.`;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'cz-btn cz-btn-primary';
        btn.dataset.role = 'render-tree-anyway';
        btn.textContent = isLottie ? 'Render Lottie Anyway' : 'Render Tree Anyway';
        btn.addEventListener('click', () => {
          forceRich = true;
          mode = isLottie ? 'lottie' : 'tree';
          render();
        });
        notice.append(msg, btn);
        noticeHost.appendChild(notice);
      }
    };

    const buildNodeElement = (
      keyLabel: string | number | null,
      value: unknown,
      segments: (string | number)[],
      depth: number,
      ancestorMatched: boolean
    ): HTMLElement => {
      const row = doc.createElement('div');
      row.className = 'cz-json-node';

      const isContainer = value !== null && typeof value === 'object';
      const line = doc.createElement('div');
      line.className = 'cz-json-line';

      const pathStr = formatJsonPath(segments);
      const needle = query.trim().toLowerCase();
      const keyMatches = Boolean(needle && keyLabel !== null && String(keyLabel).toLowerCase().includes(needle));
      const selfOrAncestorMatched = ancestorMatched || keyMatches;

      let toggleBtn: HTMLButtonElement | null = null;
      let childrenHost: HTMLElement | null = null;
      let populated = false;

      const shouldOpenInitially =
        Boolean(needle) ||
        expansionMode === 'all' ||
        (expansionMode === 'collapsed' ? depth === 0 : depth < 2);

      if (isContainer) {
        const entries = Array.isArray(value)
          ? value.map((item, idx) => [idx, item] as [number, unknown])
          : Object.entries(value as Record<string, unknown>);
        const hasChildren = entries.length > 0;

        if (hasChildren) {
          toggleBtn = doc.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'cz-json-toggle';
          toggleBtn.setAttribute('aria-expanded', String(shouldOpenInitially));
          toggleBtn.setAttribute('aria-label', shouldOpenInitially ? 'Collapse node' : 'Expand node');
          toggleBtn.title = shouldOpenInitially ? 'Collapse' : 'Expand';
          toggleBtn.appendChild(createChevronIcon(doc));
          line.appendChild(toggleBtn);
        } else {
          line.appendChild(createLeafSpacer(doc));
        }

        if (keyLabel !== null) {
          const keyEl = doc.createElement('span');
          keyEl.className = 'cz-json-key';
          keyEl.textContent = `${String(keyLabel)}: `;
          line.appendChild(keyEl);
        }

        const summary = doc.createElement('span');
        summary.className = 'cz-json-summary';
        summary.textContent = Array.isArray(value)
          ? `[${entries.length}]`
          : `{${entries.length}}`;
        line.appendChild(summary);

        if (hasChildren) {
          childrenHost = doc.createElement('div');
          childrenHost.className = 'cz-json-children';
          childrenHost.hidden = !shouldOpenInitially;

          const populateChildren = () => {
            if (populated || !childrenHost) return;
            populated = true;
            for (const [childKey, childVal] of entries) {
              if (
                needle &&
                !selfOrAncestorMatched &&
                !String(childKey).toLowerCase().includes(needle) &&
                !filterJsonValue(childVal, needle)
              ) {
                continue;
              }
              childrenHost.appendChild(
                buildNodeElement(
                  childKey,
                  childVal,
                  [...segments, childKey],
                  depth + 1,
                  selfOrAncestorMatched
                )
              );
            }
          };

          if (shouldOpenInitially) {
            populateChildren();
          }

          toggleBtn?.addEventListener('click', () => {
            if (!childrenHost || !toggleBtn) return;
            const nextHidden = !childrenHost.hidden;
            const isOpen = !nextHidden;
            childrenHost.hidden = nextHidden;
            toggleBtn.setAttribute('aria-expanded', String(isOpen));
            toggleBtn.setAttribute('aria-label', isOpen ? 'Collapse node' : 'Expand node');
            toggleBtn.title = isOpen ? 'Collapse' : 'Expand';
            if (isOpen) {
              populateChildren();
            }
          });
        }
      } else {
        line.appendChild(createLeafSpacer(doc));

        if (keyLabel !== null) {
          const keyEl = doc.createElement('span');
          keyEl.className = 'cz-json-key';
          keyEl.textContent = `${String(keyLabel)}: `;
          line.appendChild(keyEl);
        }

        const valEl = doc.createElement('span');
        const type = getValueType(value);
        valEl.className = `cz-json-val cz-json-${type}`;
        valEl.textContent = typeof value === 'string' ? `"${value}"` : String(value);
        line.appendChild(valEl);
      }

      const actionsWrap = doc.createElement('span');
      actionsWrap.className = 'cz-json-row-actions';

      const copyPathBtn = doc.createElement('button');
      copyPathBtn.type = 'button';
      copyPathBtn.className = 'cz-mini-btn';
      copyPathBtn.dataset.role = 'copy-path';
      copyPathBtn.textContent = 'Path';
      copyPathBtn.title = `Copy ${pathStr}`;
      copyPathBtn.addEventListener('click', () =>
        copyText(pathStr, { btn: copyPathBtn, baseLabel: 'Path' })
      );

      const copyValBtn = doc.createElement('button');
      copyValBtn.type = 'button';
      copyValBtn.className = 'cz-mini-btn';
      copyValBtn.dataset.role = 'copy-value';
      copyValBtn.textContent = 'Value';
      copyValBtn.addEventListener('click', () => {
        const serialized =
          typeof value === 'string' ? value : JSON.stringify(value, null, 2);
        copyText(serialized, { btn: copyValBtn, baseLabel: 'Value' });
      });

      actionsWrap.append(copyPathBtn, copyValBtn);
      line.appendChild(actionsWrap);
      row.appendChild(line);
      if (childrenHost) row.appendChild(childrenHost);
      return row;
    };

    const getVisibleRootPayload = (): string => {
      if (mode === 'pretty' && parseError === null) {
        if (prettyCache === null) {
          prettyCache = JSON.stringify(parsedData, null, 2);
        }
        return prettyCache;
      }
      return rawText;
    };

    const syncActions = () => {
      const canFormat = parseError === null;
      const actions: ToolbarAction[] = [];

      if (isLottie) {
        actions.push({
          id: 'json-mode-lottie',
          label: 'Lottie',
          active: mode === 'lottie',
          disabled: !canFormat,
          onClick: () => {
            mode = 'lottie';
            render();
          },
        });
      }

      actions.push(
        {
          id: 'json-mode-tree',
          label: 'Tree',
          active: mode === 'tree',
          disabled: !canFormat,
          onClick: () => {
            mode = 'tree';
            render();
          },
        },
        {
          id: 'json-mode-pretty',
          label: 'Pretty',
          active: mode === 'pretty',
          disabled: !canFormat,
          onClick: () => {
            mode = 'pretty';
            render();
          },
        },
        {
          id: 'json-mode-raw',
          label: 'Raw',
          active: mode === 'raw',
          onClick: () => {
            mode = 'raw';
            render();
          },
        },
        { kind: 'divider', id: 'json-div-1' },
        {
          id: 'json-copy-all',
          label: copyAllLabel,
          onClick: () => copyText(getVisibleRootPayload()),
        }
      );

      ctx.onHeaderActions(actions);
    };

    const render = () => {
      mountedLottie?.destroy();
      mountedLottie = null;

      renderNotice();
      syncActions();
      searchBar.hidden = mode !== 'tree' || parseError !== null;
      const isLottieMode = mode === 'lottie' && isLottie && parseError === null;
      contentHost.className = isLottieMode
        ? 'cz-json-content cz-json-content-lottie'
        : 'cz-json-content';
      contentHost.textContent = '';

      if (isLottieMode) {
        mountedLottie = mountLottiePreview(contentHost, {
          fileUrl: file.url,
          data: parsedData as Record<string, unknown>,
          byteLength: file.byteLength,
          loadPlayer: deps?.loadLottiePlayer,
          onFallbackMode: (nextMode) => {
            mode = nextMode;
            render();
          },
          onStatusChange: ctx.onStatusChange,
        });
        return;
      }

      if (mode === 'raw' || parseError !== null) {
        contentHost.appendChild(renderRawBlock(doc, rawText));
      } else if (mode === 'pretty') {
        if (prettyCache === null) {
          prettyCache = JSON.stringify(parsedData, null, 2);
        }
        contentHost.appendChild(renderRawBlock(doc, prettyCache));
      } else {
        contentHost.appendChild(buildNodeElement(null, parsedData, [], 0, false));
      }

      const rootCount =
        parsedData && typeof parsedData === 'object'
          ? Array.isArray(parsedData)
            ? `${parsedData.length} items`
            : `${Object.keys(parsedData as Record<string, unknown>).length} keys`
          : typeof parsedData;
      ctx.onStatusChange(
        `${isLottie ? 'Lottie JSON' : 'JSON'} · ${parseError ? 'Parse error' : rootCount} · ${formatBytes(file.byteLength)}`
      );
    };

    searchInput.addEventListener('input', () => {
      query = searchInput.value;
      if (mode === 'tree') render();
    });
    expandBtn.addEventListener('click', () => {
      expansionMode = 'all';
      render();
    });
    collapseBtn.addEventListener('click', () => {
      expansionMode = 'collapsed';
      query = '';
      searchInput.value = '';
      render();
    });

    render();

    return {
      destroy: () => {
        mountedLottie?.destroy();
        mountedLottie = null;
        if (copyAllTimer) {
          clearTimeout(copyAllTimer);
          copyAllTimer = null;
        }
        contentHost.textContent = '';
      },
    };
    },
  };
}

export const jsonAdapter: ViewerAdapter = createJsonAdapter();
