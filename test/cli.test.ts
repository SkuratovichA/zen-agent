import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInvocation } from "../src/cli.ts";
import { readFrames, writeFrame } from "../src/marionette.ts";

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
      action: { kind: "command", command: { do: "open", agent: "Claude · test", url: "https://stripe.com/", note: "exporting", space: "work" } },
    },
  });
});

test("run reads the script from stdin on -", () => {
  const parsed = parse(["run", "tabpanel-3", "-"]);
  assert.deepEqual(parsed.ok && parsed.value.kind === "act" && parsed.value.action, {
    kind: "run",
    touch: { do: "touch", agent: "Claude · test", tab: "tabpanel-3" },
    script: "return 1",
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
