import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { parseInvocation } from "../src/cli.ts";
import { createServer, endSession } from "../src/mcp.ts";
import type { Go } from "../src/mcp.ts";
import { describeProblem } from "../src/marionette.ts";
import type { Command } from "../src/protocol.ts";
import { pictureOf, visitZen } from "../src/session.ts";
import type { Outcome } from "../src/session.ts";

const AGENT = "Claude · test";

/** A client of a server whose browser is `go`; the client's tool calls are what a model would send. */
async function connected(go: Go) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ agent: AGENT, go }).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

const reply: Outcome = { ok: true, value: { ok: true, value: [] } };

// Each row is a CLI line and the MCP call that must mean the same thing.
const PAIRS: readonly { readonly argv: readonly string[]; readonly tool: string; readonly args: Record<string, unknown> }[] = [
  { argv: ["tabs"], tool: "tabs", args: {} },
  { argv: ["tabs", "--mine", "--space", "work"], tool: "tabs", args: { mine: true, space: "work" } },
  { argv: ["open", "https://example.com/", "--space", "work", "--note", "looking"], tool: "open", args: { url: "https://example.com/", space: "work", note: "looking" } },
  { argv: ["open", "https://example.com/"], tool: "open", args: { url: "https://example.com/", note: "" } },
  { argv: ["take", "tabpanel-3", "--note", "mine now"], tool: "take", args: { tab: "tabpanel-3", note: "mine now" } },
  { argv: ["take", "tabpanel-3"], tool: "take", args: { tab: "tabpanel-3" } },
  { argv: ["run", "tabpanel-3", "return 1", "--note", "reading", "--timeout", "5"], tool: "run", args: { tab: "tabpanel-3", script: "return 1", note: "reading", timeout_seconds: 5 } },
  { argv: ["run", "tabpanel-3", "return 1"], tool: "run", args: { tab: "tabpanel-3", script: "return 1" } },
  { argv: ["shot", "tabpanel-3", "/tmp/x.png", "--note", "looking"], tool: "shot", args: { tab: "tabpanel-3", note: "looking" } },
  { argv: ["shot", "tabpanel-3", "/tmp/x.png"], tool: "shot", args: { tab: "tabpanel-3" } },
  { argv: ["note", "tabpanel-3", "going on"], tool: "note", args: { tab: "tabpanel-3", text: "going on" } },
  { argv: ["wait", "tabpanel-3", "solve the captcha"], tool: "wait", args: { tab: "tabpanel-3", text: "solve the captcha" } },
  { argv: ["done", "tabpanel-3", "exported"], tool: "done", args: { tab: "tabpanel-3", text: "exported" } },
  { argv: ["release", "tabpanel-3"], tool: "release", args: { tab: "tabpanel-3" } },
  { argv: ["close", "tabpanel-3"], tool: "close", args: { tab: "tabpanel-3" } },
];

test("the command line and the MCP tools build the same Command for every verb", async () => {
  const seen: Command[] = [];
  const client = await connected(async command => {
    seen.push(command);
    return reply;
  });
  for (const { argv, tool, args } of PAIRS) {
    const parsed = parseInvocation(argv, { ZEN_AGENT: AGENT }, () => "");
    assert.ok(parsed.ok && parsed.value.kind === "act", argv.join(" "));
    seen.length = 0;
    await client.callTool({ name: tool, arguments: args });
    assert.deepEqual(seen, [parsed.value.command], argv.join(" "));
  }
});

test("the server lists exactly the ten tools", async () => {
  const client = await connected(async () => reply);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), ["close", "done", "note", "open", "release", "run", "shot", "tabs", "take", "wait"]);
});

test("a tool call with no Zen to reach is an error that says how to start Zen", async () => {
  const port = 1;
  const client = await connected((command, scriptMs) => visitZen({ port, patienceMs: 300, commandMs: scriptMs, mod: "" }, command));
  const result = await client.callTool({ name: "tabs", arguments: {} });
  const text = (result.content as { type: string; text: string }[]).map(item => item.text).join("\n");
  assert.equal(result.isError, true);
  assert.ok(text.includes(describeProblem({ kind: "unreachable", port, code: "ECONNREFUSED" }).split(" (")[0] ?? "?"), text);
  assert.ok(text.includes("MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1"), text);
});

test("a shot comes back as an image and the tab id, and writes no file", async () => {
  const tab = { tab: "tabpanel-3" };
  const client = await connected(async () => ({ ok: true, value: { ok: true, value: { tab, png: "AAAA" } } }));
  const result = await client.callTool({ name: "shot", arguments: { tab: "tabpanel-3" } });
  assert.deepEqual(result.content, [
    { type: "image", data: "AAAA", mimeType: "image/png" },
    { type: "text", text: "tabpanel-3" },
  ]);
});

test("pictureOf takes the png out of a shot reply and fails without one", () => {
  const shot: Outcome = { ok: true, value: { ok: true, value: { tab: { tab: "tabpanel-3" }, png: "AAAA" } } };
  const picture = pictureOf(shot);
  assert.deepEqual(picture.ok && picture.value, { tab: { tab: "tabpanel-3" }, png: "AAAA" });
  const bare = pictureOf({ ok: true, value: { ok: true, value: { tab: { tab: "tabpanel-3" } } } });
  assert.equal(bare.ok, false);
  const refused: Outcome = { ok: false, problem: { output: {}, message: "no" } };
  assert.deepEqual(pictureOf(refused), { ok: false, problem: refused });
});

test("the end of a session marks every tab it still holds as done, and leaves a finished one alone", async () => {
  const sent: Command[] = [];
  const mark = (state: string) => ({ agent: AGENT, note: "", state });
  const mine = [
    { tab: "tabpanel-1", mark: mark("working") },
    { tab: "tabpanel-2", mark: mark("waiting") },
    { tab: "tabpanel-3", mark: mark("done") },
  ];
  await endSession(AGENT, async command => {
    sent.push(command);
    return command.do === "tabs" ? { ok: true, value: { ok: true, value: mine } } : reply;
  });
  assert.deepEqual(sent, [
    { do: "tabs", agent: AGENT, mine: true },
    { do: "done", agent: AGENT, tab: "tabpanel-1", note: "session ended" },
    { do: "done", agent: AGENT, tab: "tabpanel-2", note: "session ended" },
  ]);
});
