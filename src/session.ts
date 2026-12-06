import { writeFile } from "node:fs/promises";
import { P, match } from "ts-pattern";
import { connect, describeProblem } from "./marionette.ts";
import type { Marionette, MarionetteProblem } from "./marionette.ts";
import type { Command, Result, TabCommand } from "./protocol.ts";

// One visit to the browser: wait for a turn, do one thing, leave. A visit is
// never shared, so whatever it does to a tab cannot interleave with another agent.

export type Action =
  | { readonly kind: "command"; readonly command: Command }
  /** Runs a script inside the page of a tab the agent holds. */
  | { readonly kind: "run"; readonly touch: Extract<TabCommand, { do: "touch" }>; readonly script: string }
  /** Saves a picture of the page of a tab the agent holds. */
  | { readonly kind: "shot"; readonly touch: Extract<TabCommand, { do: "touch" }>; readonly path: string };

export interface Visit {
  readonly port: number;
  /** How long to wait for a turn with the browser. */
  readonly patienceMs: number;
  /** How long a script may run. */
  readonly scriptMs: number;
  /** The text of dist/mod.js. */
  readonly mod: string;
}

/** What a visit prints: the JSON for stdout and, when it failed, the sentence for stderr. */
export type Outcome = Result<unknown, { readonly output: unknown; readonly message: string }>;

const failed = (message: string, output: unknown = { ok: false, message }): Outcome => ({ ok: false, problem: { output, message } });
const broken = (problem: MarionetteProblem): Outcome => failed(describeProblem(problem));

/** A page script is a function body: it may `return` and `await`. */
const pageScript = (body: string): string => `
const settle = arguments[arguments.length - 1];
(async () => { ${body}
})().then(value => settle({ ok: true, value }), error => settle({ ok: false, message: String(error) }));`;

async function askMod(zen: Marionette, mod: string, command: Command): Promise<Outcome> {
  const answer = await zen.send("WebDriver:ExecuteScript", {
    script: `${mod}\nreturn window.gZenAgent.call(arguments[0]);`,
    args: [JSON.stringify(command)],
    newSandbox: true,
  });
  if (!answer.ok) return broken(answer.problem);
  return match(answer.value)
    .with({ value: P.string }, ({ value }) =>
      match<unknown, Outcome>(JSON.parse(value))
        .with({ ok: true, value: P._ }, reply => ({ ok: true, value: reply }))
        .with({ ok: false, message: P.string }, reply => failed(reply.message, reply))
        .otherwise(() => failed("The script inside Zen gave an answer zen-agent cannot read.")),
    )
    .otherwise(() => failed("Zen gave an answer zen-agent cannot read."));
}

/** Renews the agent's hold on the tab and points the connection at its page. */
async function enterPage(zen: Marionette, mod: string, touch: Command): Promise<Outcome> {
  const held = await askMod(zen, mod, touch);
  if (!held.ok) return held;
  const handle = match(held.value)
    .with({ value: { handle: P.string } }, ({ value }) => value.handle)
    .otherwise(() => null);
  if (handle === null) return failed("The script inside Zen did not name the tab.");
  for (const [name, params] of [
    ["WebDriver:SwitchToWindow", { handle, focus: false }],
    ["Marionette:SetContext", { value: "content" }],
  ] as const) {
    const step = await zen.send(name, params);
    if (!step.ok) return broken(step.problem);
  }
  return held;
}

const act = (zen: Marionette, visit: Visit, action: Action): Promise<Outcome> =>
  match(action)
    .returnType<Promise<Outcome>>()
    .with({ kind: "command" }, ({ command }) => askMod(zen, visit.mod, command))
    .with({ kind: "run" }, async ({ touch, script }) => {
      const entered = await enterPage(zen, visit.mod, touch);
      if (!entered.ok) return entered;
      const ran = await zen.send("WebDriver:ExecuteAsyncScript", { script: pageScript(script), args: [], newSandbox: true });
      if (!ran.ok) return broken(ran.problem);
      return match<unknown, Outcome>(ran.value)
        .with({ value: { ok: true } }, ({ value }) => ({ ok: true, value }))
        .with({ value: { ok: false, message: P.string } }, ({ value }) => failed(`The page script threw: ${value.message}`, value))
        .otherwise(() => failed("The page script gave an answer zen-agent cannot read."));
    })
    .with({ kind: "shot" }, async ({ touch, path }) => {
      const entered = await enterPage(zen, visit.mod, touch);
      if (!entered.ok) return entered;
      const shot = await zen.send("WebDriver:TakeScreenshot", { full: false });
      if (!shot.ok) return broken(shot.problem);
      const png = match(shot.value)
        .with({ value: P.string }, ({ value }) => value)
        .otherwise(() => null);
      if (png === null) return failed("Zen returned no picture.");
      await writeFile(path, Buffer.from(png, "base64"));
      return { ok: true, value: { ok: true, value: { path } } };
    })
    .exhaustive();

export async function visitZen(visit: Visit, action: Action): Promise<Outcome> {
  const connected = await connect(visit.port, visit.patienceMs);
  if (!connected.ok) return broken(connected.problem);
  const zen = connected.value;
  const session = await zen.send("WebDriver:NewSession", {
    // "ignore" leaves the person's open dialogs alone; "none" does not wait for pages to load.
    capabilities: { alwaysMatch: { unhandledPromptBehavior: "ignore", pageLoadStrategy: "none", timeouts: { script: visit.scriptMs } } },
  });
  if (!session.ok) {
    zen.close();
    return broken(session.problem);
  }
  const chrome = await zen.send("Marionette:SetContext", { value: "chrome" });
  const outcome = chrome.ok ? await act(zen, visit, action) : broken(chrome.problem);
  await zen.send("WebDriver:DeleteSession");
  zen.close();
  return outcome;
}
