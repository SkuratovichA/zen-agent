import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { parseInvocation } from "../src/cli.ts";
import { readFrames, writeFrame } from "../src/marionette.ts";
import { parseCommand } from "../src/protocol.ts";
import { visitZen } from "../src/session.ts";

// Nothing a tool does may bring Zen to the front unless the call says --raise. Two parts pin that:
// the session never asks Marionette to focus, and only wait and done carry a raise at all.

interface Seen {
  readonly name: string;
  readonly params: Record<string, unknown>;
}

/** A Marionette server that records every command and answers it the way Zen does, for `windows` browser windows. */
async function fakeZen(windows: readonly string[], recentIs: string) {
  const seen: Seen[] = [];
  let attached = "";
  const server = createServer(socket => {
    let buffer: Buffer = Buffer.alloc(0);
    socket.write(writeFrame({ applicationType: "gecko", marionetteProtocol: 3 }));
    socket.on("data", (chunk: Buffer) => {
      const { frames, rest } = readFrames(Buffer.concat([buffer, chunk]));
      buffer = rest;
      for (const frame of frames) {
        if (!Array.isArray(frame)) continue;
        const [, id, name, params] = frame as [number, number, string, Record<string, unknown>];
        seen.push({ name, params });
        if (name === "WebDriver:SwitchToWindow") attached = String(params.handle);
        const value =
          name === "WebDriver:GetWindowHandles"
            ? windows
            : name === "WebDriver:ExecuteScript"
              ? { value: attached === recentIs }
              : name === "WebDriver:ExecuteAsyncScript"
                ? { value: JSON.stringify({ ok: true, value: { attached } }) }
                : { value: null };
        socket.write(writeFrame([1, id, null, value]));
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { seen, port: (server.address() as AddressInfo).port, stop: () => server.close() };
}

const visit = (port: number) => ({ port, patienceMs: 1000, commandMs: 1000, mod: "" });
const tabs = { do: "tabs", agent: "test", mine: true } as const;

test("a session never focuses the window", async () => {
  const zen = await fakeZen(["window-1"], "window-1");
  const outcome = await visitZen(visit(zen.port), tabs);
  zen.stop();
  assert.equal(outcome.ok, true);
  const names = zen.seen.map(({ name }) => name);
  assert.deepEqual(names.slice(0, 4), ["WebDriver:NewSession", "Marionette:SetContext", "WebDriver:GetWindowHandles", "WebDriver:SwitchToWindow"]);
  // Marionette reads the capabilities from the top level of the parameters, not from { capabilities: { alwaysMatch } }.
  assert.equal(zen.seen[0]?.params["moz:windowless"], true);
  assert.equal(zen.seen[0]?.params.unhandledPromptBehavior, "ignore");
  assert.equal(zen.seen[0]?.params.capabilities, undefined);
  const switched = zen.seen.filter(({ name }) => name === "WebDriver:SwitchToWindow");
  assert.ok(switched.length > 0 && switched.every(({ params }) => params.focus === false));
});

test("with several windows the session ends up in the one the person used last, still unfocused", async () => {
  const zen = await fakeZen(["window-1", "window-2", "window-3"], "window-2");
  const outcome = await visitZen(visit(zen.port), tabs);
  zen.stop();
  assert.deepEqual(outcome, { ok: true, value: { ok: true, value: { attached: "window-2" } } });
  assert.ok(zen.seen.filter(({ name }) => name === "WebDriver:SwitchToWindow").every(({ params }) => params.focus === false));
});

const command = (argv: string[]) => {
  const parsed = parseInvocation(argv, { ZEN_AGENT: "test" }, () => "");
  return parsed.ok && parsed.value.kind === "act" ? parsed.value.command : null;
};

test("wait and done raise Zen only with --raise", () => {
  assert.deepEqual(command(["done", "tabpanel-1", "ok"]), { do: "done", agent: "test", tab: "tabpanel-1", note: "ok" });
  assert.deepEqual(command(["done", "tabpanel-1", "ok", "--raise"]), { do: "done", agent: "test", tab: "tabpanel-1", note: "ok", raise: true });
  assert.deepEqual(command(["wait", "tabpanel-1", "captcha", "--raise"]), { do: "wait", agent: "test", tab: "tabpanel-1", note: "captcha", raise: true });
});

test("the script inside Zen reads raise from wait and done and from nothing else", () => {
  assert.deepEqual(parseCommand({ do: "done", agent: "a", tab: "t", note: "n", raise: true }), { ok: true, value: { do: "done", agent: "a", tab: "t", note: "n", raise: true } });
  assert.deepEqual(parseCommand({ do: "done", agent: "a", tab: "t", note: "n" }), { ok: true, value: { do: "done", agent: "a", tab: "t", note: "n" } });
  assert.equal(parseCommand({ do: "done", agent: "a", tab: "t", note: "n", raise: "yes" }).ok, false);
  assert.deepEqual(parseCommand({ do: "take", agent: "a", tab: "t", note: "n", raise: true }), { ok: true, value: { do: "take", agent: "a", tab: "t", note: "n" } });
});
