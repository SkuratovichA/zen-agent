import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTOMATION_KEY, hideWebdriver } from "../src/mod/webdriver.ts";

/** The browser's shared data with one value under the key, recording what is done to it. */
const sharedWith = (value: unknown) => {
  const calls: string[] = [];
  const values = new Map<string, unknown>([[AUTOMATION_KEY, value]]);
  return {
    calls,
    values,
    get: (key: string): unknown => values.get(key),
    set(key: string, next: unknown): void {
      values.set(key, next);
      calls.push("set");
    },
    flush(): void {
      calls.push("flush");
    },
  };
};

test("a browser that says it is automated is told to stop, and the content processes hear it at once", () => {
  const shared = sharedWith(true);
  hideWebdriver(shared);
  assert.equal(shared.values.get(AUTOMATION_KEY), false);
  assert.deepEqual(shared.calls, ["set", "flush"]);
});

test("a browser that does not say it is automated is left alone", () => {
  for (const value of [false, undefined]) {
    const shared = sharedWith(value);
    hideWebdriver(shared);
    assert.equal(shared.values.get(AUTOMATION_KEY), value);
    assert.deepEqual(shared.calls, []);
  }
});
