import assert from "node:assert/strict";
import { test } from "node:test";
import { LEASE_MS, expire, next, parseCommand, parseMarks, sublabel } from "../src/protocol.ts";
import type { AgentMark } from "../src/protocol.ts";

const A = "Claude · invoices";
const B = "Claude · MVCR";
const NOW = 1_000_000;
const workingA: AgentMark = { state: "working", agent: A, note: "exporting", until: NOW + LEASE_MS };
const waitingA: AgentMark = { state: "waiting", agent: A, note: "captcha" };
const doneA: AgentMark = { state: "done", agent: A, note: "exported", at: NOW };

test("a free tab can be taken", () => {
  assert.deepEqual(next(null, { do: "take", agent: A, tab: "t", note: "exporting" }, NOW), { ok: true, value: workingA });
});

test("a tab another agent works on or waits with cannot be taken", () => {
  for (const mark of [workingA, waitingA]) {
    assert.deepEqual(next(mark, { do: "take", agent: B, tab: "t", note: "" }, NOW), { ok: false, problem: { kind: "held", by: A } });
  }
});

test("a finished tab can be taken by anyone", () => {
  const taken = next(doneA, { do: "take", agent: B, tab: "t", note: "reading" }, NOW);
  assert.equal(taken.ok && taken.value?.agent, B);
});

test("only the holder may act on a tab", () => {
  for (const command of [
    { do: "touch", agent: B, tab: "t" },
    { do: "wait", agent: B, tab: "t", note: "" },
    { do: "done", agent: B, tab: "t", note: "" },
    { do: "release", agent: B, tab: "t" },
  ] as const) {
    assert.deepEqual(next(workingA, command, NOW), { ok: false, problem: { kind: "not-held" } });
    assert.deepEqual(next(null, command, NOW), { ok: false, problem: { kind: "not-held" } });
  }
});

test("an action renews the hold and keeps the note", () => {
  assert.deepEqual(next(workingA, { do: "touch", agent: A, tab: "t" }, NOW + 5000), {
    ok: true,
    value: { ...workingA, until: NOW + 5000 + LEASE_MS },
  });
});

test("looking at a waiting tab does not end the wait, a new note does", () => {
  assert.deepEqual(next(waitingA, { do: "touch", agent: A, tab: "t" }, NOW), { ok: true, value: waitingA });
  const resumed = next(waitingA, { do: "touch", agent: A, tab: "t", note: "publishing" }, NOW);
  assert.equal(resumed.ok && resumed.value?.state, "working");
});

test("the holder picks its finished tab up again by acting on it", () => {
  const again = next(doneA, { do: "touch", agent: A, tab: "t" }, NOW);
  assert.equal(again.ok && again.value?.state, "working");
});

test("release leaves no mark", () => {
  assert.deepEqual(next(workingA, { do: "release", agent: A, tab: "t" }, NOW), { ok: true, value: null });
});

test("a silent agent gives the tab up, a waiting one does not", () => {
  assert.equal(expire(workingA, NOW + LEASE_MS - 1), workingA);
  assert.deepEqual(expire(workingA, NOW + LEASE_MS), { state: "done", agent: A, note: "went silent", at: NOW + LEASE_MS });
  assert.equal(expire(waitingA, NOW + 10 * LEASE_MS), waitingA);
});

test("the line under the title", () => {
  assert.equal(sublabel(workingA), "Claude · invoices · exporting");
  assert.equal(sublabel({ ...workingA, note: "" }), "Claude · invoices");
  assert.equal(sublabel(waitingA), "Waiting for you · captcha");
  assert.equal(sublabel(doneA), "Claude · invoices finished · exported");
});

test("a command from outside is checked field by field", () => {
  assert.deepEqual(parseCommand({ do: "open", agent: A, url: "https://example.com/", note: "" }), {
    ok: true,
    value: { do: "open", agent: A, url: "https://example.com/", note: "" },
  });
  assert.deepEqual(parseCommand({ do: "touch", agent: A, tab: "t", note: "n", extra: 1 }), { ok: true, value: { do: "touch", agent: A, tab: "t", note: "n" } });
  assert.deepEqual(parseCommand({ do: "tabs", agent: A, mine: true }), { ok: true, value: { do: "tabs", agent: A, mine: true } });
  assert.deepEqual(parseCommand({ do: "run", agent: A, tab: "t", script: "return 1", timeoutMs: 30_000 }), {
    ok: true,
    value: { do: "run", agent: A, tab: "t", script: "return 1", timeoutMs: 30_000 },
  });
  assert.equal(parseCommand({ do: "run", agent: A, tab: "t", script: "return 1", timeoutMs: 0 }).ok, false);
  assert.deepEqual(parseCommand({ do: "close", agent: A, tab: "t" }), { ok: true, value: { do: "close", agent: A, tab: "t" } });
  for (const bad of [null, {}, { do: "take", agent: "", tab: "t", note: "" }, { do: "done", agent: A, tab: "t" }, { do: "fly", agent: A }]) {
    assert.deepEqual(parseCommand(bad), { ok: false, problem: { kind: "bad-command" } });
  }
});

test("marks handed to a newer build survive the trip as JSON, and junk is dropped", () => {
  const sent = JSON.parse(JSON.stringify([["a", workingA], ["b", waitingA], ["c", doneA], ["d", { state: "flying", agent: A, note: "" }], "junk"]));
  assert.deepEqual([...parseMarks(sent)], [["a", workingA], ["b", waitingA], ["c", doneA]]);
  assert.deepEqual([...parseMarks(null)], []);
});
