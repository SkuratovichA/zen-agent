import assert from "node:assert/strict";
import { test } from "node:test";
import { SWEEP_MOST, idleTabs, mayUnload } from "../src/mod/unload.ts";
import type { TabUse } from "../src/mod/unload.ts";
import { LEASE_MS } from "../src/protocol.ts";

const A = "Claude · invoices";
const IDLE_MS = 2 * 60 * 60_000;
const NOW = 100 * IDLE_MS;
const LONG_AGO = NOW - IDLE_MS;
/** A loaded tab in the background that nobody has used for the whole idle time. */
const idle: TabUse = { loaded: true, onScreen: false, essential: false, live: false, kept: false, lastAccessed: LONG_AGO, refusedAt: null, mark: null };

test("a loaded tab nobody has used for the idle time is unloaded, and not a moment earlier", () => {
  assert.equal(mayUnload(idle, NOW, IDLE_MS), true);
  assert.equal(mayUnload({ ...idle, lastAccessed: LONG_AGO + 1 }, NOW, IDLE_MS), false);
});

test("a tab that has no page, is on screen, is an essential, plays or shares something, or is kept by an extension stays", () => {
  const reasons: readonly Partial<TabUse>[] = [{ loaded: false }, { onScreen: true }, { essential: true }, { live: true }, { kept: true }];
  for (const reason of reasons) assert.equal(mayUnload({ ...idle, ...reason }, NOW, IDLE_MS), false, JSON.stringify(reason));
});

test("a tab an agent works on or waits with stays, however long ago the person looked at it", () => {
  assert.equal(mayUnload({ ...idle, mark: { state: "working", agent: A, note: "exporting", until: NOW + LEASE_MS } }, NOW, IDLE_MS), false);
  assert.equal(mayUnload({ ...idle, mark: { state: "waiting", agent: A, note: "captcha" } }, NOW, IDLE_MS), false);
});

test("a finished tab keeps its page for the idle time after the agent finished", () => {
  assert.equal(mayUnload({ ...idle, mark: { state: "done", agent: A, note: "exported", at: NOW - 1 } }, NOW, IDLE_MS), false);
  assert.equal(mayUnload({ ...idle, mark: { state: "done", agent: A, note: "exported", at: LONG_AGO } }, NOW, IDLE_MS), true);
});

test("a page that refused to go is not asked again until the idle time has passed once more", () => {
  assert.equal(mayUnload({ ...idle, refusedAt: NOW - 1 }, NOW, IDLE_MS), false);
  assert.equal(mayUnload({ ...idle, refusedAt: LONG_AGO }, NOW, IDLE_MS), true);
});

test("an idle time of zero switches the unloading off", () => {
  assert.equal(mayUnload(idle, NOW, 0), false);
  assert.deepEqual(idleTabs([["t", idle]], NOW, 0), []);
});

test("one check takes the longest unused tabs, and no more than its limit", () => {
  const stale = Array.from({ length: SWEEP_MOST + 2 }, (_, index): readonly [string, TabUse] => [`t${index}`, { ...idle, lastAccessed: LONG_AGO - index }]);
  const fresh: readonly [string, TabUse] = ["fresh", { ...idle, lastAccessed: NOW }];
  const longestUnusedFirst = stale
    .slice(-SWEEP_MOST)
    .reverse()
    .map(([tab]) => tab);
  assert.deepEqual(idleTabs([fresh, ...stale], NOW, IDLE_MS), longestUnusedFirst);
});
