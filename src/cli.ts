import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { P, match } from "ts-pattern";
import type { Command, Result } from "./protocol.ts";
import { savePicture, visitZen } from "./session.ts";

const COMMANDS = [
  ["tabs", "List the tabs of every space, one per line. --mine keeps the ones you hold, --space <name> the ones of a space."],
  ["open <url>", "Open a tab in the background and hold it, in the space on screen or in --space <name>, with that space's logins."],
  ["take <tab>", "Hold a tab that already exists. Refused while another agent holds it."],
  ["run <tab> <script|->", "Run a script inside the page. The script is a function body: it may return and await. - reads it from stdin."],
  ["shot <tab> <file.png>", "Save a picture of the page."],
  ["note <tab> <text>", "Say what you are doing now."],
  ["wait <tab> <text>", "Hand the tab to the person: a captcha, a login, a text to approve."],
  ["done <tab> <text>", "Give the tab up and say what came of it."],
  ["release <tab>", "Give the tab up without a trace."],
  ["close <tab>", "Close a tab you hold."],
] as const;

const HELP = `zen-agent: share one Zen browser between agents and the person in front of it.

${COMMANDS.map(([usage, meaning]) => `  zen-agent ${usage}\n      ${meaning}`).join("\n")}

Every command needs a name, unique to the session, which the sidebar shows on the tab:
  --agent "Claude · invoices"   or ZEN_AGENT in the environment

  --note <text>      what you are doing, for open, take and run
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
  const scriptMs = Number(values.timeout ?? 30) * 1000;
  if (!Number.isInteger(port) || !(scriptMs > 0)) return { ok: false, problem: "--port and --timeout take numbers." };

  const noted = values.note === undefined ? {} : { note: values.note };
  const note = values.note ?? "";
  const inSpace = values.space === undefined ? {} : { space: values.space };
  const command = match(positionals)
    .returnType<Command | null>()
    .with(["tabs"], () => ({ do: "tabs", agent, mine: values.mine ?? false, ...inSpace }))
    .with(["open", P.string], ([, url]) => ({ do: "open", agent, url, note, ...inSpace }))
    .with(["take", P.string], ([, tab]) => ({ do: "take", agent, tab, note }))
    .with(["run", P.string, P.string], ([, tab, script]) => ({ do: "run", agent, tab, script: script === "-" ? stdin() : script, timeoutMs: scriptMs, ...noted }))
    .with(["shot", P.string, P.string], ([, tab]) => ({ do: "shot", agent, tab, ...noted }))
    .with(["note", P.string, P.string], ([, tab, text]) => ({ do: "touch", agent, tab, note: text }))
    .with(["wait", P.string, P.string], ([, tab, text]) => ({ do: "wait", agent, tab, note: text }))
    .with(["done", P.string, P.string], ([, tab, text]) => ({ do: "done", agent, tab, note: text }))
    .with(["release", P.string], ([, tab]) => ({ do: "release", agent, tab }))
    .with(["close", P.string], ([, tab]) => ({ do: "close", agent, tab }))
    .otherwise(() => null);
  if (!command) return { ok: false, problem: `zen-agent does not know "${positionals.join(" ")}". Run "zen-agent --help".` };
  const picture = command.do === "shot" ? positionals[2] : undefined;
  return { ok: true, value: { kind: "act", command, port, scriptMs, ...(picture === undefined ? {} : { picture }) } };
}

/** A list goes one item per line, so a long one can be cut with grep or head; anything else is printed whole. */
export const render = (output: unknown): string =>
  match(output)
    .with({ ok: true, value: P.array() }, ({ value }) => `{"ok":true,"value":[\n${value.map(item => JSON.stringify(item)).join(",\n")}\n]}`)
    .otherwise(() => JSON.stringify(output, null, 2));

/** How long to wait for a turn with the browser while other agents use it. */
const PATIENCE_MS = 60_000;
/** What the browser gets on top of the page script's own time. */
const OVERHEAD_MS = 10_000;

function readMod(): Result<string, string> {
  try {
    return { ok: true, value: readFileSync(new URL("../dist/mod.js", import.meta.url), "utf8") };
  } catch {
    return { ok: false, problem: 'dist/mod.js is missing. Run "pnpm build" in the zen-agent folder.' };
  }
}

async function main(): Promise<number> {
  const invocation = parseInvocation(process.argv.slice(2), process.env, () => readFileSync(0, "utf8"));
  if (!invocation.ok) {
    console.error(invocation.problem);
    return 2;
  }
  if (invocation.value.kind === "help") {
    console.log(HELP);
    return 0;
  }
  const mod = readMod();
  if (!mod.ok) {
    console.error(mod.problem);
    return 2;
  }
  const { command, port, scriptMs, picture } = invocation.value;
  const visited = await visitZen({ port, commandMs: scriptMs + OVERHEAD_MS, patienceMs: PATIENCE_MS, mod: mod.value }, command);
  const outcome = picture === undefined ? visited : await savePicture(visited, picture);
  console.log(render(outcome.ok ? outcome.value : outcome.problem.output));
  if (!outcome.ok) console.error(outcome.problem.message);
  return outcome.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
