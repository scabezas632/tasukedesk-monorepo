---
name: Tasuke Desk admin panel
description: The agent workspace of Tasuke Desk, built as a triage desk where priority and waiting time are read before anything else.
colors:
  rail: "#1e3a8a"
  rail-ink: "#ffffff"
  rail-muted: "#c7d2fe"
  rail-hover: "rgb(255 255 255 / 0.12)"
  rail-current: "rgb(255 255 255 / 0.2)"
  rail-divider: "rgb(255 255 255 / 0.25)"
  rail-edge: "rgb(255 255 255 / 0.35)"
  focus-on-rail: "#ffffff"
  ground: "#edf1f7"
  surface: "#ffffff"
  surface-sunken: "#f5f7fb"
  selected: "#e6edf9"
  scrim: "rgb(17 24 39 / 0.5)"
  line: "#d5dce8"
  line-strong: "#76839a"
  ink: "#111827"
  ink-muted: "#4b5563"
  action: "#1e3a8a"
  action-hover: "#172e6e"
  action-ink: "#ffffff"
  focus: "#1e3a8a"
  triage-urgent: "#d92d20"
  triage-urgent-ink: "#ffffff"
  triage-high: "#ff7d61"
  triage-high-ink: "#111827"
  triage-normal: "#fbbf24"
  triage-normal-ink: "#111827"
  triage-low: "#3b82f6"
  triage-low-ink: "#111827"
  note-bg: "#efeae3"
  note-line: "#7a6e60"
  note-ink: "#111827"
  note-text: "#3f362c"
  hatch-ink: "rgb(17 24 39 / 0.16)"
  blocked-bg: "#f3f4f6"
typography:
  headline:
    fontFamily: "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
  title:
    fontFamily: "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.5
  label-caps:
    fontFamily: "'Public Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    letterSpacing: "0.04em"
  band-code:
    fontFamily: "'Barlow Condensed', 'Arial Narrow', sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "0.04em"
    fontFeature: "tnum, lnum"
  band-wait:
    fontFamily: "'Barlow Condensed', 'Arial Narrow', sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 500
    lineHeight: 1.05
    letterSpacing: "0.04em"
    fontFeature: "tnum, lnum"
rounded:
  sm: "4px"
  md: "6px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "32px"
  space-7: "48px"
components:
  button-action:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "44px"
  button-action-hover:
    backgroundColor: "{colors.action-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.action}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-sunken}"
  button-quiet:
    textColor: "{colors.action}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "44px"
  button-link:
    textColor: "{colors.action}"
    padding: "8px 0"
    height: "44px"
  button-icon:
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.md}"
    width: "44px"
    height: "44px"
  button-rail:
    textColor: "{colors.rail-ink}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "44px"
  button-rail-hover:
    backgroundColor: "{colors.rail-hover}"
  button-blocked:
    backgroundColor: "{colors.blocked-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "44px"
  select-compact:
    backgroundColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "34px"
  chip:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 8px"
    height: "28px"
  tab-selected:
    textColor: "{colors.action}"
    height: "44px"
    padding: "8px 16px"
  dialog:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    width: "min(32rem, calc(100vw - 2rem))"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.action-ink}"
    rounded: "{rounded.md}"
  band-urgent:
    backgroundColor: "{colors.triage-urgent}"
    textColor: "{colors.triage-urgent-ink}"
    width: "64px"
  band-high:
    backgroundColor: "{colors.triage-high}"
    textColor: "{colors.triage-high-ink}"
    width: "64px"
  band-normal:
    backgroundColor: "{colors.triage-normal}"
    textColor: "{colors.triage-normal-ink}"
    width: "64px"
  band-low:
    backgroundColor: "{colors.triage-low}"
    textColor: "{colors.triage-low-ink}"
    width: "64px"
  internal-note:
    backgroundColor: "{colors.note-bg}"
    textColor: "{colors.note-ink}"
    rounded: "{rounded.sm}"
  discard-stamp:
    backgroundColor: "{colors.blocked-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
  inbox-row-selected:
    backgroundColor: "{colors.selected}"
---

# Design System: Tasuke Desk admin panel

