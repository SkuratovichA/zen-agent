import { match } from "ts-pattern";
import { expire, next, parseCommand, parseMarks, refuse, sublabel, toWire } from "../protocol.ts";
import type { AgentMark, Command, Reply, TabInfo } from "../protocol.ts";
import { CSS, MARK_ATTRIBUTE, NOTE_CLASS } from "./styles.ts";

// The script that runs inside a Zen browser window. It keeps the marks, draws
// them in the sidebar, and is the only judge of which agent holds which tab.

const STYLE_ID = "zen-agent-style";
/** How long a finished tab keeps its dot once the person has opened it. */
const SEEN_MS = 1500;

function start(carried: ReadonlyMap<string, AgentMark>): void {
  const marks = new Map<ZenTab, AgentMark>();
  const { NavigableManager } = ChromeUtils.importESModule("chrome://remote/content/shared/NavigableManager.sys.mjs");

  const style = document.createElementNS("http://www.w3.org/1999/xhtml", "style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.documentElement.appendChild(style);

  const pageOf = (tab: ZenTab): Element | null => tab.linkedBrowser.closest(".browserSidebarContainer");

  function paint(tab: ZenTab): void {
    const mark = marks.get(tab);
    const container = tab.querySelector(".tab-label-container");
    const existing = container?.querySelector(`.${NOTE_CLASS}`);
    if (!mark) {
      tab.removeAttribute(MARK_ATTRIBUTE);
      pageOf(tab)?.removeAttribute(MARK_ATTRIBUTE);
      existing?.remove();
      return;
    }
    tab.setAttribute(MARK_ATTRIBUTE, mark.state);
    pageOf(tab)?.setAttribute(MARK_ATTRIBUTE, mark.state);
    const note = existing ?? container?.appendChild(document.createXULElement("label"));
    if (!note) return;
    note.className = NOTE_CLASS;
    note.textContent = sublabel(mark);
  }

  function put(tab: ZenTab, mark: AgentMark | null): void {
    if (mark) marks.set(tab, mark);
    else marks.delete(tab);
    paint(tab);
  }

  const spaceName = (tab: ZenTab): string =>
    gZenWorkspaces.getWorkspaces().find(space => space.uuid === tab.getAttribute("zen-workspace-id"))?.name ?? "";

  const info = (tab: ZenTab): TabInfo => ({
    tab: tab.linkedPanel,
    handle: NavigableManager.getIdForBrowser(tab.linkedBrowser),
    title: tab.label,
    url: tab.linkedBrowser.currentURI?.spec ?? "",
    space: spaceName(tab),
    selected: tab.selected,
    mark: marks.get(tab) ?? null,
  });

  for (const tab of gBrowser.tabs) {
    const mark = carried.get(tab.linkedPanel);
    if (mark) put(tab, mark);
  }

  const realTabs = (): readonly ZenTab[] => gBrowser.tabs.filter(tab => !tab.closing && !tab.hasAttribute("zen-empty-tab"));

  function open(command: Extract<Command, { do: "open" }>, now: number): Reply<"open"> {
    const spaces = gZenWorkspaces.getWorkspaces();
    const space = command.space === undefined ? undefined : spaces.find(each => each.name.toLowerCase() === command.space?.toLowerCase());
    if (command.space !== undefined && !space) return refuse({ kind: "no-space", space: command.space, spaces: spaces.map(each => each.name) });
    const tab = gBrowser.addTrustedTab(command.url, { inBackground: true, userContextId: space?.containerTabId ?? 0 });
    if (space) gZenWorkspaces.moveTabToWorkspace(tab, space.uuid);
    const taken = next(null, { do: "take", agent: command.agent, tab: tab.linkedPanel, note: command.note }, now);
    if (taken.ok) put(tab, taken.value);
    return { ok: true, value: info(tab) };
  }

  function onTab(command: Exclude<Command, { do: "open" | "tabs" }>, now: number): Reply {
    const tab = realTabs().find(each => each.linkedPanel === command.tab);
    if (!tab) return refuse({ kind: "no-tab", tab: command.tab });
    // Closing is giving the tab up, and then the tab goes too.
    const after = next(marks.get(tab) ?? null, command.do === "close" ? { ...command, do: "release" } : command, now);
    if (!after.ok) return after;
    put(tab, after.value);
    const value = info(tab);
    if (command.do === "close") gBrowser.removeTab(tab);
    return { ok: true, value };
  }

  const answer = (command: Command, now: number): Reply =>
    match(command)
      .returnType<Reply>()
      .with({ do: "tabs" }, () => ({ ok: true, value: realTabs().map(info) }))
      .with({ do: "open" }, opening => open(opening, now))
      .otherwise(tabCommand => onTab(tabCommand, now));

  // A silent agent loses its tabs, and a closed tab loses its mark.
  const ticker = window.setInterval(() => {
    const now = Date.now();
    for (const [tab, mark] of marks) {
      if (!tab.isConnected) marks.delete(tab);
      else if (expire(mark, now) !== mark) put(tab, expire(mark, now));
    }
  }, 1000);

  // Opening a finished tab is the person saying "seen".
  const seen = (event: Event): void => {
    const tab = gBrowser.tabs.find(each => each === event.target);
    if (!tab || marks.get(tab)?.state !== "done") return;
    window.setTimeout(() => {
      if (tab.selected && marks.get(tab)?.state === "done") put(tab, null);
    }, SEEN_MS);
  };
  gBrowser.tabContainer.addEventListener("TabSelect", seen);

  window.gZenAgent = {
    version: __VERSION__,
    call(command): string {
      const parsed = parseCommand(JSON.parse(command));
      return JSON.stringify(toWire(parsed.ok ? answer(parsed.value, Date.now()) : parsed));
    },
    dump: () => JSON.stringify([...marks].map(([tab, mark]) => [tab.linkedPanel, mark])),
    stop(): void {
      window.clearInterval(ticker);
      gBrowser.tabContainer.removeEventListener("TabSelect", seen);
      for (const tab of [...marks.keys()]) put(tab, null);
      style.remove();
      delete window.gZenAgent;
    },
  };
}

// A newer build takes over the marks of the one it replaces.
const previous = window.gZenAgent;
if (previous?.version !== __VERSION__) {
  const carried = parseMarks(JSON.parse(previous?.dump?.() ?? "[]"));
  previous?.stop();
  start(carried);
}
