# TypeScript extensions

Extensions run in a dedicated JavaScriptCore process. They have no Node, DOM, filesystem, shell, or native host objects. Commands can return JSON results and await the host-provided file APIs. Each worker processes one command at a time; file I/O happens in that worker, not on the app UI thread. Commands are terminated after three seconds; a failure does not stop terminals or the application. Process isolation is not an OS sandbox.

A package contains `manifest.json`, a bundled JavaScript entry, and optional HTML assets:

```json
{"id":"example.tools","apiVersion":1,"entry":"index.js","capabilities":["panels","web.open","notifications"]}
```

IDs use lowercase letters, digits, periods, and hyphens. `entry` is a JavaScript filename in the package root. Unknown capabilities are rejected. Use only the capabilities your package needs. Installation shows them before copying the package into Application Support. Reload Extensions reloads compiled packages; Install Extension can replace an existing package, and the command palette provides enable and disable actions. Its saved storage remains available if reinstalled.

With Lith running, agents can install or update a bundled package and open its pane from the command line. The directory contains the manifest and compiled entry point.

```sh
build/lith install ./package
build/lith invoke example.tools hello.open
```

`lith invoke` waits for the command to finish, for up to a minute. It prints what `run` returned, or the error it threw, and then exits with 1.

You can also have an agent write the extension: type what you want in the command palette. See "Asking an agent" in the README.

### Seeing what went wrong

Press **⌃`**, or click the status line at the foot of the sidebar, to open the console. Its **Extensions** tab has:

- what each extension prints with `console.log`, `info`, `warn` and `error`;
- each command that fails, with the error it threw and where in your files it happened (`deeper@index.js:3:35`);
- an extension that stops: timed out, crashed or answered too much;
- in packaged HTML pages, what they print and their uncaught errors and rejected promises, with the line in the page.

A tab's title gives the number of errors you haven't seen. The **Messages** tab has everything Lith has said in the status line.

Import `lith` and `ui` from `sdk/src/index.ts` and bundle with your usual TypeScript bundler. The bundled essentials package and `scripts/bundle-extensions.mjs` provide a working example.

```ts
import { lith, ui } from '../../sdk/src/index';
lith.commands.register({
  id: 'hello.open', title: 'Hello',
  run() {
    lith.panels.show({
      id: 'hello', title: 'Hello', reveal: true,
      view: ui.column(ui.text('Hello from TypeScript', 'title'),
                      ui.button('Open docs', 'docs.open')),
    });
  },
});
lith.commands.register({id:'docs.open',title:'Documentation',
  run:()=>lith.web.open('https://developer.mozilla.org', 'Documentation')});
