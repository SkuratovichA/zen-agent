import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { P, match } from "ts-pattern";
import { COMMANDS, SCRIPT_MS, buildCommand, visitFor } from "./commands.ts";
import type { Request } from "./commands.ts";
import type { Command, Result } from "./protocol.ts";
import { savePicture, visitZen } from "./session.ts";

const HELP = `zen-agent: share one Zen browser between agents and the person in front of it.

${COMMANDS.map(([usage, meaning]) => `  zen-agent ${usage}\n      ${meaning}`).join("\n")}
  zen-agent mcp
      Serve these commands to an MCP client over stdio.

Every command needs a name, unique to the session, which the sidebar shows on the tab:
  --agent "Claude · invoices"   or ZEN_AGENT in the environment

  --note <text>      what you are doing, for open, take and run
  --raise            with wait or done: bring the tab and Zen to the front; nothing else ever does
  --port <number>    Marionette's port, 2828 unless ZEN_AGENT_PORT says otherwise
  --timeout <sec>    how long a page script may run, 30 by default

Every action on a tab renews the hold for three minutes. A tab whose agent went silent is given up.`;

type Invocation =
  | { readonly kind: "help" }
  /** `picture` is where a "shot" saves the page. */
  | { readonly kind: "act"; readonly command: Command; readonly port: number; readonly scriptMs: number; readonly picture?: string };

const OPTIONS = {
  agent: { type: "string" },
  note: { type: "string" },
  space: { type: "string" },
  mine: { type: "boolean" },
  raise: { type: "boolean" },
  port: { type: "string" },
  timeout: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

function readArgs(argv: readonly string[]): Result<ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>, string> {
  try {
    return { ok: true, value: parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true }) };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

export function parseInvocation(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, stdin: () => string): Result<Invocation, string> {
  const args = readArgs(argv);
  if (!args.ok) return args;
  const { values, positionals } = args.value;
  if (values.help || positionals.length === 0) return { ok: true, value: { kind: "help" } };

  const agent = values.agent ?? env.ZEN_AGENT ?? "";
  if (agent === "") return { ok: false, problem: 'Name yourself: --agent "Claude · <task>" or ZEN_AGENT. The sidebar shows the name on your tabs.' };
  const port = Number(values.port ?? env.ZEN_AGENT_PORT ?? 2828);
  const scriptMs = values.timeout === undefined ? SCRIPT_MS : Number(values.timeout) * 1000;
  if (!Number.isInteger(port) || !(scriptMs > 0)) return { ok: false, problem: "--port and --timeout take numbers." };

  const note = values.note;
  const request = match(positionals)
    .returnType<Request | null>()
    .with(["tabs"], () => ({ verb: "tabs", mine: values.mine ?? false, space: values.space }))
    .with(["open", P.string], ([, url]) => ({ verb: "open", url, note, space: values.space }))
    .with(["take", P.string], ([, tab]) => ({ verb: "take", tab, note }))
    .with(["run", P.string, P.string], ([, tab, script]) => ({ verb: "run", tab, script: script === "-" ? stdin() : script, timeoutMs: scriptMs, note }))
    .with(["shot", P.string, P.string], ([, tab]) => ({ verb: "shot", tab, note }))
    .with(["note", P.string, P.string], ([, tab, text]) => ({ verb: "note", tab, text }))
    .with(["wait", P.string, P.string], ([, tab, text]) => ({ verb: "wait", tab, text, raise: values.raise }))
    .with(["done", P.string, P.string], ([, tab, text]) => ({ verb: "done", tab, text, raise: values.raise }))
    .with(["release", P.string], ([, tab]) => ({ verb: "release", tab }))
    .with(["close", P.string], ([, tab]) => ({ verb: "close", tab }))
    .otherwise(() => null);
  if (!request) return { ok: false, problem: `zen-agent does not know "${positionals.join(" ")}". Run "zen-agent --help".` };
  const command = buildCommand(agent, request);
  const picture = command.do === "shot" ? positionals[2] : undefined;
  return { ok: true, value: { kind: "act", command, port, scriptMs, ...(picture === undefined ? {} : { picture }) } };
}

/** A list goes one item per line, so a long one can be cut with grep or head; anything else is printed whole. */
export const render = (output: unknown): string =>
  match(output)
    .with({ ok: true, value: P.array() }, ({ value }) => `{"ok":true,"value":[\n${value.map(item => JSON.stringify(item)).join(",\n")}\n]}`)
    .otherwise(() => JSON.stringify(output, null, 2));

export async function main(argv: readonly string[]): Promise<number> {
  const invocation = parseInvocation(argv, process.env, () => readFileSync(0, "utf8"));
  if (!invocation.ok) {
    console.error(invocation.problem);
    return 2;
  }
  if (invocation.value.kind === "help") {
    console.log(HELP);
    return 0;
  }
  const { command, port, scriptMs, picture } = invocation.value;
  const visited = await visitZen(visitFor(port, scriptMs), command);
  const outcome = picture === undefined ? visited : await savePicture(visited, picture);
  console.log(render(outcome.ok ? outcome.value : outcome.problem.output));
  if (!outcome.ok) console.error(outcome.problem.message);
  return outcome.ok ? 0 : 1;
}
