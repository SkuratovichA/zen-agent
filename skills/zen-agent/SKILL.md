---
name: zen-agent
description: Use when a task needs the person's own Zen browser, signed in as them: reading or acting on a site they are logged in to, filling a form, exporting data, or anything a fresh headless browser could not do. Gives the rules for the zen tools (tabs, open, take, run, shot, note, wait, done, release, close).
---

# Driving the person's Zen browser

Drive Zen only through the zen tools. Do not reach for another browser tool or for a shell command to do the same thing.

- A tab opens in the background, in the space's own container, so the person's logins for that space apply. Never switch the person's tab: they may be reading it.
- Only the holder of a tab acts on it. Every action renews the hold for three minutes; a tab whose agent goes silent is given up. `open` holds the new tab for you, `take` holds one that already exists.
- No tool brings Zen to the front: the person keeps typing where they are. Only `wait` and `done` take `raise: true` (CLI `--raise`), which selects the tab and raises Zen over everything. Use it only when the person has to look at the page right now, such as a captcha they must solve; otherwise leave it out and say in the chat what waits.
- Before anything the person must do or approve (a captcha, a login, sending, paying), call `wait` with what is needed, then end the turn. `run` and `shot` on a waiting tab keep it waiting, so polling for a passed captcha is fine; `note` ends the wait.
- When you are finished, call `done` with the result. `close` the tabs you opened that the person does not need.
- `run` takes a function body: it may `return` and `await`, and what it returns comes back as JSON.
- `shot` returns the picture of the page as an image.

## Known limits

- The page of a tab nobody has used for two hours is unloaded, to give its memory back. A tab you work on or wait with keeps its page. One you finished long ago answers `unloaded` to `run` and `shot`: open a new tab for it.
- A script that navigates the page never answers: the navigation destroys the script's frame, so the call times out. Click inside `setTimeout(() => el.click(), 50); return "clicking"`, or set `location.href` and return at once, then read the new page with a second `run`.
- A background tab has `document.visibilityState === "hidden"`, and no trusted keyboard or mouse input exists yet, so act through DOM scripting. A site that refuses input while hidden needs the person to select the tab.
- Every zen call makes `navigator.webdriver` false for the pages loaded after it. A page loaded after Zen starts and before the first zen call still sees `true` until it is reloaded, so a human check that loops there (Cloudflare) needs a reload, not a second click.
