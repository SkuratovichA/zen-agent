import { P, match } from "ts-pattern";
import { expire, next, parseCommand, parseMarks, refuse, sublabel, toWire, touchOf } from "../protocol.ts";
import type { AgentMark, Command, PageCommand, Reply, TabInfo } from "../protocol.ts";
import { runInPage, snapshot } from "./page.ts";
import { CSS, MARK_ATTRIBUTE, NOTE_CLASS } from "./styles.ts";
import { hideWebdriver } from "./webdriver.ts";

// The script that runs inside a Zen browser window. It keeps the marks, draws
// them in the sidebar, and is the only judge of which agent holds which tab.

const STYLE_ID = "zen-agent-style";
/** How long a finished tab keeps its dot once the person has opened it. */
const SEEN_MS = 1500;

function start(carried: ReadonlyMap<string, AgentMark>): void {
  const marks = new Map<ZenTab, AgentMark>();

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
    title: tab.label,
    url: tab.linkedBrowser.currentURI?.spec ?? "",
    space: spaceName(tab),
    container: Number(tab.getAttribute("usercontextid") ?? 0),
    selected: tab.selected,
    mark: marks.get(tab) ?? null,
  });

  const realTabs = (): readonly ZenTab[] => [...gZenWorkspaces.allStoredTabs].filter(tab => !tab.closing && !tab.hasAttribute("zen-empty-tab"));

  for (const tab of realTabs()) {
    const mark = carried.get(tab.linkedPanel);
    if (mark) put(tab, mark);
  }

  // A space keeps its logins in its own container, so a tab opened for a space must use that container:
  // in any other one the sites there have never seen the person and ask them to sign in again.
  function open(command: Extract<Command, { do: "open" }>, now: number): Reply<"open"> {
    const spaces = gZenWorkspaces.getWorkspaces();
    const active = spaces.find(each => each.uuid === gZenWorkspaces.activeWorkspace);
    const space = command.space === undefined ? active : spaces.find(each => each.name.toLowerCase() === command.space?.toLowerCase());
    if (command.space !== undefined && !space) return refuse({ kind: "no-space", space: command.space, spaces: spaces.map(each => each.name) });
    const tab = gBrowser.addTrustedTab(command.url, { inBackground: true, userContextId: space?.containerTabId ?? 0 });
    if (space && space !== active) gZenWorkspaces.moveTabToWorkspace(tab, space.uuid);
    const taken = next(null, { do: "take", agent: command.agent, tab: tab.linkedPanel, note: command.note }, now);
    if (taken.ok) put(tab, taken.value);
    return { ok: true, value: info(tab) };
  }

  /** Selects the tab, in its space, and brings the window over whatever else is on screen. */
  function raise(tab: ZenTab): void {
    const space = tab.getAttribute("zen-workspace-id");
    if (space && space !== gZenWorkspaces.activeWorkspace) gZenWorkspaces.changeWorkspaceWithID(space);
    gBrowser.selectedTab = tab;
    window.focus();
  }

  function onTab(command: Exclude<Command, PageCommand | { do: "open" | "tabs" }>, now: number): Reply {
    const tab = realTabs().find(each => each.linkedPanel === command.tab);
    if (!tab) return refuse({ kind: "no-tab", tab: command.tab });
    // Closing is giving the tab up, and then the tab goes too.
    const after = next(marks.get(tab) ?? null, command.do === "close" ? { ...command, do: "release" } : command, now);
    if (!after.ok) return after;
    put(tab, after.value);
    // The one thing that may bring Zen forward, and only when the call asked for it.
    if ((command.do === "wait" || command.do === "done") && command.raise === true) raise(tab);
    const value = info(tab);
    if (command.do === "close") gBrowser.removeTab(tab);
    return { ok: true, value };
  }

  async function inPage(command: PageCommand, now: number): Promise<Reply> {
    const tab = realTabs().find(each => each.linkedPanel === command.tab);
    if (!tab) return refuse({ kind: "no-tab", tab: command.tab });
    const after = next(marks.get(tab) ?? null, touchOf(command), now);
    if (!after.ok) return after;
    put(tab, after.value);
    const messages = tab.linkedBrowser.messageManager;
    const global = tab.linkedBrowser.browsingContext?.currentWindowGlobal;
    if (tab.hasAttribute("pending") || !messages || !global) return refuse({ kind: "unloaded", tab: command.tab });
    return match(command)
      .returnType<Promise<Reply>>()
      .with({ do: "run" }, async ({ script, timeoutMs }) => {
        const ran = await runInPage(messages, script, timeoutMs);
        return ran.ok ? { ok: true, value: { tab: info(tab), value: ran.value } } : ran;
      })
      .with({ do: "shot" }, async () => ({ ok: true, value: { tab: info(tab), png: await snapshot(global) } }))
      .exhaustive();
  }

  const answer = (command: Command, now: number): Reply | Promise<Reply> =>
    match(command)
      .returnType<Reply | Promise<Reply>>()
      .with({ do: "tabs" }, ({ agent, mine, space }) => ({
        ok: true,
        value: realTabs()
          .map(info)
          .filter(tab => (!mine || tab.mark?.agent === agent) && (space === undefined || tab.space.toLowerCase() === space.toLowerCase())),
      }))
      .with({ do: "open" }, opening => open(opening, now))
      .with({ do: P.union("run", "shot") }, pageCommand => inPage(pageCommand, now))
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
    const tab = realTabs().find(each => each === event.target);
    if (!tab || marks.get(tab)?.state !== "done") return;
    window.setTimeout(() => {
      if (tab.selected && marks.get(tab)?.state === "done") put(tab, null);
    }, SEEN_MS);
  };
  gBrowser.tabContainer.addEventListener("TabSelect", seen);

  window.gZenAgent = {
    version: __VERSION__,
    async call(command): Promise<string> {
      // Before the command's own work, so the first call after Zen starts already hides it.
      hideWebdriver();
      const parsed = parseCommand(JSON.parse(command));
      return JSON.stringify(toWire(parsed.ok ? await answer(parsed.value, Date.now()) : parsed));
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
