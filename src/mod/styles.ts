import type { MarkState } from "../protocol.ts";

export const MARK_ATTRIBUTE = "zen-agent";
export const NOTE_CLASS = "zen-agent-note";

const tab = (...states: MarkState[]): string =>
  `.tabbrowser-tab:is(${states.map(state => `[${MARK_ATTRIBUTE}="${state}"]`).join(", ")})`;
const page = (...states: MarkState[]): string =>
  `.browserSidebarContainer:is(${states.map(state => `[${MARK_ATTRIBUTE}="${state}"]`).join(", ")})`;

// One flat colour means "agent". The states differ by shape: a solid bar works,
// a dashed bar waits for the person, a dot is finished and not yet looked at.
export const CSS = `
:root {
  --zen-agent-color: light-dark(#d4603a, #e9764f);
}
/* Firefox's robot marks the whole window, not the tabs an agent drives. */
#remote-control-box {
  display: none !important;
}
.tabbrowser-tab[${MARK_ATTRIBUTE}] .tab-background {
  position: relative;
}
${tab("working", "waiting")} .tab-background::before {
  content: "";
  position: absolute;
  inset-inline-start: 3px;
  inset-block: 8px;
  width: 3px;
  border-radius: 2px;
  background: var(--zen-agent-color);
}
${tab("waiting")} .tab-background::before {
  background: repeating-linear-gradient(var(--zen-agent-color) 0 4px, transparent 4px 7px);
}
${tab("done")} .tab-background::after {
  content: "";
  position: absolute;
  inset-inline-end: 12px;
  top: calc(50% - 3.5px);
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--zen-agent-color);
}
/* The close button appears there on hover. */
${tab("done")}:hover .tab-background::after {
  opacity: 0;
}
/* Same geometry as Zen's own .zen-tab-sublabel. */
.tabbrowser-tab[${MARK_ATTRIBUTE}] .tab-label {
  transform: translateY(-6px);
}
.${NOTE_CLASS} {
  pointer-events: none;
  position: absolute;
  bottom: 0;
  margin: 0;
  font-size: x-small;
  line-height: 1.2;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: var(--zen-opacity-60, 0.6);
  transform: translateY(-6px);
}
${tab("waiting")} .${NOTE_CLASS} {
  color: var(--zen-agent-color);
  opacity: 1;
}
/* Keep the line clear of the dot. */
${tab("done")} .${NOTE_CLASS} {
  max-width: calc(100% - 24px);
}
${page("working", "waiting")} browser {
  outline: 1.5px solid var(--zen-agent-color);
  outline-offset: -1.5px;
}
${page("waiting")} browser {
  outline-style: dashed;
}
`;
