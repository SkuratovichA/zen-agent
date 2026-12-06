import { P, match } from "ts-pattern";

// The vocabulary shared by the command line and the script inside Zen.
// A mark is what the sidebar shows on a tab; a command is what an agent may ask for.

export type Result<Value, Problem> = { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly problem: Problem };

/** How long a tab stays "working" after the agent's last action on it. */
export const LEASE_MS = 180_000;

interface Held {
  /** Who holds the tab, as the sidebar names them: "Claude · invoices". */
  readonly agent: string;
  /** What is happening, in the agent's words. */
  readonly note: string;
}

export type AgentMark =
  | (Held & { readonly state: "working"; readonly until: number })
  | (Held & { readonly state: "waiting" })
  | (Held & { readonly state: "done"; readonly at: number });

export type MarkState = AgentMark["state"];

export interface TabInfo {
  readonly tab: string;
  /** The tab's id for WebDriver's "switch to window". */
  readonly handle: string;
  readonly title: string;
  readonly url: string;
  readonly space: string;
  readonly selected: boolean;
  readonly mark: AgentMark | null;
}

interface From {
  readonly agent: string;
}
interface OnTab extends From {
  readonly tab: string;
}

/** A command about one tab that already exists. */
export type TabCommand =
  | (OnTab & { readonly do: "take"; readonly note: string })
  | (OnTab & { readonly do: "touch"; readonly note?: string })
  | (OnTab & { readonly do: "wait"; readonly note: string })
  | (OnTab & { readonly do: "done"; readonly note: string })
  | (OnTab & { readonly do: "release" });

export type Command =
  | TabCommand
  | (From & { readonly do: "open"; readonly url: string; readonly note: string; readonly space?: string })
  /** Closes a tab the agent holds. */
  | (OnTab & { readonly do: "close" })
  | (From & { readonly do: "tabs" });

export type Refusal =
  | { readonly kind: "held"; readonly by: string }
  | { readonly kind: "not-held" }
  | { readonly kind: "no-tab"; readonly tab: string }
  | { readonly kind: "no-space"; readonly space: string; readonly spaces: readonly string[] }
  | { readonly kind: "bad-command" };

export interface Replies {
  readonly open: TabInfo;
  readonly tabs: readonly TabInfo[];
  readonly take: TabInfo;
  readonly touch: TabInfo;
  readonly wait: TabInfo;
  readonly done: TabInfo;
  readonly release: TabInfo;
  readonly close: TabInfo;
}

export type Reply<Do extends Command["do"] = Command["do"]> = Result<Replies[Do], Refusal>;

/** A reply as it crosses back to the command line: a refusal also carries its sentence. */
export type WireReply = { readonly ok: true; readonly value: Replies[Command["do"]] } | { readonly ok: false; readonly problem: Refusal; readonly message: string };

export const toWire = (reply: Reply): WireReply => (reply.ok ? reply : { ...reply, message: describeRefusal(reply.problem) });

export const refuse = (problem: Refusal): { readonly ok: false; readonly problem: Refusal } => ({ ok: false, problem });

const working = (agent: string, note: string, now: number): AgentMark => ({ state: "working", agent, note, until: now + LEASE_MS });

/** A finished mark holds nothing: anyone may take the tab. */
const holder = (mark: AgentMark | null): string | null => (mark && mark.state !== "done" ? mark.agent : null);

/** The mark a tab carries after `command`, or why the agent may not do that. */
export function next(mark: AgentMark | null, command: TabCommand, now: number): Result<AgentMark | null, Refusal> {
  const { agent } = command;
  /** Everything but "take" is for the agent whose name is on the tab. */
  const own = (then: (held: AgentMark) => AgentMark | null): Result<AgentMark | null, Refusal> =>
    mark?.agent === agent ? { ok: true, value: then(mark) } : { ok: false, problem: { kind: "not-held" } };
  return match(command)
    .with({ do: "take" }, take => {
      const by = holder(mark);
      return by && by !== agent ? refuse({ kind: "held", by }) : { ok: true as const, value: working(agent, take.note, now) };
    })
    // Looking at a tab that waits for the person does not end the wait; saying what happens next does.
    .with({ do: "touch" }, touch => own(held => (held.state === "waiting" && touch.note === undefined ? held : working(agent, touch.note ?? held.note, now))))
    .with({ do: "wait" }, wait => own(() => ({ state: "waiting", agent, note: wait.note })))
    .with({ do: "done" }, done => own(() => ({ state: "done", agent, note: done.note, at: now })))
    .with({ do: "release" }, () => own(() => null))
    .exhaustive();
}

