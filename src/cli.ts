import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { P, match } from "ts-pattern";
import type { Result } from "./protocol.ts";
import { visitZen } from "./session.ts";
import type { Action } from "./session.ts";

const COMMANDS = [
  ["tabs", "List the tabs: id, title, address, space and who holds each."],
  ["open <url>", "Open a tab in the background and hold it. --space <name> puts it into that space, in the space's container."],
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

type Invocation = { readonly kind: "help" } | { readonly kind: "act"; readonly action: Action; readonly port: number; readonly scriptMs: number };

const OPTIONS = {
  agent: { type: "string" },
  note: { type: "string" },
  space: { type: "string" },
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

  const note = values.note;
  const touch = (tab: string) => ({ do: "touch", agent, tab, ...(note === undefined ? {} : { note }) }) as const;
  const action = match(positionals)
    .returnType<Action | null>()
    .with(["tabs"], () => ({ kind: "command", command: { do: "tabs", agent } }))
    .with(["open", P.string], ([, url]) => ({
      kind: "command",
      command: { do: "open", agent, url, note: note ?? "", ...(values.space === undefined ? {} : { space: values.space }) },
    }))
    .with(["take", P.string], ([, tab]) => ({ kind: "command", command: { do: "take", agent, tab, note: note ?? "" } }))
    .with(["run", P.string, P.string], ([, tab, script]) => ({ kind: "run", touch: touch(tab), script: script === "-" ? stdin() : script }))
    .with(["shot", P.string, P.string], ([, tab, path]) => ({ kind: "shot", touch: touch(tab), path }))
    .with(["note", P.string, P.string], ([, tab, text]) => ({ kind: "command", command: { do: "touch", agent, tab, note: text } }))
    .with(["wait", P.string, P.string], ([, tab, text]) => ({ kind: "command", command: { do: "wait", agent, tab, note: text } }))
    .with(["done", P.string, P.string], ([, tab, text]) => ({ kind: "command", command: { do: "done", agent, tab, note: text } }))
    .with(["release", P.string], ([, tab]) => ({ kind: "command", command: { do: "release", agent, tab } }))
    .with(["close", P.string], ([, tab]) => ({ kind: "command", command: { do: "close", agent, tab } }))
    .otherwise(() => null);
  if (!action) return { ok: false, problem: `zen-agent does not know "${positionals.join(" ")}". Run "zen-agent --help".` };
  return { ok: true, value: { kind: "act", action, port, scriptMs } };
}

/** How long to wait for a turn with the browser while other agents use it. */
const PATIENCE_MS = 60_000;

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
  const { action, port, scriptMs } = invocation.value;
  const outcome = await visitZen({ port, scriptMs, patienceMs: PATIENCE_MS, mod: mod.value }, action);
  console.log(JSON.stringify(outcome.ok ? outcome.value : outcome.problem.output, null, 2));
  if (!outcome.ok) console.error(outcome.problem.message);
  return outcome.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
