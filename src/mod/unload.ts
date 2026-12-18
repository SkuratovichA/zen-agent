import type { AgentMark } from "../protocol.ts";

// Which pages the script unloads. Zen keeps a page loaded until the browser restarts,
// and a loaded page holds its memory whether or not anyone looks at it.

/** The setting in `about:config` with the idle time in minutes. Zero switches the unloading off. */
export const IDLE_MINUTES_PREF = "zen-agent.unload-after-minutes";
/** How long a loaded tab may go unused before its page is unloaded, when the setting is absent. */
export const IDLE_MINUTES = 120;
/** How often the tabs are checked. */
export const SWEEP_MS = 60_000;
/** How many pages one check unloads at most: each is asked first whether it may go, and the window waits for the answer. */
export const SWEEP_MOST = 5;

/** What decides whether a tab's page may be unloaded. */
export interface TabUse {
  /** False while Zen holds only the tab's address, with no page behind it. */
  readonly loaded: boolean;
  /** The page is drawn in the window now. */
  readonly onScreen: boolean;
  /** One of the tabs Zen shows in every space. */
  readonly essential: boolean;
  /** The page plays sound, shows a video in a window of its own, or shares the camera, the microphone or the screen. */
  readonly live: boolean;
  /** An extension told the browser never to unload this page. */
  readonly kept: boolean;
  /** When the person last had the tab open. */
  readonly lastAccessed: number;
  /** When the page last refused to go, as one with unsaved input does. */
  readonly refusedAt: number | null;
  readonly mark: AgentMark | null;
}

/** When the tab was last of use: the person had it open, an agent finished on it, or its page refused to go. */
const lastUse = ({ lastAccessed, refusedAt, mark }: TabUse): number => Math.max(lastAccessed, refusedAt ?? 0, mark?.state === "done" ? mark.at : 0);

/** Whether the tab's page has gone unused for `idleMs` and nothing needs it. The tab itself always stays. */
export const mayUnload = (tab: TabUse, now: number, idleMs: number): boolean =>
  idleMs > 0 &&
  tab.loaded &&
  !tab.onScreen &&
  !tab.essential &&
  !tab.live &&
  !tab.kept &&
  tab.mark?.state !== "working" &&
  tab.mark?.state !== "waiting" &&
  now - lastUse(tab) >= idleMs;

/** The tabs one check unloads: the longest unused first. */
export const idleTabs = <Tab>(tabs: readonly (readonly [Tab, TabUse])[], now: number, idleMs: number): readonly Tab[] =>
  tabs
    .filter(([, use]) => mayUnload(use, now, idleMs))
    .toSorted(([, one], [, other]) => lastUse(one) - lastUse(other))
    .slice(0, SWEEP_MOST)
    .map(([tab]) => tab);
