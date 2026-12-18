// The few Chrome extension APIs this extension calls, typed by hand instead of adding
// @types/chrome (NS-128: no new dependency). Only what popup.ts, options.ts, background.ts and
// udemy-content.ts use.
declare namespace chrome {
  namespace storage {
    const local: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      // Never the extension key (NS-532): it lives in key-store.ts, out of content scripts' reach.
      set(items: Record<string, string> & { token?: never }): Promise<void>;
      remove(keys: string[]): Promise<void>;
    };
    // In memory for this browser session; content scripts can't read it by default (NS-524 keeps
    // its page tally here: counts and Northstar's own link only).
    const session: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, string>): Promise<void>;
      remove(keys: string[]): Promise<void>;
    };
  }
  namespace tabs {
    // URL fields may be missing for pages without the matching host permission.
    type Tab = { id?: number; url?: string; pendingUrl?: string; active: boolean; status?: string };
    function query(query: { active: true; currentWindow: true }): Promise<Tab[]>;
    // Opens a page in a new tab; needs no permission (NS-524 opens only Northstar's own page).
    function create(properties: { url: string; active?: boolean }): Promise<Tab>;
  }
  namespace scripting {
    function executeScript<T>(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      func: () => T;
    }): Promise<{ frameId?: number; result?: T }[]>;
    // With arguments, into chosen frames (frame 0 is the tab's main frame).
    function executeScript<A extends unknown[], T>(injection: {
      target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
      // Chrome's default is ISOLATED: the extension's own world, out of the page's scripts' reach.
      world?: "ISOLATED";
      func: (...args: A) => T;
      args: A;
    }): Promise<{ frameId?: number; result?: T }[]>;
  }
  namespace runtime {
    interface Port {
      name: string;
      sender?: MessageSender;
      postMessage(message: unknown): void;
      disconnect(): void;
      onMessage: { addListener(fn: (message: unknown) => void): void };
      onDisconnect: { addListener(fn: () => void): void };
    }
    function connect(options: { name: string }): Port;
    const onConnect: { addListener(fn: (port: Port) => void): void };
    const onInstalled: { addListener(fn: () => void): void };
    const onStartup: { addListener(fn: () => void): void };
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
