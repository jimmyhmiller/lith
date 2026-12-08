# Validation and remaining release gates

Local validation on this Mac uses the packaged app and isolated test directories. The reproducible runner is `python3 scripts/verify.py`; evidence is saved in `build/validation`.

## Passed

- Sixteen real native probe assertions: WKWebView navigation; Ghostty surface creation; JavaScriptCore command registration; stable web viewport at 0.5× and 2× canvas scale; retained input through transform and resize; viewport changes on pane resize; asynchronous native PNG snapshot; durable TypeScript state; native extension panel creation; focus sizing and restore; layout undo/redo; grouped movement.
- Restart/recovery integration: identical pane IDs and terminal service PID; restored extension state; packaged HTML action; exception isolation; three-second runaway worker termination; clean quit; previous snapshot.
- Opening Lith (`npm run test:startup`, in the background): a second launch of the same build, of another build, over a stuck one, over one with no windows, after a crash, and four at once; damaged, unreadable and empty layouts; a folder that can't be written.
- Eighteen standalone session-service tests, including detached shell survival, exact reconnect output/resize ordering, 64 MiB history bounding, backpressure, query responses without a renderer, and a full temporary disk. Tests never attach to original Jim sessions.
- Six SDK tests and fifteen Coil geometry/theme/validation and local socket tests.
- Native UI checks: text input, Unicode paste, text selection, native dropdown, searchable command filtering, native notes panel, live light/dark themes, preserved unsaved native input through theme change, JavaScript alert completion, and opening/cancelling the native file chooser.

## Memory observations

One observed GUI process used about 113 MiB RSS with a terminal, native notes, and two owned HTML panes loaded; the extension worker used about 11 MiB and the session service about 8 MiB. These are observations, not performance targets. WebKit content/GPU/networking services consume additional memory and are not included in those figures. Offscreen restored pages are created lazily; loaded pages retain their state. There is no continuous screenshot loop.

The reproducible larger idle workload (`python3 scripts/measure.py`) used **348.7 MiB summed RSS** for the GUI, workers, and 20 session services. Newly observed WebKit services added **210.0 MiB RSS**. The five pages were the local fixture, and three panels used native controls. RSS double-counts shared pages, and WebKit attribution is based on newly observed processes; these numbers are not unique physical-memory measurements or arbitrary-site budgets. Full process samples are in `build/validation/memory.json`.

## Explicit limits

- The app is locally signed, not notarized for public distribution. Fresh-Mac installation, minimum-supported-macOS compatibility, and update migration need release testing.
- IME composition/candidate placement, external-display scale changes, drag/drop, fullscreen media, VoiceOver, media permissions, download completion, and real login/provider compatibility need broader coverage. Native WebKit handles the platform mechanisms; that is not evidence that every workflow has passed.
- Browser panes share one persistent WebKit profile, separate from Safari. A workspace is not a cookie-isolation boundary. Website form/JavaScript state does not survive GUI relaunch. Pages already loaded are retained, rather than silently discarded when offscreen.
- Terminal processes do not survive a reboot. History is bounded; a trimmed replay is not an exact serialized rendering state for every terminal application.
- Extensions now support asynchronous SDK file operations, JSON command results, owned-HTML request/reply, scoped project files, richer native controls, terminal creation, and pane reveal. Storage remains extension-wide (bundled apps namespace by workspace directory). Workers support origin-scoped lifecycle subscriptions and supervised background processes. Configurable keyboard shortcuts dispatch registered commands. Package management includes staged updates, persistent enable/disable preferences, and removal to Trash.
- The idle 20-terminal/5-local-browser/3-native-extension workload completed. Sustained combined output, frame-time measurements, and external usability testing remain. No 60 Hz or universal memory ceiling is claimed.

The `lith` pad indexes the project plan and current implementation notes. Broader future work in the proposal is not presented as completed product validation.

## Platform expansion (headless validation)

21 Coil tests, 10 SDK/bridge tests, 4 CodeMirror DOM tests, and 8 real JavaScriptCore worker tests pass. Extension TypeScript checks pass. Worker tests cover Unicode files, revision conflicts, exclusive new-file creation, workspace containment including symlinked parents, missing capabilities, bounded/binary reads, draft restart, and workspace-specific checklist state. DOM tests cover editing/saving, file switching/drafts, retained buffers on conflict, and explicit conflict resolution. These tests do not open windows or activate Lith. New AppKit control appearance and full WKWebView integration still need a user-requested visual/native review.
