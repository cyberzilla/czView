import { beforeEach, vi } from 'vitest';

type StorageRecord = Record<string, unknown>;
type StorageChangeListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: 'sync' | 'local' | 'session'
) => void;

function createMemoryStorage(
  areaName: 'sync' | 'local' | 'session',
  listeners: Set<StorageChangeListener>
) {
  let store: StorageRecord = {};

  return {
    _reset() {
      store = {};
    },
    async get(keys?: string | string[] | StorageRecord | null): Promise<StorageRecord> {
      if (keys == null) return { ...store };
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: store[keys] } : {};
      }
      if (Array.isArray(keys)) {
        const result: StorageRecord = {};
        for (const key of keys) {
          if (key in store) result[key] = store[key];
        }
        return result;
      }
      const result: StorageRecord = {};
      for (const [key, fallback] of Object.entries(keys)) {
        result[key] = key in store ? store[key] : fallback;
      }
      return result;
    },
    async set(items: StorageRecord): Promise<void> {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [key, newValue] of Object.entries(items)) {
        const oldValue = store[key];
        store[key] = structuredClone(newValue);
        changes[key] = { oldValue, newValue: structuredClone(newValue) };
      }
      for (const listener of listeners) {
        listener(changes, areaName);
      }
    },
    async remove(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const key of list) {
        if (key in store) {
          changes[key] = { oldValue: store[key], newValue: undefined };
          delete store[key];
        }
      }
      if (Object.keys(changes).length > 0) {
        for (const listener of listeners) {
          listener(changes, areaName);
        }
      }
    },
    async clear(): Promise<void> {
      store = {};
    },
  };
}

