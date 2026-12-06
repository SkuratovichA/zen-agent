// The slice of Zen's privileged window that the script touches.
// These are not published types; each member was checked against Zen 1.25.1b.

interface Document {
  createXULElement(name: string): Element;
}

interface ZenBrowser extends Element {
  readonly currentURI?: { readonly spec: string };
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
  readonly tabs: readonly ZenTab[];
  readonly tabContainer: EventTarget;
  addTrustedTab(url: string, options: { inBackground: boolean; userContextId?: number }): ZenTab;
  removeTab(tab: ZenTab): void;
};

declare const gZenWorkspaces: {
  getWorkspaces(): readonly ZenSpace[];
  moveTabToWorkspace(tab: ZenTab, spaceId: string): unknown;
};

declare const ChromeUtils: {
  importESModule(url: "chrome://remote/content/shared/NavigableManager.sys.mjs"): {
    readonly NavigableManager: { getIdForBrowser(browser: ZenBrowser): string };
  };
};

interface ZenAgentHandle {
  readonly version: string;
  /** Takes a Command as JSON text and answers with a Reply as JSON text: the caller lives in another compartment. */
  call(command: string): string;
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
