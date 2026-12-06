import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInvocation, render } from "../src/cli.ts";
import { describeProblem, readFrames, writeFrame } from "../src/marionette.ts";

const parse = (argv: string[], env: Record<string, string> = { ZEN_AGENT: "Claude · test" }) => parseInvocation(argv, env, () => "return 1");

test("an agent must name itself", () => {
  assert.equal(parse(["tabs"], {}).ok, false);
  assert.equal(parse(["tabs", "--agent", "Claude · x"], {}).ok, true);
});

test("open carries the space and the note", () => {
  assert.deepEqual(parse(["open", "https://stripe.com/", "--space", "work", "--note", "exporting"]), {
    ok: true,
    value: {
      kind: "act",
      port: 2828,
      scriptMs: 30_000,
      command: { do: "open", agent: "Claude · test", url: "https://stripe.com/", note: "exporting", space: "work" },
    },
  });
});

test("run reads the script from stdin on -", () => {
  const parsed = parse(["run", "tabpanel-3", "-"]);
  assert.deepEqual(parsed.ok && parsed.value.kind === "act" && parsed.value.command, {
    do: "run",
    agent: "Claude · test",
    tab: "tabpanel-3",
    script: "return 1",
    timeoutMs: 30_000,
  });
});

test("shot names the file the picture goes to", () => {
  const parsed = parse(["shot", "tabpanel-3", "/tmp/page.png", "--note", "looking"]);
  assert.deepEqual(parsed.ok && parsed.value, {
    kind: "act",
    port: 2828,
    scriptMs: 30_000,
    command: { do: "shot", agent: "Claude · test", tab: "tabpanel-3", note: "looking" },
    picture: "/tmp/page.png",
  });
});

test("an unknown command and an unknown flag are refused", () => {
  assert.equal(parse(["fly", "away"]).ok, false);
  assert.equal(parse(["tabs", "--loud"]).ok, false);
});

test("frames survive being cut anywhere", () => {
  const wire = Buffer.from(writeFrame([1, 1, null, { value: "привет" }]) + writeFrame({ marionetteProtocol: 3 }));
  for (let cut = 0; cut <= wire.length; cut += 1) {
    const first = readFrames(wire.subarray(0, cut));
    const second = readFrames(Buffer.concat([first.rest, wire.subarray(cut)]));
    assert.deepEqual([...first.frames, ...second.frames], [[1, 1, null, { value: "привет" }], { marionetteProtocol: 3 }]);
  }
});

test("tabs can be narrowed to the caller's own and to one space", () => {
  const parsed = parse(["tabs", "--mine", "--space", "work"]);
  assert.deepEqual(parsed.ok && parsed.value.kind === "act" && parsed.value.command, { do: "tabs", agent: "Claude · test", mine: true, space: "work" });
});

test("a list is printed one item per line and still parses", () => {
  const printed = render({ ok: true, value: [{ tab: "a" }, { tab: "b" }] });
  assert.equal(printed.split("\n").length, 4);
  assert.deepEqual(JSON.parse(printed), { ok: true, value: [{ tab: "a" }, { tab: "b" }] });
  assert.deepEqual(JSON.parse(render({ ok: true, value: [] })), { ok: true, value: [] });
});

test("a browser that cannot be reached is answered with the command that starts it", () => {
  assert.match(describeProblem({ kind: "unreachable", port: 2828, code: "ECONNREFUSED" }, "darwin"), /with: MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 \/Applications\/Zen\.app\/Contents\/MacOS\/zen --marionette$/);
  assert.match(describeProblem({ kind: "no-system-access" }, "linux"), /with: MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 zen --marionette$/);
});
