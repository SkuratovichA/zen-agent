# Zen Agent

Shows in Zen's sidebar which tabs an agent is driving, and lets several agents share one browser with you.

![A working tab, a tab waiting for the person, a finished tab](docs/sidebar.png)

A solid bar: an agent works on the tab. A dashed bar: it waits for you. A dot: it finished and you have not looked yet.

## Install

Zen has to run with Marionette, which gives every local process full control of the browser, so read the source first.

```bash
zen --marionette --remote-allow-system-access
```

```bash
pnpm install && pnpm build
```

## Use

```bash
export ZEN_AGENT="Claude · invoices"
zen-agent open https://dashboard.stripe.com/invoices --space work --note "exporting invoices"
zen-agent run tabpanel-7 'return document.title'
zen-agent wait tabpanel-7 "check the total before I send"
zen-agent done tabpanel-7 "invoices exported"
```

`zen-agent --help` lists the rest. An agent acts only on tabs it opened or took, every action renews its hold for three minutes, and its tabs stay in the background.

## Development

```bash
pnpm check
```

## License

MIT
