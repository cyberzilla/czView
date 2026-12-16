import type { AdapterContext, FileDescriptor, MountedAdapter, ViewerAdapter } from '../../shared/types';
import { formatBytes } from '../components/toolbar';

type PdfJsModule = typeof import('pdfjs-dist');

interface OutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items?: OutlineItem[];
}

interface PdfDocLike {
  numPages: number;
  getPage: (pageNum: number) => Promise<PdfPageLike>;
  getOutline: () => Promise<OutlineItem[] | null>;
  getDestination?: (dest: string) => Promise<unknown[] | null>;
  getPageIndex?: (ref: unknown) => Promise<number>;
  destroy: () => Promise<void>;
}

interface PdfPageLike {
  getViewport: (opts: { scale: number; rotation?: number }) => {
    width: number;
    height: number;
    scale: number;
    rotation: number;
  };
  render: (opts: {
    canvasContext: CanvasRenderingContext2D;
    viewport: unknown;
    canvas: HTMLCanvasElement;
  }) => { promise: Promise<void>; cancel: () => void };
  getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
}

interface SearchMatch {
  pageNum: number;
  matchIndex: number;
  start: number;
  end: number;
}

interface PageSearchCache {
  text: string;
  normToOrig: number[];
}

let cachedPdfJs: PdfJsModule | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (cachedPdfJs) return cachedPdfJs;
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  cachedPdfJs = pdfjsLib;
  return pdfjsLib;
}

export function clampZoom(value: number): number {
  return Math.min(4, Math.max(0.25, Math.round(value * 100) / 100));
}

export function parsePageTarget(fragment: string, maxPage: number): number | null {
  if (!fragment) return null;
  const match = fragment.match(/(?:^|&)page=(\d+)(?:&|$)/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(Math.max(1, parsed), Math.max(1, maxPage));
}

function requestPdfPassword(container: HTMLElement): Promise<string | null> {
  return new Promise((resolve) => {
    const doc = container.ownerDocument;
    const card = doc.createElement('form');
    card.className = 'cz-card';

    const title = doc.createElement('h2');
    title.textContent = 'Password Protected PDF';

    const desc = doc.createElement('p');
    desc.textContent = 'Enter the password to open this PDF document.';

    const input = doc.createElement('input');
    input.type = 'password';
    input.className = 'cz-input';
    input.placeholder = 'Document password';
    input.required = true;

    const actions = doc.createElement('div');
    actions.className = 'cz-card-actions';

    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.className = 'cz-btn cz-btn-primary';
    submit.textContent = 'Unlock PDF';

    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cz-btn';
    cancel.textContent = 'Cancel';

    cancel.addEventListener('click', () => {
      card.remove();
      resolve(null);
    });
    card.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = input.value;
      card.remove();
      resolve(value);
    });

    actions.append(submit, cancel);
    card.append(title, desc, input, actions);
    container.textContent = '';
    container.appendChild(card);
    input.focus();
  });
}

function renderPasswordCancelled(container: HTMLElement): void {
  const doc = container.ownerDocument;
  const card = doc.createElement('section');
  card.className = 'cz-card';

  const heading = doc.createElement('h2');
  heading.textContent = 'PDF Unlock Cancelled';

  const desc = doc.createElement('p');
  desc.textContent = 'Password prompt cancelled. Reload the tab to try again or use View Raw.';

  card.append(heading, desc);
  container.textContent = '';
  container.appendChild(card);
}

function normalizeForSearch(raw: string): PageSearchCache {
  let text = '';
  const normToOrig: number[] = [];
  let inSpace = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!inSpace && text.length > 0) {
        text += ' ';
        normToOrig.push(i);
        inSpace = true;
      }
    } else {
      text += ch.toLowerCase();
      normToOrig.push(i);
      inSpace = false;
    }
  }
  return { text, normToOrig };
}

