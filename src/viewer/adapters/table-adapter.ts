import type { AdapterContext, FileDescriptor, MountedAdapter, ViewerAdapter } from '../../shared/types';
import { formatBytes } from '../components/toolbar';

export interface ParsedTable {
  delimiter: ',' | '\t';
  headers: string[];
  rows: string[][];
}

const PAGE_SIZE = 200;

function detectDelimiter(input: string): ',' | '\t' {
  const firstLine = input.split(/\r?\n/, 1)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  return tabCount > commaCount ? '\t' : ',';
}

export function parseDelimitedText(
  input: string,
  explicitDelimiter?: ',' | '\t'
): ParsedTable {
  const normalized = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const delimiter = explicitDelimiter ?? detectDelimiter(normalized);

  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (normalized[i + 1] === '\n') i++;
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    records.push(row);
  }

  const nonEmpty = records.filter((r) => !(r.length === 1 && r[0] === ''));
  if (nonEmpty.length === 0) {
    return { delimiter, headers: [], rows: [] };
  }

  const [headers, ...rows] = nonEmpty;
  return { delimiter, headers, rows };
}

function compareCells(aRaw: string, bRaw: string): number {
  const aTrim = aRaw.trim();
  const bTrim = bRaw.trim();
  if (aTrim !== '' && bTrim !== '') {
    const aNum = Number(aTrim);
    const bNum = Number(bTrim);
    if (Number.isFinite(aNum) && Number.isFinite(bNum)) {
      return aNum - bNum;
    }
  }
  return aRaw.localeCompare(bRaw, undefined, { numeric: true, sensitivity: 'base' });
}

export const tableAdapter: ViewerAdapter = {
  format: 'table',
  label: 'Table',
  mount(container: HTMLElement, file: FileDescriptor, ctx: AdapterContext): MountedAdapter {
    const doc = container.ownerDocument;
    const rawText = file.text ?? '';
    const explicit =
      file.contentType.includes('tab-separated') ||
      file.filename.toLowerCase().endsWith('.tsv')
        ? '\t'
        : undefined;

    const parsed = parseDelimitedText(rawText, explicit);
    let mode: 'table' | 'raw' = 'table';
    let filterQuery = '';
    let sortCol: number | null = null;
    let sortDir: 'asc' | 'desc' = 'asc';
    let page = 1;

    const shell = doc.createElement('div');
    shell.className = 'cz-table-shell';

    const subbar = doc.createElement('div');
    subbar.className = 'cz-subbar';

    const searchInput = doc.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'cz-input';
    searchInput.placeholder = 'Filter table rows...';

    const pageInfo = doc.createElement('span');
    pageInfo.className = 'cz-muted-text';

    const prevPageBtn = doc.createElement('button');
    prevPageBtn.type = 'button';
    prevPageBtn.className = 'cz-btn';
    prevPageBtn.textContent = 'Prev Page';

    const nextPageBtn = doc.createElement('button');
    nextPageBtn.type = 'button';
    nextPageBtn.className = 'cz-btn';
    nextPageBtn.textContent = 'Next Page';

    subbar.append(searchInput, prevPageBtn, nextPageBtn, pageInfo);

    const bodyHost = doc.createElement('div');
    bodyHost.className = 'cz-table-host';

    shell.append(subbar, bodyHost);
    container.textContent = '';
    container.appendChild(shell);

    const getVisibleRows = (): string[][] => {
      const needle = filterQuery.trim().toLowerCase();
      let list = needle
        ? parsed.rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(needle)))
        : [...parsed.rows];

      if (sortCol !== null) {
        const col = sortCol;
        const dir = sortDir === 'asc' ? 1 : -1;
        list = [...list].sort((a, b) => dir * compareCells(a[col] ?? '', b[col] ?? ''));
      }
      return list;
    };

    const syncActions = () => {
      ctx.onHeaderActions([
        {
          id: 'table-mode-table',
          label: 'Table',
          active: mode === 'table',
          onClick: () => {
            mode = 'table';
            render();
          },
        },
        {
          id: 'table-mode-raw',
          label: 'Raw',
          active: mode === 'raw',
          onClick: () => {
            mode = 'raw';
            render();
          },
        },
      ]);
    };

    const render = () => {
      syncActions();
      subbar.hidden = mode !== 'table';
      bodyHost.textContent = '';

      if (mode === 'raw') {
        const pre = doc.createElement('pre');
        pre.className = 'cz-code-raw cz-table-raw';
        pre.textContent = rawText;
        bodyHost.appendChild(pre);
        ctx.onStatusChange(
          `${parsed.delimiter === '\t' ? 'TSV' : 'CSV'} · ${parsed.rows.length} rows · ${formatBytes(file.byteLength)}`
        );
        return;
      }

      const visible = getVisibleRows();
      const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
      page = Math.min(Math.max(1, page), totalPages);
      const start = (page - 1) * PAGE_SIZE;
      const slice = visible.slice(start, start + PAGE_SIZE);

      prevPageBtn.disabled = page <= 1;
      nextPageBtn.disabled = page >= totalPages;
      pageInfo.textContent = `Page ${page} / ${totalPages} (${visible.length} rows)`;

      const table = doc.createElement('table');
      table.className = 'cz-data-table';

      const thead = doc.createElement('thead');
      const headRow = doc.createElement('tr');
      const rowNumTh = doc.createElement('th');
      rowNumTh.textContent = '#';
      headRow.appendChild(rowNumTh);

      parsed.headers.forEach((header, idx) => {
        const th = doc.createElement('th');
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'cz-th-sort';
        const marker = sortCol === idx ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
        btn.textContent = `${header}${marker}`;
        btn.addEventListener('click', () => {
          if (sortCol === idx) {
            sortDir = sortDir === 'asc' ? 'desc' : 'asc';
          } else {
            sortCol = idx;
            sortDir = 'asc';
          }
          page = 1;
          render();
        });
        th.appendChild(btn);
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);

      const tbody = doc.createElement('tbody');
      slice.forEach((rowCells, offset) => {
        const tr = doc.createElement('tr');
        const idxTd = doc.createElement('td');
        idxTd.className = 'cz-row-idx';
        idxTd.textContent = String(start + offset + 1);
        tr.appendChild(idxTd);

        for (let c = 0; c < parsed.headers.length; c++) {
          const td = doc.createElement('td');
          td.textContent = rowCells[c] ?? '';
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      });

      table.append(thead, tbody);
      bodyHost.appendChild(table);
      ctx.onStatusChange(
        `${parsed.delimiter === '\t' ? 'TSV' : 'CSV'} · ${visible.length} rows × ${parsed.headers.length} cols · ${formatBytes(file.byteLength)}`
      );
    };

    searchInput.addEventListener('input', () => {
      filterQuery = searchInput.value;
      page = 1;
      render();
    });
    prevPageBtn.addEventListener('click', () => {
      if (page > 1) {
        page--;
        render();
      }
    });
    nextPageBtn.addEventListener('click', () => {
      page++;
      render();
    });

    render();

    return {
      destroy: () => {
        bodyHost.textContent = '';
      },
    };
  },
};