const text = P.string.minLength(1);

/** Checks a command that arrived as JSON text from the command line. */
export const parseCommand = (value: unknown): Result<Command, Refusal> =>
  match(value)
    .returnType<Result<Command, Refusal>>()
    .with({ do: "tabs", agent: text }, ({ agent }) => ({ ok: true, value: { do: "tabs", agent } }))
    .with({ do: "open", agent: text, url: text, note: P.string, space: P.optional(P.string) }, ({ agent, url, note, space }) => ({
      ok: true,
      value: { do: "open", agent, url, note, ...(space === undefined ? {} : { space }) },
    }))
    .with({ do: P.union("take", "wait", "done"), agent: text, tab: text, note: P.string }, command => ({ ok: true, value: command }))
    .with({ do: "touch", agent: text, tab: text, note: P.optional(P.string) }, ({ agent, tab, note }) => ({
      ok: true,
      value: { do: "touch", agent, tab, ...(note === undefined ? {} : { note }) },
    }))
    .with({ do: P.union("release", "close"), agent: text, tab: text }, ({ do: verb, agent, tab }) => ({ ok: true, value: { do: verb, agent, tab } }))
    .otherwise(() => refuse({ kind: "bad-command" }));

const held = { agent: text, note: P.string };

/** The marks a window hands to a newer build of the script: pairs of tab id and mark. Anything else is dropped. */
export const parseMarks = (value: unknown): ReadonlyMap<string, AgentMark> =>
  new Map(
    (Array.isArray(value) ? value : []).flatMap(entry =>
      match<unknown, [string, AgentMark][]>(entry)
        .with([text, { ...held, state: "working", until: P.number }], ([tab, { agent, note, state, until }]) => [[tab, { state, agent, note, until }]])
        .with([text, { ...held, state: "waiting" }], ([tab, { agent, note, state }]) => [[tab, { state, agent, note }]])
        .with([text, { ...held, state: "done", at: P.number }], ([tab, { agent, note, state, at }]) => [[tab, { state, agent, note, at }]])
        .otherwise(() => []),
    ),
  );

/** An agent that went silent gives the tab up. */
export const expire = (mark: AgentMark, now: number): AgentMark =>
  mark.state === "working" && mark.until <= now ? { state: "done", agent: mark.agent, note: "went silent", at: now } : mark;

/** The line under the tab's title. */
export const sublabel = (mark: AgentMark): string =>
  match(mark)
    .with({ state: "working" }, ({ agent, note }) => [agent, note])
    .with({ state: "waiting" }, ({ note }) => ["Waiting for you", note])
    .with({ state: "done" }, ({ agent, note }) => [`${agent} finished`, note])
    .exhaustive()
    .filter(part => part !== "")
    .join(" · ");

export const describeRefusal = (refusal: Refusal): string =>
  match(refusal)
    .with({ kind: "held" }, ({ by }) => `The tab is held by "${by}". Open your own tab, or wait until that agent is done.`)
    .with({ kind: "not-held" }, () => 'You do not hold this tab. Run "zen-agent take <tab>" first.')
    .with({ kind: "no-tab" }, ({ tab }) => `There is no tab "${tab}". Run "zen-agent tabs" to list them.`)
    .with({ kind: "bad-command" }, () => 'That is not a command zen-agent knows. Run "zen-agent --help".')
    .with({ kind: "no-space" }, ({ space, spaces }) => `There is no space "${space}". Spaces: ${spaces.join(", ")}.`)
    .exhaustive();