Recorded from the shipped build (main at `2244492`, finish review verdict "ship"). The normative source of every value is `app/assets/css/tokens.css`; this file describes it and must follow it, never the reverse.

## Overview

**Creative North Star: "Mesa de triage"**

The panel reads like an emergency triage desk (wristband, referral slip, waiting board), in Operate mode (direction seed `ecdf1777`). Every ticket wears its priority and waiting time as a band at its leading edge, so urgency is scanned before anything is read. It refuses the category default of a grey list with pastel status pills, where priority is one more column.

The world is a committed navy rail as the shell, a cool tinted ground, white work surfaces and graphite ink. Saturated color is rationed: the four-step triage scale exists only for priority, and navy outside the rail means "this can be pressed". Density is that of an all-day work tool: tables with 8 px / 12 px cell padding, a 15 px body, and no decorative motion. Private content and refusals are told apart by pattern and words, never by color alone. Triage is a grammar here, not a hospital costume: no medical iconography.

**Key Characteristics:**
- A 64 px triage band (code + wait) at the leading edge of every inbox row and of the ticket header; the only saturated color in a row.
- A 208 px navy rail on desktop; a navy top bar with a drawer below 64rem.
- Flat white surfaces on a cool ground, divided by 1 px lines; one shadow, only for what floats.
- A hatch plus words for every refused, blocked, absent or erroneous state.
- Public Sans for the interface; Barlow Condensed caps with tabular figures only for band codes, times and the discard stamp.

## Colors

A cool, near-neutral field carrying one committed navy and a priority-only scale of four saturated steps.

