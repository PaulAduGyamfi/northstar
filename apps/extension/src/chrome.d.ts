// The few Chrome extension APIs this extension calls, typed by hand instead of adding
// @types/chrome (NS-128: no new dependency). Only what popup.ts, options.ts, background.ts and
// udemy-content.ts use.
declare namespace chrome {
  namespace storage {
    const local: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, string>): Promise<void>;
    };
  }
  namespace tabs {
    // URL fields may be missing for pages without the matching host permission.
    type Tab = { id?: number; url?: string; pendingUrl?: string; active: boolean; status?: string };
    function query(query: { active: true; currentWindow: true }): Promise<Tab[]>;
    function create(properties: { active: false; url: string }): Promise<Tab>;
    function get(tabId: number): Promise<Tab>;
    function update(tabId: number, properties: { url: string }): Promise<Tab | undefined>;
    function remove(tabId: number): Promise<void>;
    const onActivated: {
      addListener(listener: (info: { tabId: number }) => void): void;
      removeListener(listener: (info: { tabId: number }) => void): void;
    };
  }
  namespace scripting {
    function executeScript<T>(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      func: () => T;
    }): Promise<{ frameId?: number; result?: T }[]>;
    // With arguments, into chosen frames (frame 0 is the tab's main frame).
    function executeScript<A extends unknown[], T>(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      func: (...args: A) => T;
      args: A;
    }): Promise<{ frameId?: number; result?: T }[]>;
  }
  namespace runtime {
    function openOptionsPage(): Promise<void>;
    const id: string;
    type MessageSender = {
      id?: string;
      tab?: tabs.Tab;
      url?: string;
      frameId?: number;
      origin?: string;
    };
    function sendMessage(message: unknown): Promise<unknown>;
    const onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: MessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
  }
}
