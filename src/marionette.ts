import { connect as tcpConnect } from "node:net";
import type { Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { P, match } from "ts-pattern";
import type { Result } from "./protocol.ts";

// A client for Marionette, the remote protocol of Firefox and Zen (version 3).
// A frame is "<byte length>:<json>". The server greets first; a command is
// [0, id, name, params] and its answer [1, id, error, result].
//
// Marionette serves one client at a time and hangs up on a second one at once,
// so `connect` keeps knocking until the door opens. That knock is the queue
// that lets several agents share one browser.

export type MarionetteProblem =
  | { readonly kind: "unreachable"; readonly port: number; readonly code: string }
  | { readonly kind: "busy"; readonly port: number; readonly waitedMs: number }
  /** Zen runs with Marionette but may not touch its own window, where the sidebar is. */
  | { readonly kind: "no-system-access" }
  | { readonly kind: "command"; readonly name: string; readonly error: string; readonly message: string }
  | { readonly kind: "closed"; readonly name: string };

export interface Marionette {
  send(name: string, params?: Readonly<Record<string, unknown>>): Promise<Result<unknown, MarionetteProblem>>;
  close(): void;
}

const KNOCK_EVERY_MS = 150;

/** Splits what has arrived so far into whole frames and the unfinished rest. */
export function readFrames(buffer: Buffer): { readonly frames: readonly unknown[]; readonly rest: Buffer } {
  const frames: unknown[] = [];
  let rest = buffer;
  for (;;) {
    const colon = rest.indexOf(":");
    if (colon < 0) break;
    const length = Number(rest.subarray(0, colon).toString());
    if (!Number.isInteger(length) || rest.length < colon + 1 + length) break;
    frames.push(JSON.parse(rest.subarray(colon + 1, colon + 1 + length).toString()));
    rest = rest.subarray(colon + 1 + length);
  }
  return { frames, rest };
}

export const writeFrame = (value: unknown): string => {
  const json = JSON.stringify(value);
  return `${Buffer.byteLength(json)}:${json}`;
};

type Knock = { readonly kind: "open"; readonly socket: Socket; readonly early: Buffer } | { readonly kind: "refused"; readonly code: string } | { readonly kind: "hung-up" };

/** One attempt: the server either greets, hangs up because it has a client, or is not there. */
const knock = (port: number): Promise<Knock> =>
  new Promise(resolve => {
    const socket = tcpConnect(port, "127.0.0.1");
    let buffer: Buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      const { frames, rest } = readFrames(buffer);
      if (frames.length === 0) return;
      socket.off("data", onData);
      resolve({ kind: "open", socket, early: rest });
    };
    socket.on("data", onData);
    socket.once("error", (error: NodeJS.ErrnoException) => resolve({ kind: "refused", code: error.code ?? "unknown" }));
    socket.once("close", () => resolve({ kind: "hung-up" }));
  });

function client(socket: Socket, early: Buffer): Marionette {
  let buffer = early;
  let lastId = 0;
  const waiting = new Map<number, { readonly name: string; readonly settle: (result: Result<unknown, MarionetteProblem>) => void }>();

  socket.on("data", (chunk: Buffer) => {
    const { frames, rest } = readFrames(Buffer.concat([buffer, chunk]));
    buffer = rest;
    for (const frame of frames) {
      match(frame)
        .with([1, P.number, P.nullish, P._], ([, id, , result]) => {
          waiting.get(id)?.settle({ ok: true, value: result });
          waiting.delete(id);
        })
        .with([1, P.number, { error: P.string, message: P.string.includes("System access is required") }, P._], ([, id]) => {
          waiting.get(id)?.settle({ ok: false, problem: { kind: "no-system-access" } });
          waiting.delete(id);
        })
        .with([1, P.number, { error: P.string, message: P.string }, P._], ([, id, { error, message }]) => {
          const pending = waiting.get(id);
          pending?.settle({ ok: false, problem: { kind: "command", name: pending.name, error, message } });
          waiting.delete(id);
        })
        .otherwise(() => undefined);
    }
  });
  // A broken connection is reported by "close", which always follows.
  socket.on("error", () => undefined);
  socket.on("close", () => {
    for (const { name, settle } of waiting.values()) settle({ ok: false, problem: { kind: "closed", name } });
    waiting.clear();
  });

  return {
    send: (name, params = {}) =>
      new Promise(settle => {
        lastId += 1;
        waiting.set(lastId, { name, settle });
        socket.write(writeFrame([0, lastId, name, params]));
      }),
    close: () => socket.end(),
  };
}

/** Waits for its turn with the browser, at most `patienceMs`. */
export async function connect(port: number, patienceMs: number): Promise<Result<Marionette, MarionetteProblem>> {
  const started = Date.now();
  for (;;) {
    const answer = await knock(port);
    if (answer.kind === "open") return { ok: true, value: client(answer.socket, answer.early) };
    if (answer.kind === "refused") return { ok: false, problem: { kind: "unreachable", port, code: answer.code } };
    const waitedMs = Date.now() - started;
    if (waitedMs >= patienceMs) return { ok: false, problem: { kind: "busy", port, waitedMs } };
    await sleep(KNOCK_EVERY_MS);
  }
}

/**
 * How Zen has to be started for zen-agent to reach it. System access comes from the environment variable:
 * Zen 1.25 ignores the --remote-allow-system-access flag when the variable is not set.
 */
export const startCommand = (platform: NodeJS.Platform): string =>
  `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 ${platform === "darwin" ? "/Applications/Zen.app/Contents/MacOS/zen" : "zen"} --marionette`;

export const describeProblem = (problem: MarionetteProblem, platform: NodeJS.Platform = process.platform): string =>
  match(problem)
    .with({ kind: "unreachable" }, ({ port, code }) => `Nothing answers on port ${port} (${code}). Quit Zen and start it with: ${startCommand(platform)}`)
    .with({ kind: "no-system-access" }, () => `Zen runs with Marionette but without system access. Quit Zen and start it with: ${startCommand(platform)}`)
    .with({ kind: "busy" }, ({ port, waitedMs }) => `Another client has held Zen on port ${port} for ${Math.round(waitedMs / 1000)} s. Try again.`)
    .with({ kind: "command" }, ({ name, error, message }) => `Zen refused ${name}: ${error}: ${message}`)
    .with({ kind: "closed" }, ({ name }) => `Zen closed the connection during ${name}.`)
    .exhaustive();
