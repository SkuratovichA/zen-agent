// The slice of Zen's privileged window that the script touches.
// These are not published types; each member was checked against Zen 1.25.1b.

interface Document {
  createXULElement(name: string): Element;
}

interface FrameMessages {
  addMessageListener(name: string, listener: (message: { readonly data: unknown }) => void): void;
  removeMessageListener(name: string, listener: (message: { readonly data: unknown }) => void): void;
  /** Runs a script in the tab's own process, where `content` is the page's window. */
  loadFrameScript(url: string, allowDelayedLoad: boolean): void;
}

interface ZenBrowser extends Element {
  readonly currentURI?: { readonly spec: string };
  /** Null while Zen has not loaded the tab. */
  readonly messageManager: FrameMessages | null;
  readonly browsingContext: {
    readonly currentWindowGlobal: { drawSnapshot(rect: null, scale: number, background: string): Promise<ImageBitmap> } | null;
  } | null;
}

interface ZenTab extends Element {
  readonly label: string;
  readonly selected: boolean;
  readonly closing: boolean;
  readonly linkedPanel: string;
  readonly linkedBrowser: ZenBrowser;
}

interface ZenSpace {
  readonly uuid: string;
  readonly name: string;
  readonly containerTabId?: number;
}

declare const gBrowser: {
  readonly tabContainer: EventTarget;
  /** Setting it selects the tab. */
  selectedTab: ZenTab;
  addTrustedTab(url: string, options: { inBackground: boolean; userContextId?: number }): ZenTab;
  removeTab(tab: ZenTab): void;
};

declare const gZenWorkspaces: {
  /** The tabs of every space. `gBrowser.tabs` holds only those of the space on screen. */
  readonly allStoredTabs: Iterable<ZenTab>;
  /** The id of the space the person is looking at. */
  readonly activeWorkspace?: string;
  getWorkspaces(): readonly ZenSpace[];
  moveTabToWorkspace(tab: ZenTab, spaceId: string): unknown;
  /** Shows another space. */
  changeWorkspaceWithID(spaceId: string): Promise<unknown>;
};

/** A map the browser's main process shares with every process that runs pages. */
interface SharedData {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  /** Sends the changes to the other processes now, not when the browser is next idle. */
  flush(): void;
}

declare const Services: {
  /** The main process's side of the messages between it and the processes that run pages. */
  readonly ppmm: { readonly sharedData: SharedData };
};

interface ZenAgentHandle {
  readonly version: string;
  /** Takes a Command as JSON text and answers with a Reply as JSON text: the caller lives in another compartment. */
  call(command: string): Promise<string>;
  /** The marks as JSON text, for the build that replaces this one. The first build had no such method. */
  dump?(): string;
  /** Removes everything the script added to this window. */
  stop(): void;
}

interface Window {
  gZenAgent?: ZenAgentHandle;
}

/** Replaced by the build with a hash of the script, so a newer build replaces an older one in a running window. */
declare const __VERSION__: string;
