import { P, match } from "ts-pattern";
import type { Refusal, Result } from "../protocol.ts";

// Acting inside a tab's page from the browser window. A frame script runs in the
// tab's own process whichever space the tab is in and whether or not it is on
// screen, which WebDriver's "switch to window" cannot do in Zen: it only finds
// the tabs of the space on screen.

const XHTML = "http://www.w3.org/1999/xhtml";

/**
 * The frame script. It evaluates `body` as an async function in a sandbox that has the page's own rights
 * and is not bound by the page's content security policy, and sends back the result as JSON text.
 */
const frameScript = (channel: string, body: string): string => `(async () => {
  const reply = data => sendAsyncMessage(${JSON.stringify(channel)}, data);
  try {
    const sandbox = Components.utils.Sandbox(content, { sandboxPrototype: content, wantXrays: false });
    const source = "(async () => JSON.stringify((await (async () => {" + ${JSON.stringify(body)} + "\\n})()) ?? null))()";
    reply({ ok: true, json: await Components.utils.evalInSandbox(source, sandbox) });
  } catch (error) {
    reply({ ok: false, message: String(error) });
  }
})();`;

export function runInPage(messages: FrameMessages, body: string, timeoutMs: number): Promise<Result<unknown, Refusal>> {
  const channel = `zen-agent:${crypto.randomUUID()}`;
  return new Promise(resolve => {
    const finish = (result: Result<unknown, Refusal>): void => {
      window.clearTimeout(timer);
      messages.removeMessageListener(channel, onMessage);
      resolve(result);
    };
    const onMessage = (message: { readonly data: unknown }): void =>
      finish(
        match(message.data)
          .returnType<Result<unknown, Refusal>>()
          .with({ ok: true, json: P.string }, ({ json }) => ({ ok: true, value: JSON.parse(json) }))
          .with({ ok: false, message: P.string }, ({ message: thrown }) => ({ ok: false, problem: { kind: "script", message: thrown } }))
          .otherwise(() => ({ ok: false, problem: { kind: "script", message: "the page gave an answer zen-agent cannot read" } })),
      );
    const timer = window.setTimeout(() => finish({ ok: false, problem: { kind: "timeout", ms: timeoutMs } }), timeoutMs);
    messages.addMessageListener(channel, onMessage);
    messages.loadFrameScript(`data:application/javascript;charset=utf-8,${encodeURIComponent(frameScript(channel, body))}`, false);
  });
}

/** The page as it is drawn now, as a PNG in base64, one image pixel per CSS pixel. */
export async function snapshot(global: { drawSnapshot(rect: null, scale: number, background: string): Promise<ImageBitmap> }): Promise<string> {
  const bitmap = await global.drawSnapshot(null, 1, "white");
  const canvas = document.createElementNS(XHTML, "canvas");
  if (!(canvas instanceof HTMLCanvasElement)) return "";
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}
