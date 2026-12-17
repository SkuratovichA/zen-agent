import { writeFile } from "node:fs/promises";
import { P, match } from "ts-pattern";
import { connect, describeProblem } from "./marionette.ts";
import type { Marionette, MarionetteProblem } from "./marionette.ts";
import type { Command, Result } from "./protocol.ts";

// One visit to the browser: wait for a turn, hand one command to the script
// inside the window, leave. A visit is never shared, so what it does cannot
// interleave with another agent's.

export interface Visit {
  readonly port: number;
  /** How long to wait for a turn with the browser. */
  readonly patienceMs: number;
  /** How long the command may take inside the browser. */
  readonly commandMs: number;
  /** The text of dist/mod.js. */
  readonly mod: string;
}

/** What a visit prints: the JSON for stdout and, when it failed, the sentence for stderr. */
export type Outcome = Result<unknown, { readonly output: unknown; readonly message: string }>;

const failed = (message: string, output: unknown = { ok: false, message }): Outcome => ({ ok: false, problem: { output, message } });
const broken = (problem: MarionetteProblem): Outcome => failed(describeProblem(problem));

/** Starts the script if the window lacks this build of it, then hands it the command. */
const handOver = (mod: string): string => `${mod}
const settle = arguments[arguments.length - 1];
window.gZenAgent.call(arguments[0]).then(settle, error => settle(JSON.stringify({ ok: false, message: String(error) })));`;

const readReply = (answer: unknown): Outcome =>
  match(answer)
    .with({ value: P.string }, ({ value }) =>
      match<unknown, Outcome>(JSON.parse(value))
        .with({ ok: true, value: P._ }, reply => ({ ok: true, value: reply }))
        .with({ ok: false, message: P.string }, reply => failed(reply.message, reply))
        .otherwise(() => failed("The script inside Zen gave an answer zen-agent cannot read.")),
    )
    .otherwise(() => failed("Zen gave an answer zen-agent cannot read."));

/** Asks Zen, from inside a window, whether it is the browser window the person last used. */
const MOST_RECENT = "return window === Services.wm.getMostRecentBrowserWindow();";

/**
 * Attaches the session to the browser window without focusing it. A plain `WebDriver:NewSession` focuses the window
 * and its selected tab (Marionette's driver.sys.mjs does `window.focus()`), and on macOS that raises Zen over
 * whatever the person is typing in. A windowless session skips that, and `SwitchToWindow` with `focus: false` attaches without it.
 */
async function attach(zen: Marionette): Promise<Result<unknown, MarionetteProblem>> {
  const handles = await zen.send("WebDriver:GetWindowHandles");
  if (!handles.ok) return handles;
  const windows = match(handles.value)
    .with(P.array(P.string), list => list)
    .otherwise(() => []);
  const switchTo = (handle: string) => zen.send("WebDriver:SwitchToWindow", { handle, focus: false });
  if (windows.length <= 1) return windows[0] === undefined ? { ok: true, value: null } : switchTo(windows[0]);
  // Several windows: the one the person last used, as the script inside Zen has always found it.
  for (const handle of windows) {
    const switched = await switchTo(handle);
    if (!switched.ok) return switched;
    const probe = await zen.send("WebDriver:ExecuteScript", { script: MOST_RECENT, args: [] });
    if (probe.ok && match(probe.value).with({ value: true }, () => true).otherwise(() => false)) return switched;
  }
  return { ok: true, value: null };
}

export async function visitZen(visit: Visit, command: Command): Promise<Outcome> {
  const connected = await connect(visit.port, visit.patienceMs);
  if (!connected.ok) return broken(connected.problem);
  const zen = connected.value;
  // "ignore" leaves the person's open dialogs alone; "moz:windowless" keeps Zen from focusing its window.
  // Marionette reads the capabilities straight from the parameters: wrapped in { capabilities: { alwaysMatch } }
  // as the WebDriver standard has it, it takes the wrapper for an unknown capability and applies none of them.
  const session = await zen.send("WebDriver:NewSession", { unhandledPromptBehavior: "ignore", "moz:windowless": true, timeouts: { script: visit.commandMs } });
  const chrome = session.ok ? await zen.send("Marionette:SetContext", { value: "chrome" }) : session;
  const attached = chrome.ok ? await attach(zen) : chrome;
  const answered = attached.ok
    ? await zen.send("WebDriver:ExecuteAsyncScript", { script: handOver(visit.mod), args: [JSON.stringify(command)], newSandbox: true })
    : attached;
  await zen.send("WebDriver:DeleteSession");
  zen.close();
  return answered.ok ? readReply(answered.value) : broken(answered.problem);
}

/** The picture of a "shot" reply, or why there is none. */
export function pictureOf(outcome: Outcome): Result<{ readonly png: string; readonly tab: { readonly tab: string } }, Outcome> {
  if (!outcome.ok) return { ok: false, problem: outcome };
  const shot = match(outcome.value)
    .with({ value: { png: P.string.minLength(1), tab: { tab: P.string } } }, ({ value }) => value)
    .otherwise(() => null);
  return shot ? { ok: true, value: shot } : { ok: false, problem: failed("Zen returned no picture.") };
}

/** Moves the picture of a "shot" reply out of the JSON and into a file. */
export async function savePicture(outcome: Outcome, path: string): Promise<Outcome> {
  const shot = pictureOf(outcome);
  if (!shot.ok) return shot.problem;
  await writeFile(path, Buffer.from(shot.value.png, "base64"));
  return { ok: true, value: { ok: true, value: { path, tab: shot.value.tab } } };
}
