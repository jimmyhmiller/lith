# Themes

Use **Lith → Settings… (⌘,)**, or the theme switcher (**Themes: Open theme switcher** in the command palette), to choose any installed theme. Lith bundles Native Light, Native Dark, Basalt, Linen, Midnight, Light Table, Phosphor, Broadsheet, Synthwave, Ember, Glacier, Brutalist, Moss and Sakura. New installations start with Native Light. **File → Load Theme…** opens a custom JSON file.

Lith watches the selected theme and every theme it extends. Each edit is validated as a whole. If an edit is invalid, the last valid theme stays active, and the sidebar status line says what is wrong (hover it for the full message).

## A minimal theme

The shortest useful theme extends another one and changes what it needs:

```json
{
  "extends": "native-dark",
  "id": "Dusk",
  "colors": { "accent": "#FF8A65", "selection": "#FF8A6540" },
  "metrics": { "paneCornerRadius": 4, "sidebarWidth": 260 },
  "fonts": { "terminal": { "family": "Menlo" } }
}
```

## Inheritance: `extends`

`extends` names a base theme file. Lith adds `.json` if the name has no extension, then looks:

1. beside the theme that extends it, or at that path when it is absolute or starts with `~`;
2. then, for a bare name such as `"native-dark"`, among the bundled themes.

The theme is merged over its base: its keys win, and objects (`colors`, `metrics`, `fonts`, `terminal`) merge key by key. Arrays such as `terminalPalette` are replaced whole. A base may extend another base, up to 8 deep. A loop or a missing base rejects the theme. Only the merged result has to be complete.

## Reference

Unknown keys are rejected, so typos are caught. The exception is keys beginning with `$`, which are ignored; use them for `$schema` or `$comment`.

| Key | Value |
| --- | --- |
| `id` | Display name. Required. |
| `appearance` | `"dark"` or `"light"`, the native macOS control appearance. Required. |
| `fontSize` | 11–24. Terminal text, and the body text of extension panels and HTML. Required. |
| `colors` | Named colors, below. |
| `terminalPalette` | The 16 ANSI colors in order, each `#RRGGBB`. Required. |
| `metrics` | Sizes, below. Optional. |
| `fonts` | Font families and the UI text size, below. Optional. |
| `terminal` | Terminal options, below. Optional. |

### Colors

A color is `#RRGGBB` or `#RRGGBBAA`. Alpha blends with whatever is drawn beneath, inside the window. The window itself stays opaque. Terminal colors and the palette must be opaque, because Ghostty does not take alpha.

| Color | Used for | If omitted |
| --- | --- | --- |
| `canvas` | Canvas background | required |
| `sidebar` | Sidebar and project list | required |
| `surface` | Pane bodies, native panels | required |
| `text` | Primary text and icons | required |
| `muted` | Secondary text and icons | required |
| `accent` | Selected-row bar, terminal image-pick outline | required |
| `border` | Pane borders, panel separators | required |
| `terminalBackground`, `terminalForeground`, `terminalCursor`, `terminalSelection` | Ghostty | required |
| `toolbar` | The title bar strip above the canvas | `sidebar` |
| `paneHeader` | Pane title bars | `sidebar` |
| `paneHeaderActive` | Focused pane's title bar | `paneHeader` blended 16% toward `text` |
| `selection` | Selected sidebar row, group badges | `border` |
| `groupOutline` | Pane group outline | `accent` |
| `groupFill` | Pane group background | `accent` at 8% alpha |
| `canvasShadow` | Shading at the canvas origin edges | black |

Any other name is allowed and must be a valid color. Extensions use such names. For example, the Lab reads `syntaxKeyword` and `routeSurface`, and a tool pane's `headerColor` can name any color here.

### Metrics

Sizes are in points. A missing metric takes its default; a value outside the range rejects the theme.

| Metric | Default | Range | Controls |
| --- | --- | --- | --- |
| `sidebarWidth` | 220 | 160–420 | Sidebar width |
| `sidebarRowHeight` | 28 | 20–48 | Project row height |
| `sidebarSelectionRadius` | 5 | 0–14 | Selected-row corner radius |
| `paneHeaderHeight` | 36 | 24–56 | Pane title bar height |
| `paneCornerRadius` | 10 | 0–24 | Pane corner radius |
| `paneBorderWidth` | 1 | 0–4 | Pane border width |
| `groupOutlineRadius` | 14 | 0–40 | Group outline corner radius |
| `groupOutlineWidth` | 2 | 0–8 | Group outline width |
| `groupBadgeRadius` | 6 | 0–12 | Group badge corner radius |
| `floatingToolChrome` | 0 | 0–1 | 1 gives tool panes with a `headerColor` a slim 18-point bar |

### Fonts

```json
"fonts": {
  "ui": { "family": "Avenir Next", "size": 13 },
  "terminal": { "family": "JetBrains Mono" }
}
```

- `ui.family`: the family for sidebar, pane titles, labels and native panels. The default is the system font.
- `ui.size`: 11–16, default 13. Every UI text size scales with it; for example, 14 makes all UI text 14/13 as large. Panel body text uses `fontSize` instead.
- `terminal.family`: the terminal font, passed to Ghostty. Terminal size is `fontSize`.

A family must be installed; Font Book shows family names. JetBrains Mono is always available to terminals, because Ghostty bundles it.

### Terminal

```json
"terminal": { "cursorStyle": "bar", "paddingX": 16, "paddingY": 12 }
```

- `cursorStyle`: `block`, `bar`, `underline`, or `block_hollow`.
- `paddingX` and `paddingY`: 0–64 points.

## Extensions

Extensions read the merged theme with `lith.theme.current()`, which carries only what the theme sets. The defaults are in the tables above. Native declarative controls are themed automatically.

HTML that uses `sdk/web.js` gets these CSS variables:

- `--lith-<color>` for every color;
- `--lith-<metric>` for every metric the theme sets, in `px`, with defaults supplied by the caller, as in `var(--lith-paneCornerRadius, 10px)`;
- `--lith-font-ui` and `--lith-font-mono`, the themed families with system fallbacks.

The root font size is `fontSize`. A theme queued while a command runs is delivered when the worker becomes idle.

Standard macOS control shapes, menus and the title bar remain native. Remote websites keep their own styles.