```

Native views include columns, rows, text, buttons, separators, text inputs, checkboxes, selection menus, and progress indicators. Stable view trees update their existing controls; unchanged input values preserve the active field editor. Structural changes rebuild the panel. Input Return invokes its command with the current string. Panel IDs identify a panel within an extension and workspace; showing it again updates its model. `reveal: true` also navigates to an existing panel. Theme changes and pane resizing preserve in-progress native input. No HTML or web process is allocated for native panels.

`lith.storage.get(key, fallback)` and `.set(key, json)` use extension-scoped JSON state. State is extension-global; use `lith.workspace.current().directory` to namespace workspace-specific state. The bundled editor and checklist do this. A successful command commits staged JSON state and UI effects; exceptions discard those staged changes. Completed file writes are external side effects and are not rolled back if a later operation fails. JSON values/state are limited to 1 MiB UTF-8, a command to 64 UI effects, and pending commands to 16 per worker. Awaited operations are the SDK host requests or immediately resolving JavaScript promises; timers, fetch, Node, and arbitrary background tasks are not provided. At most 16 host requests may be outstanding and a command may use 128 request rounds. Notification text appears in the sidebar status area and in the console.

## Piping data in

`COMMAND | lith pipe EXTENSION [ARGUMENTS...]` sends standard input to an extension as it arrives. The manifest names the command that takes it:

```json
{"id":"example.log","apiVersion":1,"entry":"index.js","capabilities":["panels"],"pipe":"log.receive"}
```

```ts
import { lith, type PipeInput } from '../../sdk/src/index';
lith.commands.register({id:'log.receive', title:'Receive', palette:false, run(argument) {
  const {stream, sequence, args, text, end} = argument as unknown as PipeInput;
  // ...
  return {lines: 12}; // the last reply is printed as the command's output
}});
```

- Piece 0 has no text. It comes as soon as the command starts, so bad `args` can be refused before any data is read. Throwing stops `lith pipe`, which prints the message and exits with 1.
- `text` is whole lines, up to 128 KiB. Only a longer line is split, between characters. `end` marks the last piece, whose text may be empty. ⌃C ends the stream normally.
- The sender waits for each reply, so a fast source waits for a slow extension. A slow source is sent about ten times a second.
- The whole stream goes to the project that was current when it started, or to `--project NAME|ID`, given before the extension.
- When Lith reloads extensions in the middle of a stream, the sender repeats the piece it was waiting on. Ignore a `sequence` already handled, and keep what the stream needs in `lith.storage`, because the worker is new.

Use `background: true` in `lith.panels.html` for a pane opened by piped data. A new pane goes in free space beside the others, and neither the canvas nor the keyboard moves.

## Optional HTML

```ts
lith.panels.html({id:'help', title:'Help', path:'help.html'});
```

Include `sdk/web.js` in the package and load it with a normal script tag. It exposes `lithPanel.command(id, argument)` and translates host themes into `--lith-canvas`, `--lith-surface`, `--lith-text`, `--lith-accent`, and the other theme color variables. A `lith-theme` DOM event carries the complete theme. Use these variables rather than hardcoded colors.

`await lithPanel.command(id, argument)` returns the command’s JSON result or rejects with its error. Each request is correlated independently; closed pages discard their pending calls, and unavailable/full workers reject new requests. This is not cancellation of an already executing file operation. Use `palette: false` for private panel handlers so they do not appear in the command palette. Command registration returns a disposable.

HTML commands go only to the owning extension worker. The host validates the exact main-frame document URL; remote pages and child frames cannot use the bridge. A packaged panel cannot navigate away while retaining its bridge. Packaged paths are resolved and must remain within the installed extension directory. HTML panels use an ephemeral website data store; use extension commands/storage for durable state. Regular browser panes have no Lith script handler.

Browser opening supports HTTP(S). Arbitrary native helpers, shell execution, network fetch, LSP, custom menu contributions, lazy activation, and an extension marketplace are not implemented. Extensions currently load at startup; one worker process is allocated per extension.

## Workspace files and panes

Declare `workspace.read` to list directories and read files, and `workspace.write` to save files. These are enforced by the Coil worker; declaring a write capability does not implicitly grant reads. The command captures its originating workspace, including calls from HTML panes. Switching the visible workspace while a command runs does not change its filesystem root or redirect its new panes.

```ts
lith.commands.register({
  id: 'document.read', title: 'Read document', palette: false,
  async run(path) {
    if (typeof path !== 'string') throw new Error('Expected a relative path');
    return await lith.files.read(path); // {text, revision}
  },
});
```

- `files.list(relativePath = '')`: entries with `name`, `path`, and `directory`; at most 4096 entries.
- `files.read(relativePath)`: UTF-8 regular files up to 128 KiB; returns content and a SHA-256 revision.
- `files.write(relativePath, text, expectedRevision)`: compares the observed disk revision before an atomic replacement. Pass `null` only to create a new file; creation atomically refuses an existing destination. A mismatch rejects, leaving the user's buffer available for conflict review. This is optimistic change detection, not a filesystem transaction locking out all other editors.

Absolute paths and resolved paths outside the workspace are rejected, including symlinked parents when creating new files. This path policy and declared capabilities do not constitute an OS sandbox for hostile native code. No filesystem operations run on the UI thread.

`workspace.current()` exposes the captured directory and a snapshot of pane IDs/titles/kinds. With `panes.manage`, `terminals.open(title?)` creates a persistent Ghostty terminal in that workspace and `panes.reveal(id)` reveals an existing pane there. Background commands do not switch the visible workspace.

Native additions:

```ts
ui.toggle('Done', false, 'task.toggle', taskId); // argument: {value, argument}
ui.select('open', [{label: 'Open', value: 'open'}], 'filter.change'); // argument: value
ui.progress(0.5); // 0..1
```

## Themes

`lith.theme.current()` is the merged active theme, and `lith.theme.onDidChange(listener)` reports each change. `lith.theme.available()` lists every valid theme in the themes folder, merged with any theme it extends. Each entry has the theme's own fields, plus `file`, `path`, and `current`.

Declare `theme.select` to call `lith.theme.select(file)` with a `file` name from that list. It applies the theme for the whole app, as Settings does. The list is refreshed when the theme changes or files are added to or removed from the folder. See [themes](themes.md) for the format.

## Bundled extensions

- **Editor: Open workspace editor**: locally bundled CodeMirror 6, file browser, JS/TS/JSX, Markdown, JSON, CSS and HTML syntax, search, undo, ⌘S, new files, an inline conflict review, project terminal creation, and separate unsaved drafts for each file. Drafts are debounced to extension storage; saving to disk is explicit. Switching files starts a separate editor history. No CDN or network access is required.
- **Checklist: Open workspace tasks**: native checkbox rows, completion progress, filters, and workspace-specific persistent tasks. Up to 32 tasks per checklist.
- **Themes: Open theme switcher**: an HTML pane that previews every installed theme in its own colors, shapes and fonts. Click a card, press ←/→, or press 1–9 to apply a theme at once. **Themes: Next theme** and **Themes: Previous theme** step through them from the palette or a keybinding.
- Existing native Notes and Counter panels, and Getting Started HTML.

## Standalone packages

Packages that are not part of the app live in `packages/NAME` and are installed into a running Lith rather than compiled in. `index.ts` is the worker entry; an optional `page.ts` is bundled as `page.js` for the package's HTML; other files are copied unchanged.

```sh
node scripts/package.mjs NAME            # build to build/packages/NAME
node scripts/package.mjs NAME --install  # build and install into the running Lith
node scripts/package.mjs NAME --install --watch  # reinstall on every source change
```

Installing reloads extensions; no rebuild or restart of Lith is involved. An ID listed among the bundled extensions in `src/extensions.coil` cannot be installed this way.

- **Charts** (`packages/charts`, `npm run charts:install`): draws piped data, live. `COMMAND | lith pipe lith.charts --title "Build times"` reads CSV, TSV, columns separated by spaces, or JSON (objects, arrays, or one value on each line), and works out which. Names become bars; times and numbers become lines. `--type` picks `line`, `area`, `bar`, `scatter` or `histogram`; `--x`, `--y a,b` and `--by` pick columns; the pane's menu also has a table. The same title replaces the same chart, and `--append` adds to it. A chart keeps its last 10,000 rows (`--last N`), fewer if it has more than three columns, and says so when there were more. `lith pipe lith.charts --help < /dev/null` lists every option. Charts are saved with the layout, in up to about 900 KB for all of them; past that, the ones updated longest ago lose their data. Tests: `npm run test:charts`.
- **Hacker News** (`packages/hackernews`, `npm run hackernews:install`): **Hacker News: Open front page** opens an HTML pane with the Top, New, Best, Ask, Show and Jobs feeds of the public Hacker News API, thirty stories at a time with **More**. It refreshes every five minutes and when it comes back into view after that. Story and comment links open as Lith web panes; opened stories are dimmed. The feed choice and the last 1000 opened stories persist in extension storage. The page fetches `hacker-news.firebaseio.com` from its WebKit view; the worker has no network access. Tests: `npm run test:hackernews`.

## Headless validation

After building the workers and SDK: `npm run check:extensions`, `npm run test:sdk`, `npm run test:editor`, and `npm run test:worker`. The editor tests use an in-process DOM implementation with no browser window. Worker tests run the real Coil/JavaScriptCore binary against temporary directories. They do not replace a later visual AppKit/WebKit review.

Workers can subscribe to theme changes with `lith.theme.onDidChange(listener)`. The synchronous listener receives the new theme. Call the returned subscription’s `dispose()` to stop delivery.

### Keyboard shortcuts

Lith creates `~/Library/Application Support/Lith/keybindings.json` on first launch. Edit that file and choose **File → Reload Keyboard Shortcuts**. The bundled shortcuts open the editor with ⌘⌥E and the checklist with ⌘⌥K. Bind an extension by its manifest ID and command ID:

```json
{"cmd+alt+e":{"extension":"lith.editor","command":"editor.open"}}
```

Use modifiers in the order `cmd`, `ctrl`, `alt`, `shift`, followed by a lowercase key. A binding requires Command, Control, or Option. The optional `argument` field carries JSON to the command. Bindings run in the main workspace window. Unmatched keys continue through normal AppKit routing.

### Managing packages

Use the command palette to enable or disable a package by ID. Install Extension also updates an installed package with the same ID. Lith validates a staged copy before swapping directories. The **Move to Trash** action removes a user-installed package. Extension state survives disable, update, and removal. Bundled packages can be disabled and receive updates with the app.

### Background tasks

Declare `tasks.run` to launch processes. This capability grants execution with the user's permissions. Pass an absolute executable and an argument array to `await lith.tasks.start(executable, args)`. The returned ID belongs to the worker. The task runs in the invoking workspace and can outlive individual extension commands. Call `await lith.tasks.status(id)` to consume combined stdout and stderr in base64 chunks of up to 32 KiB. Poll through the final `exited` status to collect the exit code. A full output pipe applies backpressure until the consumer reads again. Up to 32 uncollected tasks may belong to a worker.

`await lith.tasks.cancel(id)` closes the task supervisor's control pipe. Worker exit, including forced termination, also closes that pipe. The supervisor terminates the task's process group where available. A process deliberately detached from that group has a separate lifetime.

### Workspace and pane lifecycle

In this API, "workspace" means the active Lith project: a folder and its canvas. It is not a sidebar workspace, which owns a set of projects. `workspace.current()` also carries the project's stable `id`.

Use `lith.workspace.onDidChange(listener)` for initial activation and active-workspace switches. Each callback receives the previous and current snapshots. Use `lith.panes.onDidChange(listener)` for opened, renamed, and closed panes within the active workspace. Both registrations return a disposable. Busy workers receive the latest snapshot when available, so intermediate transitions may coalesce.

## Composing tools on the canvas

Each call to `lith.panels.html` with a distinct ID creates an independently movable, resizable and closable Lith pane. Native and HTML panel declarations accept initial canvas bounds and a theme color token for the title bar.

```ts
lith.panels.html({
  id: 'response', title: 'Response model', path: 'response.html',
  bounds: {x: 412, y: 20, width: 350, height: 160}, headerColor: 'resultSurface'
});
```

Bounds apply on creation. Opening a positioned pane again preserves its current position and size. From an extension command, call `lith.panels.update('response', data)` to deliver JSON to an open HTML pane of that extension in the originating workspace. The page listens for `lith-panel-update` and reads `event.detail`. Have the page load its initial model through a command as well, so restored panes and panes coming into view can catch up. Sending an update to a closed pane leaves it closed.

Theme files can supply named colors in `colors` and numeric `metrics.paneCornerRadius` (0–24 points) and `metrics.paneBorderWidth` (0–4 points). HTML panes receive named colors as CSS variables. Basalt defines matching surfaces for routes, models, templates, previews and results.

## Project benchmarks and Flask

**Lab: Benchmark project commands** opens command configuration, sample timings and stdout panes. Save a workspace-root `lith.bench.json` with named argument arrays, for example:

```json
{"cases":{"current":["./build/current","fixtures/large.json"],"candidate":["./build/candidate","fixtures/large.json"]},"warmup":2,"runs":12,"timeoutSeconds":60}
```

Commands run with the workspace as their working directory. Supply an absolute path, a workspace-relative executable, or a program on the app’s PATH. Each sample measures elapsed process time, including startup. To measure an inner loop, run the language's benchmark harness as a case and inspect its stdout. Lith shows individual samples, the median and a 2 KiB output excerpt. Output comparisons hash the full stdout byte stream. Nonzero exits surface stderr.

**Lab: Flask project** uses `lith.flask.json`, for example `{"python":".venv/bin/python","app":"myapp:create_app"}`. The interpreter must have the project's Flask dependencies installed. Flask CLI discovery also works with an empty app value. Discover routes, choose a rule, fill any path parameters and send the request. The request JSON supports method, path (including query string), headers, JSON or form data, and content type. Each request loads the app anew and uses its test client. The request executes the application's normal handlers against its configured services and database. Source panes show the workspace files used by the request, with revision-checked saves. Resend to see the saved code run. The response pane shows status, headers and up to 96 KiB of body. HTML previews disable scripts and external resources.

For a parameterized route, add an example with a concrete path. An array exposes multiple choices under **Examples** in the URL map. Clicking the rule runs its first concrete GET example.

```json
{"examples":{"GET /lab/<mode>":[{"path":"/lab/routes"},{"path":"/lab/query"},{"path":"/lab/benchmark"}]}}
```
