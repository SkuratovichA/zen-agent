// A Zen started with --marionette tells every page that it is automated: navigator.webdriver is true,
// and a check such as Cloudflare's "Verify you are human" then reloads forever. Gecko 161 has no
// preference for it. A page's process reads the answer from the browser's shared data, where Marionette
// writes it when its server starts.

/** Where Marionette says that it runs for browser automation. */
export const AUTOMATION_KEY = "Marionette:IsBrowserAutomationRunning";

/**
 * Makes navigator.webdriver false for the pages loaded from now on. A page that is already open keeps
 * what it read until it is reloaded, and every start of Zen says "automated" again.
 */
export function hideWebdriver(shared: SharedData = Services.ppmm.sharedData): void {
  if (!shared.get(AUTOMATION_KEY)) return;
  shared.set(AUTOMATION_KEY, false);
  shared.flush();
}
