import type { PdfDefaultZoom, ThemeMode, ViewerSettings } from '../shared/types';
import { getSettings, resetSettings, saveSettings } from '../shared/settings';
import { normalizeDomain } from '../shared/url';

const MB = 1024 * 1024;

export async function initOptionsPage(doc: Document = document): Promise<void> {
  const root = doc.getElementById('options-root');
  if (!root) return;

  let settings: ViewerSettings = await getSettings();
  let domainError = '';
  let fileSchemeAllowed: boolean | null = null;
  if (typeof chrome !== 'undefined' && typeof chrome.extension?.isAllowedFileSchemeAccess === 'function') {
    try {
      fileSchemeAllowed = await chrome.extension.isAllowedFileSchemeAccess();
    } catch {
      fileSchemeAllowed = null;
    }
  }

  const render = () => {
    root.textContent = '';

    const shell = doc.createElement('div');
    shell.className = 'cz-opt-shell';

    const title = doc.createElement('h1');
    title.textContent = 'czView Options';
    shell.appendChild(title);

    // Preferences Card
    const prefsCard = doc.createElement('section');
    prefsCard.className = 'cz-opt-card';
    const prefsH2 = doc.createElement('h2');
    prefsH2.textContent = 'Viewer Preferences';
    prefsCard.appendChild(prefsH2);

    const themeRow = doc.createElement('label');
    themeRow.className = 'cz-opt-row';
    themeRow.textContent = 'Default Theme';
    const themeSelect = doc.createElement('select');
    themeSelect.className = 'cz-opt-input';
    themeSelect.dataset.role = 'theme-select';
    for (const mode of ['system', 'light', 'dark'] as ThemeMode[]) {
      const opt = doc.createElement('option');
      opt.value = mode;
      opt.textContent = mode[0].toUpperCase() + mode.slice(1);
      opt.selected = settings.theme === mode;
      themeSelect.appendChild(opt);
    }
    themeSelect.addEventListener('change', () => {
      void (async () => {
        settings = await saveSettings({ theme: themeSelect.value as ThemeMode });
      })();
    });
    themeRow.appendChild(themeSelect);

    const pdfZoomRow = doc.createElement('label');
    pdfZoomRow.className = 'cz-opt-row';
    pdfZoomRow.textContent = 'Default PDF Zoom';
    const pdfSelect = doc.createElement('select');
    pdfSelect.className = 'cz-opt-input';
    pdfSelect.dataset.role = 'pdf-zoom-select';
    for (const [val, label] of [
      ['page-width', 'Page Width'],
      ['page-fit', 'Fit Page'],
      ['100', '100%'],
    ] as [PdfDefaultZoom, string][]) {
      const opt = doc.createElement('option');
      opt.value = val;
      opt.textContent = label;
      opt.selected = settings.pdfDefaultZoom === val;
      pdfSelect.appendChild(opt);
    }
    pdfSelect.addEventListener('change', () => {
      void (async () => {
        settings = await saveSettings({ pdfDefaultZoom: pdfSelect.value as PdfDefaultZoom });
      })();
    });
    pdfZoomRow.appendChild(pdfSelect);

    const richLimitRow = doc.createElement('label');
    richLimitRow.className = 'cz-opt-row';
    richLimitRow.textContent = 'Rich Text Formatting Limit (MB)';
    const richLimitInput = doc.createElement('input');
    richLimitInput.type = 'number';
    richLimitInput.min = '1';
    richLimitInput.max = '50';
    richLimitInput.className = 'cz-opt-input';
    richLimitInput.dataset.role = 'rich-limit-mb';
    richLimitInput.value = String(Math.round(settings.textRichLimitBytes / MB));
    richLimitInput.addEventListener('change', () => {
      const mb = Number(richLimitInput.value);
      if (!Number.isFinite(mb) || mb <= 0) return;
      void (async () => {
        settings = await saveSettings({ textRichLimitBytes: mb * MB });
        render();
      })();
    });
    richLimitRow.appendChild(richLimitInput);

    const maxTextRow = doc.createElement('label');
    maxTextRow.className = 'cz-opt-row';
    maxTextRow.textContent = 'Max Auto-Load Text Size (MB)';
    const maxTextInput = doc.createElement('input');
    maxTextInput.type = 'number';
    maxTextInput.min = '1';
    maxTextInput.max = '200';
    maxTextInput.className = 'cz-opt-input';
    maxTextInput.dataset.role = 'max-text-mb';
    maxTextInput.value = String(Math.round(settings.maxTextBytes / MB));
    maxTextInput.addEventListener('change', () => {
      const mb = Number(maxTextInput.value);
      if (!Number.isFinite(mb) || mb <= 0) return;
      void (async () => {
        settings = await saveSettings({ maxTextBytes: mb * MB });
        render();
      })();
    });
    maxTextRow.appendChild(maxTextInput);

    prefsCard.append(themeRow, pdfZoomRow, richLimitRow, maxTextRow);
    shell.appendChild(prefsCard);

    // Local Files Card
    const localCard = doc.createElement('section');
    localCard.className = 'cz-opt-card';
    const localH2 = doc.createElement('h2');
    localH2.textContent = 'Local Files (file://)';
    const localRow = doc.createElement('div');
    localRow.className = 'cz-opt-row';
    const localStatus = doc.createElement('span');
    localStatus.dataset.role = 'local-file-status';
    if (fileSchemeAllowed === true) {
      localStatus.textContent = 'Enabled ("Allow access to file URLs" is active).';
    } else if (fileSchemeAllowed === false) {
      localStatus.textContent =
        'Disabled — open Extension Details and turn on "Allow access to file URLs" to open local files automatically.';
    } else {
      localStatus.textContent =
        'Enable "Allow access to file URLs" in Extension Details to allow czView to open local file:// documents.';
    }
    const localBtn = doc.createElement('button');
    localBtn.type = 'button';
    localBtn.className = 'cz-opt-btn';
    localBtn.dataset.role = 'open-ext-details';
    localBtn.textContent = 'Extension Details';
    localBtn.addEventListener('click', () => {
      const id = typeof chrome !== 'undefined' ? chrome.runtime?.id : undefined;
      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        void chrome.tabs.create({
          url: id ? `chrome://extensions/?id=${id}` : 'chrome://extensions/',
        });
      }
    });
    localRow.append(localStatus, localBtn);
    localCard.append(localH2, localRow);
    shell.appendChild(localCard);

    // Excluded Domains Card
    const domainsCard = doc.createElement('section');
    domainsCard.className = 'cz-opt-card';
    const domH2 = doc.createElement('h2');
    domH2.textContent = 'Excluded Domains';
    domainsCard.appendChild(domH2);

    const form = doc.createElement('form');
    form.className = 'cz-opt-form';
    form.dataset.role = 'domain-form';

    const input = doc.createElement('input');
    input.type = 'text';
    input.className = 'cz-opt-input';
    input.dataset.role = 'domain-input';
    input.placeholder = 'example.com';

    const addBtn = doc.createElement('button');
    addBtn.type = 'submit';
    addBtn.className = 'cz-opt-btn';
    addBtn.textContent = 'Add';

    form.append(input, addBtn);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const domain = normalizeDomain(input.value);
      if (!domain) {
        domainError = 'Enter a valid hostname (e.g. docs.example.com).';
        render();
        return;
      }
      domainError = '';
      if (!settings.excludedDomains.includes(domain)) {
        void (async () => {
          settings = await saveSettings({
            excludedDomains: [...settings.excludedDomains, domain],
          });
          render();
        })();
      }
    });
    domainsCard.appendChild(form);

    if (domainError) {
      const errEl = doc.createElement('div');
      errEl.className = 'cz-opt-error';
      errEl.textContent = domainError;
      domainsCard.appendChild(errEl);
    }

    const list = doc.createElement('ul');
    list.className = 'cz-opt-list';
    for (const domain of settings.excludedDomains) {
      const li = doc.createElement('li');
      const span = doc.createElement('span');
      span.textContent = domain;
      const removeBtn = doc.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'cz-opt-btn';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        void (async () => {
          settings = await saveSettings({
            excludedDomains: settings.excludedDomains.filter((d) => d !== domain),
          });
          render();
        })();
      });
      li.append(span, removeBtn);
      list.appendChild(li);
    }
    domainsCard.appendChild(list);
    shell.appendChild(domainsCard);

    // Reset Defaults
    const resetRow = doc.createElement('div');
    const resetBtn = doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'cz-opt-btn';
    resetBtn.dataset.role = 'reset-defaults';
    resetBtn.textContent = 'Reset to Defaults';
    resetBtn.addEventListener('click', () => {
      void (async () => {
        settings = await resetSettings();
        domainError = '';
        render();
      })();
    });
    resetRow.appendChild(resetBtn);
    shell.appendChild(resetRow);

    root.appendChild(shell);
  };

  render();
}

if (typeof window !== 'undefined' && window.location.pathname.endsWith('/options.html')) {
  void initOptionsPage();
}
