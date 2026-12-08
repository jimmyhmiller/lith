# Lith

A native macOS canvas workspace for Ghostty terminals, WebKit pages, and TypeScript tools. The application, terminal service, extension worker, and CLI are written in Coil. No Swift shim, Electron runtime, or Coil extension compilation is required.

## Run

Open `build/Lith.app`. To build locally:

```sh
npm ci
python3 scripts/build.py
python3 scripts/launch.py
```

The build requires the Coil compiler, Xcode command-line tools, and the pinned Ghostty toolchain described in `scripts/ghostty`. Node is a build dependency only. The bundle contains its native helpers, terminal resources, and compiled extensions. It runs independently of this checkout.

## Use

Open a folder to make a project and start a terminal there. Each project is a folder with its own canvas. Run your normal development command and use **+ Web** to open its local URL. Drag pane headers to arrange tools; resize at the bottom right. Empty-space dragging pans the canvas. Top and left edge shadows deepen as you move away from the origin, pointing back toward it. Scroll and pinch gestures that start on the canvas keep controlling it when the pointer crosses a pane, including scroll momentum. Content keeps its normal scrolling and input behavior. **Overview** fits the project; **1:1** restores readable scale. **⌘-scroll** pans from anywhere, including inside panes. Header dragging snaps to an 8-point grid and moves named groups together; hold Option for free movement of one pane. Canvas zoom preserves web layout width; pane resizing changes it.

