import { writeFile } from "node:fs/promises";
import { P, match } from "ts-pattern";
import { connect, describeProblem } from "./marionette.ts";
import type { MarionetteProblem } from "./marionette.ts";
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

export async function visitZen(visit: Visit, command: Command): Promise<Outcome> {
  const connected = await connect(visit.port, visit.patienceMs);
  if (!connected.ok) return broken(connected.problem);
  const zen = connected.value;
  // "ignore" leaves the person's open dialogs alone.
  const capabilities = { alwaysMatch: { unhandledPromptBehavior: "ignore", timeouts: { script: visit.commandMs } } };
  const session = await zen.send("WebDriver:NewSession", { capabilities });
  const chrome = session.ok ? await zen.send("Marionette:SetContext", { value: "chrome" }) : session;
  const answered = chrome.ok
    ? await zen.send("WebDriver:ExecuteAsyncScript", { script: handOver(visit.mod), args: [JSON.stringify(command)], newSandbox: true })
    : chrome;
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