export function createChromeMock() {
  const storageListeners = new Set<StorageChangeListener>();
  const sync = createMemoryStorage('sync', storageListeners);
  const local = createMemoryStorage('local', storageListeners);
  const session = createMemoryStorage('session', storageListeners);

  let dynamicRules: chrome.declarativeNetRequest.Rule[] = [];
  let sessionRules: chrome.declarativeNetRequest.Rule[] = [];
  let allowedFileSchemeAccess = true;

  const onInstalledListeners = new Set<(details: { reason: string; previousVersion?: string }) => void>();
  const onStartupListeners = new Set<() => void>();
  const onMessageListeners = new Set<
    (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void
    ) => boolean | void
  >();
  const onTabCreatedListeners = new Set<(tab: chrome.tabs.Tab) => void>();
  const onTabRemovedListeners = new Set<(tabId: number) => void>();
  const onTabUpdatedListeners = new Set<
    (tabId: number, changeInfo: { status?: string; url?: string }, tab: chrome.tabs.Tab) => void
  >();
  const onBeforeNavigateListeners = new Set<
    (details: { tabId: number; frameId: number; url: string }) => void
  >();

  return {
    _reset() {
      sync._reset();
      local._reset();
      session._reset();
      dynamicRules = [];
      sessionRules = [];
      allowedFileSchemeAccess = true;
      storageListeners.clear();
      onInstalledListeners.clear();
      onStartupListeners.clear();
      onMessageListeners.clear();
      onTabCreatedListeners.clear();
      onTabRemovedListeners.clear();
      onTabUpdatedListeners.clear();
      onBeforeNavigateListeners.clear();
    },
    _setAllowedFileSchemeAccess(allowed: boolean) {
      allowedFileSchemeAccess = allowed;
    },
    extension: {
      isAllowedFileSchemeAccess: vi.fn(async () => allowedFileSchemeAccess),
    },
    runtime: {
      id: 'czview-test-extension-id',
      getURL: vi.fn((path: string) => {
        const normalized = path.replace(/^\/+/, '');
        return `chrome-extension://czview-test-extension-id/${normalized}`;
      }),
      sendMessage: vi.fn(async () => ({ ok: true })),
      openOptionsPage: vi.fn(async () => undefined),
      onInstalled: {
        addListener: vi.fn((fn) => onInstalledListeners.add(fn)),
        removeListener: vi.fn((fn) => onInstalledListeners.delete(fn)),
        _emit: (details: { reason: string; previousVersion?: string }) => {
          for (const fn of onInstalledListeners) fn(details);
        },
      },
      onStartup: {
        addListener: vi.fn((fn) => onStartupListeners.add(fn)),
        removeListener: vi.fn((fn) => onStartupListeners.delete(fn)),
        _emit: () => {
          for (const fn of onStartupListeners) fn();
        },
      },
      onMessage: {
        addListener: vi.fn((fn) => onMessageListeners.add(fn)),
        removeListener: vi.fn((fn) => onMessageListeners.delete(fn)),
        _emit: (
          message: unknown,
          sender: chrome.runtime.MessageSender,
          sendResponse: (response?: unknown) => void
        ) => {
          let keepOpen = false;
          for (const fn of onMessageListeners) {
            if (fn(message, sender, sendResponse) === true) keepOpen = true;
          }
          return keepOpen;
        },
      },
    },
    storage: {
      sync,
      local,
      session,
      onChanged: {
        addListener: vi.fn((fn) => storageListeners.add(fn)),
        removeListener: vi.fn((fn) => storageListeners.delete(fn)),
      },
    },
    declarativeNetRequest: {
      getDynamicRules: vi.fn(async () => [...dynamicRules]),
      updateDynamicRules: vi.fn(
        async (opts: chrome.declarativeNetRequest.UpdateRuleOptions) => {
          const removeIds = new Set(opts.removeRuleIds ?? []);
          dynamicRules = dynamicRules.filter((r) => !removeIds.has(r.id));
          if (opts.addRules) dynamicRules.push(...structuredClone(opts.addRules));
        }
      ),
      getSessionRules: vi.fn(async () => [...sessionRules]),
      updateSessionRules: vi.fn(
        async (opts: chrome.declarativeNetRequest.UpdateRuleOptions) => {
          const removeIds = new Set(opts.removeRuleIds ?? []);
          sessionRules = sessionRules.filter((r) => !removeIds.has(r.id));
          if (opts.addRules) sessionRules.push(...structuredClone(opts.addRules));
        }
      ),
    },
    tabs: {
      query: vi.fn(async () => []),
      update: vi.fn(async () => ({}) as chrome.tabs.Tab),
      reload: vi.fn(async () => undefined),
      create: vi.fn(async () => ({}) as chrome.tabs.Tab),
      onCreated: {
        addListener: vi.fn((fn) => onTabCreatedListeners.add(fn)),
        removeListener: vi.fn((fn) => onTabCreatedListeners.delete(fn)),
        _emit: (tab: chrome.tabs.Tab) => {
          for (const fn of onTabCreatedListeners) fn(tab);
        },
      },
      onRemoved: {
        addListener: vi.fn((fn) => onTabRemovedListeners.add(fn)),
        removeListener: vi.fn((fn) => onTabRemovedListeners.delete(fn)),
        _emit: (tabId: number) => {
          for (const fn of onTabRemovedListeners) fn(tabId);
        },
      },
      onUpdated: {
        addListener: vi.fn((fn) => onTabUpdatedListeners.add(fn)),
        removeListener: vi.fn((fn) => onTabUpdatedListeners.delete(fn)),
        _emit: (
          tabId: number,
          changeInfo: { status?: string; url?: string },
          tab: chrome.tabs.Tab
        ) => {
          for (const fn of onTabUpdatedListeners) fn(tabId, changeInfo, tab);
        },
      },
    },
    webNavigation: {
      onBeforeNavigate: {
        addListener: vi.fn((fn) => onBeforeNavigateListeners.add(fn)),
        removeListener: vi.fn((fn) => onBeforeNavigateListeners.delete(fn)),
        _emit: (details: { tabId: number; frameId: number; url: string }) => {
          for (const fn of onBeforeNavigateListeners) fn(details);
        },
      },
    },
  };
}

export const chromeMock = createChromeMock();

Object.defineProperty(globalThis, 'chrome', {
  value: chromeMock,
  writable: true,
  configurable: true,
});

if (typeof URL.createObjectURL !== 'function') {
  Object.defineProperty(URL, 'createObjectURL', {
    value: vi.fn(() => 'blob:mock-object-url'),
    writable: true,
    configurable: true,
  });
}

if (typeof URL.revokeObjectURL !== 'function') {
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  chromeMock._reset();
  vi.restoreAllMocks();
});
