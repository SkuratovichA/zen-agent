# Zen Agent

Let AI agents work in your own Zen browser, signed in as you, and see at a glance where they are.

![A working tab, a tab waiting for the person, a finished tab](docs/sidebar.png)

| In the sidebar | Means |
| --- | --- |
| solid bar | an agent is working in the tab |
| dashed bar | it stopped and waits for you: a captcha, a login, a text to approve |
| dot | it finished and you have not looked yet |

## Why

Chrome has an agent extension; Zen and Firefox have Marionette, a remote-control port. On its own it puts one robot icon on the whole window, serves a single client, and gives an agent's tab no mark that tells it from yours. `zen-agent` is the command agents call instead of talking to Marionette themselves:

- every tab an agent holds is marked, and the mark says who and what for;
- agents work in background tabs and never switch yours, and no command brings Zen to the front (only `wait` and `done` with `--raise` do, when you have to look at the page);
- an agent acts only on tabs it opened or took, so several agents share one browser;
- a tab opens in the container of its space, so your logins there apply.

## Install

Needs Node 22.18 or newer and pnpm. Tested with Zen 1.25 on macOS.

```bash
git clone https://github.com/SkuratovichA/zen-agent && cd zen-agent
pnpm install && pnpm build && pnpm link --global
```

Quit Zen and start it with Marionette (on Linux the command is `zen`):

```bash
MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 /Applications/Zen.app/Contents/MacOS/zen --marionette
```

Marionette gives every local process full control of the browser, so read the source first. A Zen started this way tells every page that it is automated (`navigator.webdriver` is true), and a check such as Cloudflare's "Verify you are human" then reloads forever. Every zen-agent command turns that off, so a page loaded after the first command sees false. What is left: a page loaded after Zen starts and before the first zen-agent command still sees true until you reload it.

Check that it works: the robot leaves the address bar and your tabs are listed.

```bash
zen-agent tabs --agent test
```

Nothing is installed into Zen. The command puts its script into the window on every call, so after a restart the marks begin with the first command. A Zen started from the Dock or a launcher runs without Marionette, and `zen-agent` then answers with the command above.

## Tell your agent

Put this where your agent reads its instructions, such as `CLAUDE.md` or `AGENTS.md`:

```markdown
Drive the Zen browser only through the `zen-agent` command; read `zen-agent --help` first.
Set `ZEN_AGENT` to a name unique to your session, such as "Claude · invoices".
Before anything the person has to do or approve (a captcha, a login, sending), run `zen-agent wait <tab> "<what>"` and stop.
When you are finished, run `zen-agent done <tab> "<result>"`.
```

## Claude Code plugin

Claude Code can use the same commands as MCP tools, with the rules as a skill. Install the command first (see Install), then:

```bash
claude plugin marketplace add SkuratovichA/zen-agent
claude plugin install zen-agent@zen-agent
```

The plugin's tools replace the `CLAUDE.md` lines above. The agent's name comes from `ZEN_AGENT` when it is set and otherwise from the session's folder, and when the session closes its tabs are marked done. The tools are served by `zen-agent mcp`, which connects to Zen for one call at a time and never holds the connection between calls.

## Use

```bash
export ZEN_AGENT="Claude · invoices"
zen-agent open https://dashboard.stripe.com/invoices --space work --note "exporting invoices"
zen-agent run tabpanel-7 'return document.title'
zen-agent shot tabpanel-7 /tmp/page.png
zen-agent wait tabpanel-7 "check the total before I send"
zen-agent done tabpanel-7 "invoices exported"
```

A session attaches to the window with `moz:windowless` and `SwitchToWindow` without focus, because Marionette's plain `NewSession` calls `window.focus()`, which raises Zen over the app you are typing in. `scripts/check-focus.sh [port]` runs every command against a running Zen and fails if one of them brings it to the front.

Every action renews the agent's hold on the tab for three minutes; a tab whose agent went silent is given up.

A loaded page holds its memory until the browser restarts, so the script also unloads the page of a tab nobody has used for two hours. The tab stays where it is and loads again when it is opened. This covers every tab in the window, the person's own too. It leaves alone the tab on screen, the essentials, a page that plays sound or shares the camera, the microphone or the screen, a page that asks before it is left, as one with unsaved input does, and a tab an agent works on or waits with. `zen-agent.unload-after-minutes` in `about:config` sets the time in minutes, and 0 switches the unloading off. The script enters the window with the first command after Zen starts, so nothing is unloaded before that.

## Not there yet

- Real key presses and mouse clicks: an agent acts through page scripts and reads through pictures.
- More than one browser window.

## Development

```bash
pnpm check
```

## License

MIT
