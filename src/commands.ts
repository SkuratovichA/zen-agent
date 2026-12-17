import { match } from "ts-pattern";
import type { Command } from "./protocol.ts";
import type { Visit } from "./session.ts";

// What the command line and the MCP server share: the verbs and what they mean,
// how a verb and its fields become a Command, and how a visit to the browser is set up.

/** Every verb with its usage line and its meaning; the help text and the MCP tool descriptions are made from this. */
export const COMMANDS = [
  ["tabs", "List the tabs of every space, one per line. --mine keeps the ones you hold, --space <name> the ones of a space."],
  ["open <url>", "Open a tab in the background and hold it, in the space on screen or in --space <name>, with that space's logins."],
  ["take <tab>", "Hold a tab that already exists. Refused while another agent holds it."],
  ["run <tab> <script|->", "Run a script inside the page. The script is a function body: it may return and await. - reads it from stdin."],
  ["shot <tab> <file.png>", "Save a picture of the page."],
  ["note <tab> <text>", "Say what you are doing now."],
  ["wait <tab> <text>", "Hand the tab to the person: a captcha, a login, a text to approve. Zen stays where it is unless --raise is given."],
  ["done <tab> <text>", "Give the tab up and say what came of it. Zen stays where it is unless --raise is given."],
  ["release <tab>", "Give the tab up without a trace."],
  ["close <tab>", "Close a tab you hold."],
] as const;

/** The meaning of a verb, as `COMMANDS` words it. */
export const meaningOf = (verb: string): string => COMMANDS.find(([usage]) => usage.split(" ")[0] === verb)?.[1] ?? "";

/** What one verb asks for, before it is a Command: the fields the person or the agent gave. */
export type Request =
  | { readonly verb: "tabs"; readonly mine?: boolean | undefined; readonly space?: string | undefined }
  | { readonly verb: "open"; readonly url: string; readonly space?: string | undefined; readonly note?: string | undefined }
  | { readonly verb: "take"; readonly tab: string; readonly note?: string | undefined }
  | { readonly verb: "run"; readonly tab: string; readonly script: string; readonly timeoutMs: number; readonly note?: string | undefined }
  | { readonly verb: "shot"; readonly tab: string; readonly note?: string | undefined }
  | { readonly verb: "note"; readonly tab: string; readonly text: string }
  | { readonly verb: "wait" | "done"; readonly tab: string; readonly text: string; readonly raise?: boolean | undefined }
  | { readonly verb: "release" | "close"; readonly tab: string };

/** The one place a verb and its fields become a Command. */
export const buildCommand = (agent: string, request: Request): Command =>
  match<Request, Command>(request)
    .with({ verb: "tabs" }, ({ mine, space }) => ({ do: "tabs", agent, mine: mine ?? false, ...(space === undefined ? {} : { space }) }))
    .with({ verb: "open" }, ({ url, space, note }) => ({ do: "open", agent, url, note: note ?? "", ...(space === undefined ? {} : { space }) }))
    .with({ verb: "take" }, ({ tab, note }) => ({ do: "take", agent, tab, note: note ?? "" }))
    .with({ verb: "run" }, ({ tab, script, timeoutMs, note }) => ({ do: "run", agent, tab, script, timeoutMs, ...(note === undefined ? {} : { note }) }))
    .with({ verb: "shot" }, ({ tab, note }) => ({ do: "shot", agent, tab, ...(note === undefined ? {} : { note }) }))
    .with({ verb: "note" }, ({ tab, text }) => ({ do: "touch", agent, tab, note: text }))
    .with({ verb: "wait" }, ({ tab, text, raise }) => ({ do: "wait", agent, tab, note: text, ...(raise ? { raise } : {}) }))
    .with({ verb: "done" }, ({ tab, text, raise }) => ({ do: "done", agent, tab, note: text, ...(raise ? { raise } : {}) }))
    .with({ verb: "release" }, ({ tab }) => ({ do: "release", agent, tab }))
    .with({ verb: "close" }, ({ tab }) => ({ do: "close", agent, tab }))
    .exhaustive();

/** How long a page script may run when nobody says otherwise. */
export const SCRIPT_MS = 30_000;
/** How long to wait for a turn with the browser while other agents use it. */
export const PATIENCE_MS = 60_000;
/** What the browser gets on top of the page script's own time. */
const OVERHEAD_MS = 10_000;

/** The script that runs inside the Zen window; the build puts its text here. */
declare const __MOD__: string;

/** A visit to the browser on `port`, for a page script that may run `scriptMs`. */
export const visitFor = (port: number, scriptMs: number, patienceMs: number = PATIENCE_MS): Visit => ({
  port,
  commandMs: scriptMs + OVERHEAD_MS,
  patienceMs,
  mod: __MOD__,
});
