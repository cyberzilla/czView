import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings';
import { parseDelimitedText, tableAdapter } from '../../../src/viewer/adapters/table-adapter';

describe('parseDelimitedText', () => {
  it('parses RFC-4180 quoted commas, escaped quotes, embedded newlines, CRLF, and TSV', () => {
    const csv = 'name,note,score\r\n"Doe, ""Jane""","line1\nline2",42\r\nBob,ok,7';
    expect(parseDelimitedText(csv, ',')).toEqual({
      delimiter: ',',
      headers: ['name', 'note', 'score'],
      rows: [
        ['Doe, "Jane"', 'line1\nline2', '42'],
        ['Bob', 'ok', '7'],
      ],
    });

    const tsv = 'id\tname\n1\tAlpha\n2\tBeta';
    expect(parseDelimitedText(tsv)).toEqual({
      delimiter: '\t',
      headers: ['id', 'name'],
      rows: [
        ['1', 'Alpha'],
        ['2', 'Beta'],
      ],
    });
  });
});

describe('tableAdapter', () => {
  it('renders paginated sortable/filterable table safely without XSS and toggles raw view', () => {
    const csv = [
      'item,qty',
      '"<script>alert(1)</script>",20',
      'apples,3',
      'bananas,100',
    ].join('\n');

    const container = document.createElement('main');
    let actions: { id: string; onClick: () => void }[] = [];

    const mounted = tableAdapter.mount(
      container,
      {
        url: 'https://example.com/stock.csv',
        fragment: '',
        filename: 'stock.csv',
        contentType: 'text/csv',
        format: 'table',
        byteLength: csv.length,
        text: csv,
      },
      {
        settings: DEFAULT_SETTINGS,
        onStatusChange: () => {},
        onHeaderActions: (list) => {
          actions = list.filter((a) => a.kind !== 'divider') as typeof actions;
        },
      }
    ) as { destroy: () => void };

    expect(container.querySelectorAll('script')).toHaveLength(0);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);

    // Sort numerically ascending on qty column
    const qtyHeaderBtn = container.querySelectorAll('thead th button')[1] as HTMLButtonElement;
    qtyHeaderBtn.click();
    const firstSortedCell = container.querySelector('tbody tr td:nth-child(2)')?.textContent;
    expect(firstSortedCell).toBe('apples');
    const firstQty = container.querySelector('tbody tr td:nth-child(3)')?.textContent;
    expect(firstQty).toBe('3');

    // Search filter
    const search = container.querySelector('input[type="search"]') as HTMLInputElement;
    search.value = 'bananas';
    search.dispatchEvent(new Event('input'));
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);

    // Toggle Raw
    actions.find((a) => a.id === 'table-mode-raw')?.onClick();
    expect(container.querySelector('pre.cz-code-raw')?.textContent).toBe(csv);

    mounted.destroy();
  });
});
