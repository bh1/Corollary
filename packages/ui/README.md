# @corollary/ui

The Corollary design system — the presentational UI kit extracted from the
Corollary desktop app. Pure, props-only React components plus the token layer
(light + dark themes) they render against.

## Components

| Component | Purpose |
| --- | --- |
| `KPI` | Headline metric tile with optional sub, color, trend arrow, progress bar. |
| `StatRow` / `Divider` | Label/value rows for compact summaries inside a card. |
| `FieldRow` | Editable form row (plain / `$` / `%` units) with error state. |
| `FieldInput` | The label-less input inside `FieldRow`. A number is selected on focus and after Enter; Escape cancels the edit. |
| `useNumberSelection` | The select-on-focus behaviour alone, for an input the kit doesn't render. |
| `ToggleRow` | Labeled on/off switch. |
| `Tooltip` / `TipIcon` | Hover/focus tooltip; `TipIcon` is the inline ⓘ trigger. `inField` takes it out of the Tab order when a control carries the tip itself. |
| `useFieldTip` | A field's tip, reached from the field: its description, and a box on F1 or Alt+Down that Escape hides. |

All components are presentational: they take a `value`/`label` and callbacks,
never the app's domain model. The app wraps them with adapters that bind its
store.

`commitOpenDrafts()` confirms every typed but unconfirmed `FieldInput` value. The host calls it when its window is about to go away.

## Styling

Import the stylesheet once at your app root:

```ts
import '@corollary/ui/styles.css'
```

It pulls in the token layer and every component rule via `@import`. It does not
bundle fonts: the host app loads Geist and Geist Mono (Corollary does it in
`src/main.tsx`), and without them the system stacks in `tokens.css` apply. Theme is selected by `html[data-theme="dark"|"light"]`; with no
attribute set, the dark theme applies.

The design language is a **CSS-variable token system** — style with
`var(--*)`, never bespoke classes:

- Surfaces: `--bg`, `--bg2`, `--bg3`, `--bg4`; borders `--border`, `--border2`, `--hairline`
- Text: `--text`, `--text2`, `--text3`
- Accent: `--accent`, `--accent2`, `--accent-bg`, `--accent-border`
- Semantic: `--green`, `--amber`, `--red` (each with `-bg` / `-border` variants); charts also use `--blue`, `--purple`
- Type family: `--font` (Geist), `--mono` (Geist Mono)
- Type scale: `--fs-2xs` … `--fs-6xl` (with `--fs-xs`/`--fs-sm`/`--fs-md`/`--fs-base`/`--fs-lg`/`--fs-xl` in the middle)
- Spacing scale: `--sp-1` … `--sp-7`
- Radii: `--r` (10px), `--rs` (6px)

Component color variants are applied via class suffix on `KPI`/`StatRow` —
`color="green" | "amber" | "red" | "accent"`.

## Build

```bash
npm run build      # ESM + UMD bundle → dist/, .d.ts emitted, styles.css extracted
```

The UMD build exposes the kit as the global `window.CorollaryUI`.