### Primary
- **Rail Navy / Action Navy** (#1e3a8a): the shell (`rail`) and, as `action`, the fill or ink of everything pressable: the main button, secondary and quiet button text and borders, links, the selected tab, the selected row's outline, the focus ring, `accent-color`, the caret and text selection. Hover deepens to **Pressed Navy** (#172e6e).

### Secondary (triage scale, priority only)
- **Urgent Red** (#d92d20, white ink, 4.83:1): URG band.
- **Coral** (#ff7d61, graphite ink): ALTA band.
- **Amber** (#fbbf24, graphite ink): NORM band.
- **Signal Blue** (#3b82f6, graphite ink): BAJA band.

### Tertiary (internal notes)
- **Warm Note Grey** (#efeae3) with **Note Line** (#7a6e60) for its dashed border and hatched edge, **Note Text** (#3f362c, 8.6:1) for author and time. A warm neutral on purpose: it differs from public messages by tone, pattern and the label "does not reach the customer", and is never a triage color.

### Neutral
- **Cool Ground** (#edf1f7): the page behind the work surfaces.
- **Surface White** (#ffffff): tables, detail pane, dialogs, inputs.
- **Sunken** (#f5f7fb): hover of rows and quiet controls, table headers, the open toggletip.
- **Selected** (#e6edf9): the selected inbox row, together with a 2 px inset action-navy outline.
- **Line** (#d5dce8): dividers and surface borders. **Line Strong** (#76839a, 3.9:1 on white): the edge of every control.
- **Graphite Ink** (#111827) and **Muted Ink** (#4b5563, 7.6:1 on white): text. Graphite is also the toast surface.
- **Blocked** (#f3f4f6) under the **hatch** (`--hatch`: 135° lines of `hatch-ink` every 6 px): blocked, refused and error states.
- **Scrim** (graphite at 50%): behind dialogs and the drawer.
- **Rail inks**: white text, **Rail Muted** (#c7d2fe, 7.6:1 on the rail) for secondary text; white overlays at 12% (hover), 20% (current page), 25% (divider), 35% (control edge); a white focus ring on the rail, where the navy ring would vanish.

### Named Rules
**The Triage-Only Rule.** The four triage colors mark priority and nothing else: never a button, a status, a chart series or an ornament. They appear only in the triage band.

**The Pressable Navy Rule.** Outside the rail, navy means "press me". Nothing non-interactive is drawn in action navy.

**The One Palette Rule.** A color is a token written once in `app/assets/css/tokens.css`. `pnpm --filter admin lint` runs `scripts/check-color-literals.mjs` (rule in `shared/color-literals.ts`), which fails on any hex or color function in a component `<style>` or stylesheet under `app/` other than tokens.css. A new color is a new token, not a literal.

## Typography

**UI Font:** Public Sans (fallback system-ui, -apple-system, Segoe UI, sans-serif), weights 400 / 600 / 700, self-hosted via @fontsource (latin subset).
**Band Font:** Barlow Condensed (fallback Arial Narrow, sans-serif), weights 500 / 700, self-hosted via @fontsource.

**Character:** a sober, legible government-grade sans for reading all day, against a condensed, wristband-like face that is only ever a code or a time.

### Hierarchy
- **Headline** (600, 1.25rem / 20 px, 1.25): page titles (`h1`), balanced wrapping.
- **Title** (600, 1.0625rem / 17 px, 1.25): section and dialog titles (`h2`), state titles.
- **Body** (400, 0.9375rem / 15 px, 1.5): everything else; tabular figures on the whole body. Message and note bodies cap at 70ch.
- **Label** (600, 0.8125rem / 13 px): field labels, hints, chips, toggletip text, compact selects.
- **Label caps** (700, 0.75rem / 12 px, 0.04em, uppercase): functional term labels only: table headers, `dt` facts in the ticket header and identity panel, rail section headings, message visibility and the note's notice.
- **Band code** (Barlow Condensed 700, 1.25rem, uppercase, 0.04em, tabular lining figures) and **band wait** (500, 0.9375rem).
- **Stamp mark** (Barlow Condensed 700, 1.0625rem, uppercase, 0.08em): the word on the discard stamp.

### Named Rules
**The Band Face Rule.** Barlow Condensed is for the band and the discard stamp only. Headings and body stay in Public Sans.

## Layout

A 4 px rhythm (`space-1` 4 px to `space-7` 48 px). Fixed layout widths: the rail 13rem (208 px), the detail pane 28.75rem (460 px), the band 4rem (64 px), the tap target `--tap` 2.75rem (44 px).

- **≥ 80rem (1280 px):** rail, inbox table, and the detail pane beside it (sticky, 1 px line on its leading edge).
- **< 80rem:** an open ticket replaces the list, with "Volver a la bandeja" and previous / next.
- **< 64rem (1024 px):** the rail becomes a navy top bar with a drawer over a scrim.
- **< 48rem (768 px):** configuration tables (`.cfg-table`) reflow into labelled blocks, each cell prefixed by its column name in label caps; table actions align to the start; filter controls take the full row.
- **≥ 48rem:** quiet actions inside dense configuration tables shrink to 32 px high (still above the 24 px floor).

The inbox row puts status under the ticket number and topic under the contact (see Adaptations). Configuration tables use `table-layout: fixed` so columns keep their place across a screen. The shipped build is verified at 390 px (phone screenshots) and 320 px (`inbox-320`, `detail-320`), where content reflows without horizontal scrolling of the page; a wide table scrolls inside its own container.

Motion: `--ease` cubic-bezier(0.22, 1, 0.36, 1); 150 ms (`motion-quick`) for button background and the band's in-place repaint when priority changes; 180 ms (`motion-pane`) for pane and toast opacity / 8 px translate. Nothing animates for attention. `prefers-reduced-motion: reduce` removes all transitions and animations globally.

## Elevation & Depth

Flat by default. Depth comes from tonal layers (ground, white surface, sunken) and 1 px lines; rows and cards carry no shadow.

### Shadow Vocabulary
- **Pop** (`box-shadow: 0 12px 28px rgb(17 24 39 / 0.2), 0 2px 6px rgb(17 24 39 / 0.12)`): only for layers above the page: the dialog, the floating menu panel, the product switcher, toasts.

### Named Rules
**The Pop-Only Rule.** One shadow exists, and only what floats over the page wears it. Selection is an inset outline, not a lift.

## Shapes

Two radii: 4 px (`sm`) for small things (chips, tags, the note, the stamp, chip actions) and 6 px (`md`) for controls and containers (buttons, fields, dialogs, tables, menus, toasts, error states). The triage band is square: it is an edge, not a pill. Borders carry meaning: solid 1 px is structure; **dashed** means a refusal or private content (blocked buttons, error states, the conflict panel, the internal note); **double 2 px** is the discard stamp. Patterned edges mark difference without color: the note's hatched 12 px leading strip, and the 6 px striped leading edge of a changed row in the workflow grid.

## Components

Every component below lives in `app/components/ui/` (or the named domain folder) and has a section in the dev-only catalog at `/_design`.

### Buttons (`UiButton`)
- **Shape:** gently rounded (6 px), min height 44 px, padding 8 px 16 px, weight 600, label and optional reason stacked.
- **action** (default): navy fill, white text; hover Pressed Navy. The one look for the main move of a view.
- **secondary:** white with navy border and text; hover sunken. Workflow transitions ("En progreso") and parallel moves.
- **quiet:** transparent, navy text. Low-emphasis moves; the default look of a `UiMenu` trigger.
- **link:** no inline padding, underlined at 0.2em offset, 2 px underline on hover; at least 24 px wide (WCAG 2.5.8). A move that sits in running text or facts ("Cambiar empresa").
- **icon:** 44 × 44, muted ink, darkens with sunken background on hover; must have an `aria-label`.
- **rail:** full-width, white on navy, left-aligned, 12% white hover; the rail's own focus ring.
- **blocked** (modifier): a move the API refused with a reason: hatch over Blocked, dashed Line Strong border, `aria-disabled`, the reason printed under the label in 12 px. Not pressable.
- **disabled / busy:** 60% opacity; busy sets `aria-busy` and the progress cursor.

### Chips (`UiChip`)
- **Style:** a list item (inside a `<ul>`), sunken fill, 1 px Line border, 4 px radius, 28 px high, 13 px text.
- **Actions:** optional edit then remove buttons (28 × 28, muted ink, Line on hover), each named for what it does to this chip (`removeLabel`), never a bare cross.

### Inputs / Fields (`UiInput`, `UiSelect`, `UiCheckbox`)
- **Style:** label above in Label weight; control white, 1 px Line Strong border, 6 px radius, 44 px min height, padding 8 px 12 px. `multiline` gives a vertically resizable textarea.
- **Error:** 2 px border plus the hatch behind the text, and a sentence tied by `aria-describedby`; never color alone. Hints in muted ink.
- **Compact select:** 34 px, 13 px text, for filter bars; `hideLabel` keeps the label for screen readers only.
- **Checkbox:** native, 20 px box, 44 px row, navy via `accent-color`.

### Field help (`UiFieldHelp`)
A toggletip beside a field label: a 44 px info button in navy that opens on press (click, tap, Enter, Space), never on hover (WCAG 1.4.13), closes on Escape or an outside press. The text renders in a live region on its own row under the label (sunken, Line Strong border), pushing the control down, so it is never clipped by a dialog or off a phone screen.

### Menu (`UiMenu`)
A disclosure of "more actions" with a `UiButton` trigger (quiet by default). The panel opens in the page flow so a table cannot clip it; `floating` places it under the trigger with the Pop shadow. Arrows, Home and End move focus; Escape returns focus to the trigger; `v-model:open` keeps one menu open per screen.

### Dialog (`UiDialog`)
Native `<dialog>` (focus trap, Escape asks to close), up to 32rem wide, white, 1 px Line border, Pop shadow, scrim backdrop. Head with title and a 44 px close icon; body and footer at 16 px padding; footer actions right-aligned and wrapping.

### Tabs (`UiTabs`)
Automatic activation, arrows wrap, Home/End; 44 px tabs in muted ink; the selected tab turns navy with a 3 px navy underline. The list scrolls horizontally rather than wrapping.

### State (`UiState`)
Loading, empty and error in one voice, up to 36rem. Errors are a sentence chosen by the API error code (never the raw `title`/`detail`), on hatch over Blocked with a dashed border, `role="alert"`.

### Toasts (`UiToastRegion`)
Bottom-end stack. Success: graphite surface, white text, Pop shadow, `role="status"`. Error: hatch over white with a 2 px graphite border, `role="alert"`. 32 px dismiss button. Enter/leave with the pane motion.

### Icons (`UiIcon`) and sort headers (`UiSortHeader`)
Icons are drawn in-house on a 24 px grid with one 1.75 px round stroke in `currentColor`, default 20 px, decorative unless labelled. A sort header is a real button inside a `th` carrying `aria-sort`, with a chevron repeating the direction.

### Triage band (`TriageBand`, signature)
A 64 px wide, at least 52 px tall block at the leading edge of each inbox row and the full height of the ticket header: priority code (URG / ALTA / NORM / BAJA) over the time since the last message (11M, 3H, 1D). The visible text is `aria-hidden`; a sentence in `sr-only` says priority and wait. It is not a control and never animates for attention; a priority change repaints it in 150 ms.

### Internal note (`InternalNote`)
Warm Note Grey with a 1 px dashed Note Line border, a 12 px hatched leading strip, the label "Nota interna" and the notice "NO SALE AL CLIENTE" in label caps, author and time in Note Text. The only surface that draws private content. The note composer uses the same label and notice.

### Discard stamp (`DiscardStamp`)
A discarded ticket stays visible: Blocked fill, 2 px double graphite border, 4 px radius, the stamp word in Barlow Condensed caps, the reason, and the restore deadline (or that it expired).

### Workflow compare grid and conflict (`WorkflowGrid`, `WorkflowConflict`)
Two versions on one grid, one row per step in status order, so a step keeps its row and only what changed moves. A missing side is hatched and says so in words; a changed row gets a 6 px striped leading edge and heavier step names; an unchanged row says nothing. A publish conflict (409) shows theirs and the draft on that grid inside a dashed panel with a hatched head, a preview of the rebase, and two buttons: quiet "start over from theirs" and action "move the draft onto theirs".

### Configuration tables (`config.css`)
White table, 1 px Line border, 6 px radius, label-caps headers on sunken; state tags (`cfg-tag`) are words in an outlined 4 px box, archived ones hatched. Reflow on phones as described in Layout.

## Do's and Don'ts

### Do:
- **Do** take every color, size, space, radius, shadow and duration from `tokens.css` through `var(--…)`; add a token there when one is missing.
- **Do** reuse a `Ui*` component before writing a raw `<button>`, `<input>`, `<select>`, dialog, menu or chip.
- **Do** give every new `Ui*` component a catalog section: its id in `components/design/sections.ts`, its `design.sections.<id>` copy in both locales, and its section in `pages/_design.vue` (`test/design.spec.ts` lists the same ids).
- **Do** say every refused, blocked, absent or failed state with the hatch and a sentence, as `UiButton` blocked, `UiState` error, the input error and the workflow grid do.
- **Do** keep targets at 44 px (`--tap`); 32 px is allowed only for quiet actions in dense desktop tables, and nothing goes under 24 px.
- **Do** keep the 3 px focus ring with 2 px offset in action navy, and white on the rail.
- **Do** keep the panel usable at 320 px wide and complete from the keyboard.

### Don't:
- **Don't** write a hex or color function outside `app/assets/css/tokens.css`; the lint fails.
- **Don't** use a triage color for anything but priority: not a button, a status, a tag or an accent.
- **Don't** use action navy on anything that cannot be pressed (outside the rail shell).
- **Don't** tell states apart by color alone; private content, refusals and differences carry a pattern and words.
- **Don't** add shadows to rows, cards or panels that sit on the page; Pop is for floating layers only.
- **Don't** open help text on hover; use the `UiFieldHelp` toggletip.
- **Don't** use Barlow Condensed outside the band and the discard stamp, or add medical iconography.
- **Don't** animate anything for attention.

## Adaptations from the direction contract

Recorded in `.impeccable/surfaces/apps-admin.md`; each is a decision, not an omission.

- **No counts in the rail.** The API has no count endpoint, and counting the loaded page would be wrong after the first page. Revisit when the API exposes counts.
- **Status and topic sit under number and contact**, not in their own columns, so the subject/excerpt keeps two lines beside the 460 px detail pane.
- **Default inbox order is priority, then longest time since last activity** (`sort=triage`), a stand-in for SLA ordering until SLA exists (Phase 4).
- **No dark theme** in this build (office daylight, long desktop sessions).
