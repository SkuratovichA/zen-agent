// The same commands, over MCP, for a client that spawns this process.
//
// stdio only: the client owns the process, and stdout belongs to the JSON-RPC framing, so nothing here may print.
// Every tool call is one visit to the browser, which connects, acts and disconnects: Marionette serves one client
// and drops a second one, so a connection held between calls would lock every other agent out of Zen.
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { P, isMatching, match } from "ts-pattern";
import { z } from "zod";
import { render } from "./cli.ts";
import { PATIENCE_MS, SCRIPT_MS, buildCommand, meaningOf, visitFor } from "./commands.ts";
import type { Request } from "./commands.ts";
import type { Command } from "./protocol.ts";
import { pictureOf, visitZen } from "./session.ts";
import type { Outcome } from "./session.ts";

/** One visit to the browser: a command, how long its script may run, and how long to wait for a turn. */
export type Go = (command: Command, scriptMs: number, patienceMs: number) => Promise<Outcome>;

/** The patience of the visits that tidy up when the session ends. */
const FAREWELL_PATIENCE_MS = 5_000;
/** The whole farewell, so that exit never hangs. */
const FAREWELL_MS = 10_000;

const ok = (...text: readonly string[]): CallToolResult => ({ content: text.map(item => ({ type: "text", text: item })) });
const fail = (...text: readonly string[]): CallToolResult => ({ ...ok(...text), isError: true });

const answer = (outcome: Outcome): CallToolResult =>
  outcome.ok ? ok(render(outcome.value)) : fail(outcome.problem.message, render(outcome.problem.output));

const tab = z.string().min(1).describe("The tab id, such as tabpanel-7, from tabs or open.");
const raise = z
  .boolean()
  .optional()
  .describe("Bring the tab and Zen's window to the front, over whatever the person is doing. Leave it out unless the person has to look at the page now.");
const note = z.string().optional().describe("What you are doing, shown on the tab in the sidebar.");

export function createServer(options: { readonly agent: string; readonly go: Go }): McpServer {
  const { agent, go } = options;
  const server = new McpServer({ name: "zen-agent", version: "0.1.0" });

  const act = (request: Request) => {
    const command = buildCommand(agent, request);
    return go(command, command.do === "run" ? command.timeoutMs : SCRIPT_MS, PATIENCE_MS);
  };
  const describe = (verb: Request["verb"], extra = ""): string => `${meaningOf(verb)} ${extra}`.trim();

  server.registerTool(
    "tabs",
    {
      title: "List the tabs",
      description: describe("tabs", "Returns the tabs as JSON. mine keeps the ones you hold, space the ones of a space."),
      inputSchema: { mine: z.boolean().optional().describe("Only the tabs you hold."), space: z.string().optional().describe("Only the tabs of this space.") },
    },
    async args => answer(await act({ verb: "tabs", ...args })),
  );
  server.registerTool(
    "open",
    {
      title: "Open a tab",
      description: describe("open"),
      inputSchema: {
        url: z.string().min(1).describe("The address to open."),
        space: z.string().optional().describe("The space to open it in; the one on screen when omitted."),
        note: z.string().describe("What you are doing, shown on the tab in the sidebar."),
      },
    },
    async args => answer(await act({ verb: "open", ...args })),
  );
  server.registerTool(
    "take",
    { title: "Take a tab", description: describe("take"), inputSchema: { tab, note } },
    async args => answer(await act({ verb: "take", ...args })),
  );
  server.registerTool(
    "run",
    {
      title: "Run a script in the page",
      description: describe("run", "A script that navigates the page never answers: start the navigation and return at once, then read the new page with a second run."),
      inputSchema: {
        tab,
        script: z.string().min(1).describe("The text of a function body, passed as is."),
        timeout_seconds: z.number().positive().optional().describe("How long the script may run; 30 by default."),
        note,
      },
    },
    async ({ timeout_seconds, ...args }) => answer(await act({ verb: "run", ...args, timeoutMs: (timeout_seconds ?? SCRIPT_MS / 1000) * 1000 })),
  );

  server.registerTool(
    "shot",
    { title: "Take a picture of the page", description: "Take a picture of the page and return it as an image, tab id in the text; no file is written.", inputSchema: { tab, note } },
    async args => {
      const outcome = await act({ verb: "shot", ...args });
      const picture = pictureOf(outcome);
      if (!picture.ok) return answer(picture.problem);
      return { content: [{ type: "image", data: picture.value.png, mimeType: "image/png" }, { type: "text", text: picture.value.tab.tab }] };
    },
  );

  const text = (what: string) => z.string().min(1).describe(what);
  server.registerTool(
    "note",
    { title: "Say what you are doing", description: describe("note"), inputSchema: { tab, text: text("What you are doing now.") } },
    async args => answer(await act({ verb: "note", ...args })),
  );
  server.registerTool(
    "wait",
    { title: "Hand the tab to the person", description: describe("wait", "Then end your turn."), inputSchema: { tab, text: text("What the person has to do or approve."), raise } },
    async args => answer(await act({ verb: "wait", ...args })),
  );
  server.registerTool(
    "done",
    { title: "Finish with a tab", description: describe("done"), inputSchema: { tab, text: text("What came of it."), raise } },
    async args => answer(await act({ verb: "done", ...args })),
  );
  server.registerTool("release", { title: "Release a tab", description: describe("release"), inputSchema: { tab } }, async args => answer(await act({ verb: "release", ...args })));
  server.registerTool("close", { title: "Close a tab", description: describe("close"), inputSchema: { tab } }, async args => answer(await act({ verb: "close", ...args })));
  return server;
}

/**
 * Marks every tab this session still holds as done, so it does not sit held until the hold lapses.
 * A tab already done is left alone: marking it again would bring back the dot the person has already seen.
 */
export async function endSession(agent: string, go: Go): Promise<void> {
  const listed = await go({ do: "tabs", agent, mine: true }, FAREWELL_PATIENCE_MS, FAREWELL_PATIENCE_MS);
  const held = match(listed)
    .with({ ok: true, value: { value: P.array({ tab: P.string, mark: P._ }) } }, ({ value }) => value.value)
    .otherwise(() => [])
    .filter(isMatching({ mark: { state: P.union("working", "waiting") } }));
  for (const { tab } of held) await go({ do: "done", agent, tab, note: "session ended" }, FAREWELL_PATIENCE_MS, FAREWELL_PATIENCE_MS);
}

/** Serves on stdio until the client goes away, tidies up, and returns the exit code. */
export async function runMcp(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const agent = env.ZEN_AGENT || `Claude · ${basename(process.cwd())} · ${process.ppid}`;
  const port = Number(env.ZEN_AGENT_PORT ?? 2828);
  const go: Go = (command, scriptMs, patienceMs) => visitZen(visitFor(port, scriptMs, patienceMs), command);
  await createServer({ agent, go }).connect(new StdioServerTransport());
  await new Promise<void>(resolve => {
    for (const event of ["end", "close"]) process.stdin.once(event, resolve);
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, resolve);
  });
  await Promise.race([endSession(agent, go).catch(() => undefined), sleep(FAREWELL_MS)]);
  return 0;
}
