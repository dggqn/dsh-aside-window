# DSH Aside Window

[![CI](https://github.com/dggqn/dsh-aside-window/actions/workflows/ci.yml/badge.svg)](https://github.com/dggqn/dsh-aside-window/actions/workflows/ci.yml)

Ask a side question without polluting the main conversation: select text in a chat, click **Ask aside**, and a temporary conversation opens in the right Sidebar. It never shows up in the left session list, and closing its tab archives it (the archived conversation stays reachable from **All conversations (show archived)** in the Sidebar view options).

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) 0.3.x.

## Features

- **Selection action** — "Ask aside" sits next to the built-in Quote action. It is registered through `conversation.chat.selection-actions`, the host's extension point for secondary actions in the floating selection pill, so it never competes for the pill's single owner.
- **Header button** — the **Aside** button next to the session title opens an empty aside without a selection.
- **A real conversation in the right Sidebar** — its own `asidechat` resource; page reloads, tab drags and pane splits keep pointing at the same session.
- **Fresh context by design** — the aside does not inherit the main conversation. The selected text is carried over as a quote chip (the same quote element the main composer uses), and a `[旁问来源]` line names the source session (`id` + title) so the model knows which conversation it came from and can read that session's log when a question needs it.
- **Temporary by design** — the aside's left-sidebar row is hidden while it is open, and closing the tab archives the session (stopping a running turn). Archived asides are not hidden: switch the Sidebar view options to **All conversations (show archived)** and use **Unarchive** to bring one back as a normal conversation.
- **Bilingual UI** — zh/en, following the active DSH locale.

## Install

In DSH: **Settings → Plugins → install from a Git repository**, using

```
dggqn/dsh-aside-window
```

or the full repository URL. The plugin declares `engines.dsh: ^0.3.0-rc.1`.

For local development, link this checkout into a profile as a bundle (`link:<absolute path to this directory>`); DSH then reads the plugin from the working tree.

## Usage

1. Select text in any conversation — the floating pill shows **Quote text** and **Ask aside**.
2. Click **Ask aside** — an "Aside" tab opens in the right Sidebar with the selection quoted in the composer.
3. Ask anything. The aside runs independently of the main conversation; `Ctrl+\` splits the right Sidebar if you want both visible.
4. Close the tab — the temporary session is archived and leaves the Sidebar. To keep it, switch the Sidebar view options (sliders icon) to **All conversations (show archived)** and unarchive it.

The header button opens an empty aside when you do not need to carry text over.

## How it works

- **Host half** — `src/index.ts` exports an empty `apply()`; the Host only mounts the bundle.
- **Client half** — `src/client.ts` registers:
  - `conversation.chat.selection-actions` (id `aside-window`) for the pill action;
  - `conversation.session.header.actions` (id `aside-window-header`) for the header button;
  - the `sidebar.right.pane.tab` type for `asidechat` tabs;
  - the `asidechat` resource provider, which retains the session with `facets: { conversation: true }` — without that facet DSH does not compute chat data and the transcript would stay empty;
  - the private `aside.window` slot that hosts the shared `conversation.content` factory in `embedded` mode.
- **Types** — `src/dsh-types.ts` declares the minimal DSH client contracts the plugin uses. The plugin intentionally does not depend on `@deepseek-ai/*` type packages, whose published versions do not track the running DSH release.

## Limitations

- DSH has no "hidden session" concept. While an aside is open, the plugin remembers its id in `localStorage` (`dsh.aside-window.hidden.v1`) and hides its Sidebar row with a generated style rule on `[data-row-key="session:<id>"]`; closing the tab removes the id again. Sidebar **search** renders a different row type, so an open aside can still match a title search.
- Closing a tab archives the session; it does not delete the log. DSH currently exposes no session-deletion API.
- The aside deliberately shares no context with the main conversation. To have it analyse part of the main thread, select that part first and send it as a quote.

## Development

```bash
npm install
npm run typecheck
npm run build      # src/ → lib/
npm test           # offline smoke test against lib/client.js
```

`lib/` is committed so the plugin can be installed straight from a checkout. After changing `src/`, rebuild and let DSH reload the plugin: in development press `F12` and run `location.reload()`; packaged builds need a restart. The browser console then prints `[aside-window] client plugin active v1.3.0`.

## License

[MIT](LICENSE)