function collectTextNodes(root: HTMLElement): Array<{ node: Text; start: number; end: number }> {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: Array<{ node: Text; start: number; end: number }> = [];
  let offset = 0;
  let current = walker.nextNode();

  while (current) {
    const textNode = current as Text;
    const len = textNode.nodeValue?.length ?? 0;
    if (len > 0) {
      segments.push({ node: textNode, start: offset, end: offset + len });
      offset += len;
    }
    current = walker.nextNode();
  }
  return segments;
}

function clearHighlightsInLayer(textLayer: HTMLElement): void {
  const marks = textLayer.querySelectorAll('mark.cz-pdf-highlight');
  if (marks.length === 0) return;
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(textLayer.ownerDocument.createTextNode(mark.textContent ?? ''), mark);
    parent.normalize();
  }
}

export const pdfAdapter: ViewerAdapter = {
  format: 'pdf',
  label: 'PDF',
  async mount(
    container: HTMLElement,
    file: FileDescriptor,
    ctx: AdapterContext
  ): Promise<MountedAdapter> {
    if (!file.arrayBuffer) {
      throw new Error('Missing PDF binary payload.');
    }

    const pdfjsLib = await loadPdfJs();
    const doc = container.ownerDocument;
    let destroyed = false;
    let passwordCancelled = false;
    let currentPage = 1;
    let scale = ctx.settings.pdfDefaultZoom === '100' ? 1 : 1.25;
    let rotation = 0;
    let outlineOpen = false;
    let searchOpen = false;
    let searchGeneration = 0;
    let searchMatches: SearchMatch[] = [];
    let searchCursor = -1;
    const pageRawTextCache = new Map<number, string>();

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(file.arrayBuffer),
    });

    loadingTask.onPassword = (updatePassword: (password: string) => void) => {
      void (async () => {
        const pw = await requestPdfPassword(container);
        if (pw !== null && !destroyed) {
          updatePassword(pw);
          return;
        }
        passwordCancelled = true;
        await loadingTask.destroy();
      })();
    };

    let pdfDoc: PdfDocLike;
    try {
      pdfDoc = (await loadingTask.promise) as unknown as PdfDocLike;
    } catch (err) {
      if (passwordCancelled) {
        renderPasswordCancelled(container);
        ctx.onStatusChange('PDF locked · Unlock cancelled');
        return {
          destroy: () => {
            destroyed = true;
          },
        };
      }
      if (destroyed) {
        return { destroy: () => {} };
      }
      throw err;
    }

    if (destroyed) {
      await pdfDoc.destroy();
      return { destroy: () => {} };
    }

    const totalPages = pdfDoc.numPages;
    const initialTarget = parsePageTarget(file.fragment, totalPages);
    if (initialTarget) {
      currentPage = initialTarget;
    }

    container.textContent = '';

    const shell = doc.createElement('div');
    shell.className = 'cz-pdf-shell';

    const outlinePane = doc.createElement('aside');
    outlinePane.className = 'cz-pdf-outline';
    outlinePane.hidden = true;

    const workspace = doc.createElement('div');
    workspace.className = 'cz-pdf-workspace';

    const searchBar = doc.createElement('div');
    searchBar.className = 'cz-subbar';
    searchBar.hidden = true;

    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'cz-input';
    searchInput.placeholder = 'Find in PDF...';

    const searchPrev = doc.createElement('button');
    searchPrev.type = 'button';
    searchPrev.className = 'cz-btn';
    searchPrev.textContent = 'Prev';

    const searchNext = doc.createElement('button');
    searchNext.type = 'button';
    searchNext.className = 'cz-btn';
    searchNext.textContent = 'Next';

    const searchStats = doc.createElement('span');
    searchStats.className = 'cz-muted-text';
    searchBar.append(searchInput, searchPrev, searchNext, searchStats);

    const pagesHost = doc.createElement('div');
    pagesHost.className = 'cz-pdf-pages';

    workspace.append(searchBar, pagesHost);
    shell.append(outlinePane, workspace);
    container.appendChild(shell);

    const pageContainers: HTMLElement[] = [];
    const visiblePages = new Set<number>();
    const renderedKey = new Map<number, string>();
    const activeRenders = new Map<number, { cancel: () => void }>();

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const pageWrap = doc.createElement('section');
      pageWrap.className = 'cz-pdf-page';
      pageWrap.dataset.pageNumber = String(pageNum);

      const placeholder = doc.createElement('div');
      placeholder.className = 'cz-pdf-placeholder';
      placeholder.textContent = `Page ${pageNum}`;
      pageWrap.appendChild(placeholder);

      pagesHost.appendChild(pageWrap);
      pageContainers.push(pageWrap);
    }

    const updateStatus = () => {
      const pct = Math.round(scale * 100);
      ctx.onStatusChange(
        `Page ${currentPage} / ${totalPages} · ${pct}% · ${rotation}° · ${formatBytes(file.byteLength)}`
      );
    };

    const applyPageSearchHighlights = (pageNum: number, scrollCurrent: boolean): void => {
      const wrap = pageContainers[pageNum - 1];
      if (!wrap) return;
      const textLayerDiv = wrap.querySelector('.cz-pdf-textlayer') as HTMLElement | null;
      if (!textLayerDiv) return;

      clearHighlightsInLayer(textLayerDiv);

      const matchesOnPage = searchMatches.filter((m) => m.pageNum === pageNum);
      if (matchesOnPage.length === 0) return;

      const textSegments = collectTextNodes(textLayerDiv);
      if (textSegments.length === 0) return;

      const activeMatch = searchCursor >= 0 ? searchMatches[searchCursor] : null;
      const firstMarkElements: HTMLElement[] = [];

      // Collect character-level wrappers per Text node, applied backwards so offsets stay exact
      const slicesByNode = new Map<
        Text,
        Array<{ localStart: number; localEnd: number; isCurrent: boolean }>
      >();

      for (const match of matchesOnPage) {
        const isCurrent = activeMatch?.matchIndex === match.matchIndex;
        for (const seg of textSegments) {
          if (seg.end <= match.start || seg.start >= match.end) continue;
          const localStart = Math.max(0, match.start - seg.start);
          const localEnd = Math.min(seg.end - seg.start, match.end - seg.start);
          if (localEnd <= localStart) continue;
          const list = slicesByNode.get(seg.node) ?? [];
          list.push({ localStart, localEnd, isCurrent });
          slicesByNode.set(seg.node, list);
        }
      }

      for (const [textNode, slices] of slicesByNode.entries()) {
        const parent = textNode.parentNode;
        const full = textNode.nodeValue ?? '';
        if (!parent || slices.length === 0) continue;

        slices.sort((a, b) => a.localStart - b.localStart);
        const frag = doc.createDocumentFragment();
        let cursor = 0;

        for (const slice of slices) {
          if (slice.localStart > cursor) {
            frag.appendChild(doc.createTextNode(full.slice(cursor, slice.localStart)));
          }
          const mark = doc.createElement('mark');
          mark.className = slice.isCurrent
            ? 'cz-pdf-highlight cz-pdf-highlight-current'
            : 'cz-pdf-highlight';
          mark.textContent = full.slice(slice.localStart, slice.localEnd);
          frag.appendChild(mark);
          if (slice.isCurrent) firstMarkElements.push(mark);
          cursor = Math.max(cursor, slice.localEnd);
        }
        if (cursor < full.length) {
          frag.appendChild(doc.createTextNode(full.slice(cursor)));
        }
        parent.replaceChild(frag, textNode);
      }

      if (scrollCurrent && firstMarkElements[0] && typeof firstMarkElements[0].scrollIntoView === 'function') {
        firstMarkElements[0].scrollIntoView({ behavior: 'auto', block: 'center' });
      }
    };

    const refreshAllRenderedHighlights = (scrollPageNum?: number) => {
      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (pageContainers[pageNum - 1]?.querySelector('.cz-pdf-textlayer')) {
          applyPageSearchHighlights(pageNum, pageNum === scrollPageNum);
        }
      }
    };

    const renderPage = async (pageNum: number): Promise<void> => {
      if (destroyed) return;
      const key = `${scale}:${rotation}`;
      if (renderedKey.get(pageNum) === key) {
        if (searchMatches.length > 0) {
          applyPageSearchHighlights(pageNum, false);
        }
        return;
      }

      const wrap = pageContainers[pageNum - 1];
      if (!wrap) return;

      activeRenders.get(pageNum)?.cancel();

      const page = await pdfDoc.getPage(pageNum);
      if (destroyed) return;

      const viewport = page.getViewport({ scale, rotation });
      wrap.textContent = '';
      wrap.style.width = `${Math.ceil(viewport.width)}px`;
      wrap.style.minHeight = `${Math.ceil(viewport.height)}px`;

      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.className = 'cz-pdf-canvas';

      const textLayerDiv = doc.createElement('div');
      textLayerDiv.className = 'cz-pdf-textlayer';
      textLayerDiv.style.setProperty('--total-scale-factor', String(viewport.scale));
      textLayerDiv.style.setProperty('--scale-round-x', '1px');
      textLayerDiv.style.setProperty('--scale-round-y', '1px');

      wrap.append(canvas, textLayerDiv);

      const canvasContext = canvas.getContext('2d');
      if (canvasContext) {
        const renderTask = page.render({ canvasContext, viewport, canvas });
        activeRenders.set(pageNum, renderTask);
        try {
          await renderTask.promise;
        } catch {
          return;
        }
      }

      if (!destroyed && typeof pdfjsLib.TextLayer === 'function') {
        try {
          const textContent = await page.getTextContent();
          if (!pageRawTextCache.has(pageNum)) {
            pageRawTextCache.set(
              pageNum,
              textContent.items.map((item) => item.str ?? '').join('')
            );
          }
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent as unknown as ConstructorParameters<
              typeof pdfjsLib.TextLayer
            >[0]['textContentSource'],
            container: textLayerDiv,
            viewport: viewport as unknown as ConstructorParameters<
              typeof pdfjsLib.TextLayer
            >[0]['viewport'],
          });
          await textLayer.render();
          if (!destroyed && searchMatches.length > 0) {
            const activeMatch = searchCursor >= 0 ? searchMatches[searchCursor] : null;
            applyPageSearchHighlights(pageNum, activeMatch?.pageNum === pageNum);
          }
        } catch {
          // Non-fatal: canvas remains visible even if text layer fails
        }
      }

      renderedKey.set(pageNum, key);
    };

    const jumpToPage = (pageNum: number): Promise<void> => {
      const target = Math.min(Math.max(1, pageNum), totalPages);
      currentPage = target;
      const el = pageContainers[target - 1];
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
      updateStatus();
      syncActions();
      return renderPage(target);
    };

    const rerenderVisible = () => {
      renderedKey.clear();
      const targets = new Set<number>(visiblePages);
      targets.add(currentPage);
      if (currentPage + 1 <= totalPages) targets.add(currentPage + 1);
      for (const pageNum of targets) {
        void renderPage(pageNum);
      }
      updateStatus();
      syncActions();
    };

    const computeFitScale = async (
      mode: 'page-width' | 'page-fit',
      options: { rerender?: boolean } = { rerender: true }
    ) => {
      const firstPage = await pdfDoc.getPage(1);
      if (destroyed) return;
      const baseViewport = firstPage.getViewport({ scale: 1, rotation });
      const availableW = Math.max(320, workspace.clientWidth - 48);
      const availableH = Math.max(240, workspace.clientHeight - 48);
      const next =
        mode === 'page-width'
          ? availableW / baseViewport.width
          : Math.min(availableW / baseViewport.width, availableH / baseViewport.height);
      scale = clampZoom(next);
      if (options.rerender !== false) {
        rerenderVisible();
      }
    };

    const getPageSearchText = async (pageNum: number): Promise<string> => {
      const cached = pageRawTextCache.get(pageNum);
      if (cached !== undefined) return cached;
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();
      const joined = content.items.map((item) => item.str ?? '').join('');
      pageRawTextCache.set(pageNum, joined);
      return joined;
    };

    const focusCurrentMatch = async () => {
      if (searchMatches.length === 0 || searchCursor < 0) return;
      const active = searchMatches[searchCursor];
      searchStats.textContent = `${searchCursor + 1} / ${searchMatches.length}`;
      await jumpToPage(active.pageNum);
      refreshAllRenderedHighlights(active.pageNum);
    };

    const runSearch = async () => {
      const token = ++searchGeneration;
      const rawQuery = searchInput.value;
      const normalizedQuery = normalizeForSearch(rawQuery).text.trim();
      searchMatches = [];
      searchCursor = -1;
      for (const el of pageContainers) el.classList.remove('cz-pdf-search-hit');
      refreshAllRenderedHighlights();

      if (!normalizedQuery) {
        searchStats.textContent = '';
        return;
      }

      let matchIndex = 0;
      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (destroyed || token !== searchGeneration) return;
        const pageStr = await getPageSearchText(pageNum);
        if (destroyed || token !== searchGeneration) return;

        const { text: normText, normToOrig } = normalizeForSearch(pageStr);
        let searchFrom = 0;
        let pageHasHit = false;

        while (searchFrom <= normText.length - normalizedQuery.length) {
          const hitPos = normText.indexOf(normalizedQuery, searchFrom);
          if (hitPos === -1) break;
          const origStart = normToOrig[hitPos];
          const origLastChar = normToOrig[hitPos + normalizedQuery.length - 1];
          searchMatches.push({
            pageNum,
            matchIndex: matchIndex++,
            start: origStart,
            end: origLastChar + 1,
          });
          pageHasHit = true;
          searchFrom = hitPos + normalizedQuery.length;
        }

        if (pageHasHit) {
          pageContainers[pageNum - 1]?.classList.add('cz-pdf-search-hit');
        }
      }

      if (destroyed || token !== searchGeneration) return;

      if (searchMatches.length === 0) {
        searchStats.textContent = '0 matches';
        return;
      }
      searchCursor = 0;
      await focusCurrentMatch();
    };

    const stepSearch = (delta: number) => {
      if (searchMatches.length === 0) return;
      searchCursor = (searchCursor + delta + searchMatches.length) % searchMatches.length;
      void focusCurrentMatch();
    };

    searchInput.addEventListener('input', () => {
      void runSearch();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        stepSearch(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        searchOpen = false;
        searchBar.hidden = true;
        syncActions();
      }
    });
    searchPrev.addEventListener('click', () => stepSearch(-1));
    searchNext.addEventListener('click', () => stepSearch(1));

    const resolveDestinationPage = async (dest: string | unknown[] | null): Promise<number | null> => {
      if (!dest) return null;
      const resolved =
        typeof dest === 'string'
          ? await pdfDoc.getDestination?.(dest)
          : Array.isArray(dest)
            ? dest
            : null;
      if (!Array.isArray(resolved) || resolved[0] == null) return null;
      const idx = await pdfDoc.getPageIndex?.(resolved[0]);
      return typeof idx === 'number' ? idx + 1 : null;
    };

    const buildOutlineList = (items: OutlineItem[]): HTMLUListElement => {
      const list = doc.createElement('ul');
      list.className = 'cz-outline-list';
      for (const item of items) {
        const li = doc.createElement('li');
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'cz-outline-item';
        btn.textContent = item.title;
        btn.addEventListener('click', () => {
          void (async () => {
            const targetPage = await resolveDestinationPage(item.dest);
            if (targetPage !== null) {
              void jumpToPage(targetPage);
            }
          })();
        });
        li.appendChild(btn);
        if (item.items && item.items.length > 0) {
          li.appendChild(buildOutlineList(item.items));
        }
        list.appendChild(li);
      }
      return list;
    };

    const populateOutline = async () => {
      const outline = await pdfDoc.getOutline();
      if (destroyed) return;
      outlinePane.textContent = '';
      if (!outline || outline.length === 0) {
        const empty = doc.createElement('p');
        empty.className = 'cz-muted-text';
        empty.textContent = 'No outline bookmarks.';
        outlinePane.appendChild(empty);
        return;
      }
      outlinePane.appendChild(buildOutlineList(outline));
    };

    const syncActions = () => {
      ctx.onHeaderActions([
        {
          id: 'pdf-prev',
          label: 'Prev',
          disabled: currentPage <= 1,
          onClick: () => {
            void jumpToPage(currentPage - 1);
          },
        },
        {
          id: 'pdf-next',
          label: `Next (${currentPage}/${totalPages})`,
          disabled: currentPage >= totalPages,
          onClick: () => {
            void jumpToPage(currentPage + 1);
          },
        },
        { kind: 'divider', id: 'pdf-div-1' },
        {
          id: 'pdf-zoom-out',
          label: '-',
          title: 'Zoom out',
          onClick: () => {
            scale = clampZoom(scale - 0.15);
            rerenderVisible();
          },
        },
        {
          id: 'pdf-zoom-in',
          label: '+',
          title: 'Zoom in',
          onClick: () => {
            scale = clampZoom(scale + 0.15);
            rerenderVisible();
          },
        },
        {
          id: 'pdf-fit-width',
          label: 'Fit Width',
          onClick: () => {
            void computeFitScale('page-width');
          },
        },
        {
          id: 'pdf-fit-page',
          label: 'Fit Page',
          onClick: () => {
            void computeFitScale('page-fit');
          },
        },
        {
          id: 'pdf-rotate',
          label: 'Rotate',
          onClick: () => {
            rotation = (rotation + 90) % 360;
            rerenderVisible();
          },
        },
        { kind: 'divider', id: 'pdf-div-2' },
        {
          id: 'pdf-outline',
          label: 'Outline',
          active: outlineOpen,
          onClick: () => {
            outlineOpen = !outlineOpen;
            outlinePane.hidden = !outlineOpen;
            if (outlineOpen && outlinePane.childElementCount === 0) {
              void populateOutline();
            }
            syncActions();
          },
        },
        {
          id: 'pdf-find',
          label: 'Find',
          active: searchOpen,
          onClick: () => {
            searchOpen = !searchOpen;
            searchBar.hidden = !searchOpen;
            if (searchOpen) searchInput.focus();
            syncActions();
          },
        },
        {
          id: 'pdf-print',
          label: 'Print',
          onClick: () => {
            window.print();
          },
        },
      ]);
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const num = Number((entry.target as HTMLElement).dataset.pageNumber);
            if (!Number.isFinite(num)) continue;
            if (entry.isIntersecting) {
              visiblePages.add(num);
              void renderPage(num);
            } else {
              visiblePages.delete(num);
            }
          }
          if (visiblePages.size > 0) {
            currentPage = Math.min(...visiblePages);
            updateStatus();
            syncActions();
          }
        },
        { root: pagesHost, threshold: 0 }
      );
      for (const el of pageContainers) observer.observe(el);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchOpen = true;
        searchBar.hidden = false;
        searchInput.focus();
        syncActions();
      }
    };
    doc.addEventListener('keydown', onKeyDown);

    if (ctx.settings.pdfDefaultZoom === 'page-width' || ctx.settings.pdfDefaultZoom === 'page-fit') {
      await computeFitScale(ctx.settings.pdfDefaultZoom, { rerender: false });
    }

    syncActions();
    updateStatus();
    await renderPage(currentPage);
    if (initialTarget) {
      await jumpToPage(initialTarget);
    }

    return {
      destroy: () => {
        destroyed = true;
        observer?.disconnect();
        doc.removeEventListener('keydown', onKeyDown);
        for (const task of activeRenders.values()) task.cancel();
        activeRenders.clear();
        void pdfDoc.destroy();
      },
    };
  },
};
