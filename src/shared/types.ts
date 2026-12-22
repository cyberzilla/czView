export type ViewerFormat = 'pdf' | 'json' | 'image' | 'markdown' | 'table' | 'text';

export type ThemeMode = 'system' | 'light' | 'dark';

export type PdfDefaultZoom = 'page-width' | 'page-fit' | '100';

export interface ViewerSettings {
  enabled: boolean;
  theme: ThemeMode;
  formats: Record<ViewerFormat, boolean>;
  excludedDomains: string[];
  textRichLimitBytes: number;
  maxTextBytes: number;
  pdfDefaultZoom: PdfDefaultZoom;
}

export interface ParsedViewerLocation {
  src: string;
  fragment: string;
}

export interface FileDescriptor {
  url: string;
  fragment: string;
  filename: string;
  contentType: string;
  format: ViewerFormat;
  byteLength: number | null;
  arrayBuffer?: ArrayBuffer;
  text?: string;
  blobUrl?: string;
}

export type FetchOutcome =
  | { kind: 'ready'; file: FileDescriptor }
  | {
      kind:
        | 'auth-required'
        | 'file-access-denied'
        | 'html-response'
        | 'attachment-response'
        | 'oversize'
        | 'network-error';
      status?: number;
      contentType?: string;
      contentLength?: number;
      message: string;
    };

export type ToolbarAction =
  | {
      kind?: 'button';
      id: string;
      label: string;
      title?: string;
      active?: boolean;
      disabled?: boolean;
      onClick: () => void;
    }
  | {
      kind: 'divider';
      id: string;
    };

export interface AdapterContext {
  settings: ViewerSettings;
  onStatusChange: (text: string) => void;
  onHeaderActions: (actions: ToolbarAction[]) => void;
  onFormatLabelChange?: (label: string) => void;
}

export interface MountedAdapter {
  destroy: () => void;
}

export interface ViewerAdapter {
  format: ViewerFormat;
  label: string;
  mount: (
    container: HTMLElement,
    file: FileDescriptor,
    ctx: AdapterContext
  ) => Promise<MountedAdapter> | MountedAdapter;
}

export type RuntimeMessage =
  | { type: 'OPEN_RAW_BYPASS'; url: string; tabId?: number }
  | { type: 'GET_TAB_STATE'; tabId: number }
  | { type: 'RESYNC_RULES' };

export type RuntimeResponse =
  | { ok: true; bypassed?: boolean; ruleId?: number }
  | { ok: false; error: string };