- **⌘T:** new terminal. **⌘L:** open web page. **⌘O:** new project from a folder.
- **⌘⇧N:** new workspace. **⌘⇧] / ⌘⇧[:** next / previous workspace.
- **⌘P:** searchable pane picker. **⌘K:** searchable app and extension commands, or ask an agent.
- **⌘⇧T:** start or stop dictation. **⌘⇧K:** say a command, or say what you want an agent to do.
- **⌘⇧0** or **⌘0:** actual size. **⌘F:** find in the focused web pane.
- **⌘W:** close a pane. **⌘Q:** quit while keeping terminal sessions running.
- **⌃⌘S:** toggle the sidebar (View menu). Pane ellipsis menus provide focus, rename, group, and close actions.
- The Keyboard Shortcuts pane can be moved or closed. Restore it with **Show Keyboard Shortcuts Pane** in the command palette. Its shortcuts include **⌘-scroll** pan, **⌘+ / ⌘−** zoom, **⌘⇧0** actual size, **⌘K** commands.
- Lith → Settings (⌘,): the bundled themes and custom themes. The File menu also provides extension installation and layout commands.

Terminal sessions survive GUI exits. Closing a terminal explicitly stops its process. A reboot cannot preserve a running local process. Web pages restore their URL, not arbitrary unsaved forms or JavaScript state. Native extension storage survives restarts.

## Extensions and themes

[Extension authoring](docs/extensions.md) describes native TypeScript panels and optional packaged HTML. Users install compiled folders through **File → Install Extension**; they need neither Node nor Coil. Commands run in separate JavaScriptCore workers with bounded queues and a three-second execution deadline.

[Themes](docs/themes.md) cover colors (with optional alpha), terminal palettes and options, UI and terminal fonts, and sizes such as sidebar width, row and header heights, and corner radii. A theme can `extends` another and override only what it changes. Theme JSON lives in `~/Library/Application Support/Lith/themes` and reloads when it or a theme it extends is edited; an invalid edit is reported in the sidebar status line. Remote websites retain their own styling. Owned HTML panels receive live CSS variables.

## Automation

The Coil CLI is `build/lith`, or `Lith.app/Contents/MacOS/lith-cli` in the bundle:

```sh
build/lith list
build/lith terminal
build/lith web http://localhost:3000
build/lith reveal PANE_UUID
build/lith overview
build/lith invoke lith.essentials notes.open
build/lith ask make a plugin that shows a pomodoro timer
build/lith ask --agent codex explain this project
seq 20 | build/lith pipe lith.charts --title Numbers   # send a command's output to an extension
```

Results are JSON. `lith invoke` waits for the command and prints its result, or its error. The local control socket accepts only the same user, has a private parent directory, bounds messages, and expires incomplete connections. It is separate from web-panel bridges.

## Data and recovery

Layout, extension state, themes, and installed extensions live under `~/Library/Application Support/Lith`. Terminal services use `~/.lith/sessions`. `layout.json` is atomically replaced; `layout.previous.json` contains the prior snapshot.

Opening Lith always ends with a Lith on screen:

- **Lith is already open.** If it is the same build, its window comes to the front. If it is another build, has no window (it outlived the login session it was opened in), or doesn't answer within 12 seconds, it is made to quit and the new one takes its place. Terminals keep running, and unsaved editor drafts are kept.
- **The layout is damaged.** The file is renamed to `layout.damaged-<time>.json`, and the previous snapshot opens. If that is damaged too, it is also set aside, and everything that can still be read in either is opened.

`coil run` starts terminals from a copy of `build/lith-session` in `~/.lith/sessions/service`. macOS guards `~/Documents`, and a program there that has just been rebuilt can't start until you have answered its question.

`LITH_DATA_DIR` and `LITH_SESSION_DIR` provide isolated roots for testing. They must be absolute paths. The data-root path must be short enough for a Unix socket.

## Verification and readiness

```sh
coil test
npm run test:sdk
python3 -m unittest discover -s tests -p session_test.py -v
python3 scripts/verify.py
```

The native integration runner exercises the packaged app in an isolated directory, writes results and a WebKit PNG under `build/validation`, and stops only its own test terminal services. See [validation and known limits](docs/validation.md).

This is an implemented development build, not a notarized public release. Public distribution still requires notarization, supported-macOS testing, broader input/accessibility coverage, and external usability testing. Project notes and the original product plan are in the `lith` and `lith-plan` pads.

### Command palette

Press **⌘⇧P** (or **⌘K**) for actions, **⌘P** for panes. Type a name or abbreviation, use ↑/↓ to select, and Return to execute. Escape dismisses. Exact/prefix matches rank first; built-in and TypeScript extension commands share the palette. The search panel follows the active theme.

### Dictation

Press **⌘⇧T** and talk. Words appear underlined where you are typing, in a terminal, a text field or a web page, and settle when you pause. Dictation follows the keyboard to another pane. With nothing to type into, the words go to the command palette.

Return does not end it. Lith waits for the words you have said, sends them with the Return, and keeps listening. Press **⌘⇧T** again or Escape to stop. The microphone is closed while Lith is in the background and opens again when you come back.

Speech is turned into text on this Mac by Phonon. Lith uses its own copy in `~/.lith`, or Jim's in `~/.jim-coil` if that is there, and offers to install one if neither is. macOS asks for the microphone the first time.

### Asking an agent

Type or say something in the command palette that isn't a command, and Return hands it to an agent, in the current project's folder. A card floats over the top of the canvas, in the window, where you watch it work: what it says, and each command it runs and file it changes. No terminal is opened; the agent runs out of sight. The agent is told where Lith's guide is, so "make a plugin that shows my open pull requests" works. It makes plugins in `~/.lith/plugins` and installs them in the running Lith.

When the agent wants to do something its own settings don't already allow, the card asks you, with **Allow**, **Allow in This Conversation** and **Don't Allow**. Type instead to turn it down and say what to do. Questions it asks come with their answers as buttons. Type or dictate a reply at the foot of the card at any time; Return sends it. **⌘.** stops the agent.

Escape, the shrink button or a click elsewhere on the canvas tucks the card away into a small chat in the bottom right corner, and the agent carries on. The chat says whether it is working, needs you or is done, shows the latest thing it said or asked, and has a field to reply from. Click it to open the card again; its × puts it away. Something new to answer brings it back. Each conversation is also in the palette as **Conversation: …**.

Lith knows Claude, Codex, Gemini and OpenCode. It offers the ones that are installed and picks the one you have used most in the last 30 days, as far as their history files show. Choose another in **Settings (⌘,)**. To add your own, or change how one is started, use **Preferences: Add an agent** in the palette, which opens `agents.json` with the instructions in it.

### Console

**⌃`** opens a drawer at the foot of the window, below the canvas, like Sublime Text's console or a browser's developer tools. Clicking the status line at the foot of the sidebar opens it too. Its tabs:

- **Messages:** everything Lith has said in the status line, in full, with the time.
- **Extensions:** what extensions and their pages printed, and their errors with the file and line.

A tab's title counts the errors you haven't seen yet. Drag the top edge to make the drawer taller. **Clear** empties the tab. The console keeps the last 2,000 entries of each tab while Lith runs.

### Pinned widgets and inline actions

Right-click a pane header and choose **Pin as background widget**. The header, border, controls, and browser navigation chrome disappear; the live content stays behind ordinary panes. Right-click anywhere on the widget and choose **Unpin widget** to restore its chrome for moving/resizing. Pins restore after restarting.

Rename, group, web address, find and theme-path inputs live in the input bar at the top of the canvas. Return applies; Escape cancels. Group input offers existing groups and accepts new names.

### Projects and workspaces

The sidebar lists projects, not panes. A project is a folder with its own canvas of panes. Clicking a project swaps the canvas to it, and the panes of other projects keep running. Create one with **Workspace → New Project… (⌘O)**, the folder button at the bottom of the sidebar, or the command palette. The native macOS folder chooser can select or create a directory. Drag projects to reorder them. Right-click a project to rename it, hide it in its workspace, or remove it. Removing a project closes its panes and stops its terminals, after a confirmation. The folder on disk is not touched.

A workspace owns its projects: each project belongs to exactly one workspace, and a workspace lists only its own. A new project joins the current workspace. A new workspace starts with no projects; its canvas offers **New Project…**. The sidebar header shows the current workspace's name. Click it to open the workspace menu: every workspace (the current one checked), **New Workspace (⌘⇧N)**, **Rename Workspace**, **Delete Workspace**, and **Show Hidden Projects**. Deleting a workspace removes its projects, closing their panes and stopping their terminals, after a confirmation; folders on disk are not touched. A workspace can hide some of its projects; the eye button at the bottom of the sidebar shows them when there are any. Hidden projects appear dimmed while shown. Opening a project from another workspace (from the command palette, for example) switches to that workspace. **⌘⇧] / ⌘⇧[** cycles workspaces.

Double-click a project or a pane title on the canvas to edit it in place; rename the workspace from its menu. Return saves, Escape cancels. **Pane: Rename** in the command palette renames the focused pane, including pinned widgets.

### Extension apps

Use the command palette to open **Editor: Open workspace editor** or **Checklist: Open workspace tasks**. The CodeMirror editor browses project files, preserves per-file drafts, saves with disk-change detection, and can open a project terminal. The checklist demonstrates native checkboxes, selection menus, progress, and persisted workspace state. Both use the public TypeScript SDK. See [Extension authoring](docs/extensions.md) for the async request/reply, scoped filesystem, and native UI APIs.
