---
name: Tasuke Desk admin panel
description: The help desk's working planner. Washi tape for priority, hanko seals for status, white surfaces on a calm canvas.
colors:
  rail: "#1e3a8a"
  rail-ink: "#ffffff"
  rail-muted: "#c7d2fe"
  rail-edge-current: "#ff7d61"
  action: "#1e3a8a"
  action-hover: "#172e6e"
  action-ink: "#ffffff"
  focus: "#1e3a8a"
  ground: "#f3f4f7"
  surface: "#ffffff"
  surface-sunken: "#f4f5f9"
  selected: "#e8eefb"
  line: "#e5e7eb"
  line-strong: "#76839a"
  ink: "#111827"
  ink-muted: "#4b5563"
  blocked-bg: "#f3f4f6"
  scrim: "rgb(17 24 39 / 0.5)"
  triage-urgent: "#c8391f"
  triage-urgent-ink: "#ffffff"
  triage-high: "#ffd1c6"
  triage-high-ink: "#7a1d0a"
  triage-normal: "#fde68a"
  triage-normal-ink: "#5a3a00"
  triage-low: "#c7ddfd"
  triage-low-ink: "#1e3a8a"
  seal-new: "#1d4fd8"
  seal-open: "#1e3a8a"
  seal-waiting: "#8a5a00"
  seal-hold: "#5b6472"
  seal-solved: "#bf3a2d"
  seal-closed: "#4a557a"
  note-bg: "#fff4cf"
  note-line: "#d9a514"
  note-text: "#4a3b12"
  note-tape: "#fbbf24"
typography:
  headline:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.25
  ticket-number:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.1
  title:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 800
    lineHeight: 1.25
  state-title:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1.25
  body:
    fontFamily: "'Zen Kaku Gothic New', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "'Zen Kaku Gothic New', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.5
  label-caps:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    letterSpacing: "0.04em"
  tape-code:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "0.02em"
    fontFeature: "tnum, lnum"
  planner-date:
    fontFamily: "'Klee One', 'Zen Kaku Gothic New', serif"
    fontSize: "1.0625rem"
    fontWeight: 600
  seal-kanji:
    fontFamily: "'Klee One', 'Zen Kaku Gothic New', serif"
    fontWeight: 600
    lineHeight: 1
rounded:
  sm: "6px"
  md: "10px"
  seal: "50%"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.5rem"
  "6": "2rem"
  "7": "3rem"
components:
  button-action:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.75rem"
  button-action-hover:
    backgroundColor: "{colors.action-hover}"
    textColor: "{colors.action-ink}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.action}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.75rem"
  button-secondary-hover:
    backgroundColor: "{colors.surface-sunken}"
  button-quiet:
    textColor: "{colors.action}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.75rem"
  button-icon:
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.md}"
    width: "2.75rem"
    height: "2.75rem"
  button-blocked:
    backgroundColor: "{colors.blocked-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
    height: "2.75rem"
  select:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 1.75rem 0 0.5rem"
    height: "2.25rem"
  chip:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 0 0 0.5rem"
    height: "1.75rem"
  rail-item:
    textColor: "{colors.rail-ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
    height: "2.75rem"
  inbox-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    height: "2.75rem"
  inbox-row-selected:
    backgroundColor: "{colors.selected}"
  tape-urgent:
    backgroundColor: "{colors.triage-urgent}"
    textColor: "{colors.triage-urgent-ink}"
    typography: "{typography.tape-code}"
    padding: "0.25rem 0.75rem"
  tape-high:
    backgroundColor: "{colors.triage-high}"
    textColor: "{colors.triage-high-ink}"
    typography: "{typography.tape-code}"
  tape-normal:
    backgroundColor: "{colors.triage-normal}"
    textColor: "{colors.triage-normal-ink}"
    typography: "{typography.tape-code}"
  tape-low:
    backgroundColor: "{colors.triage-low}"
    textColor: "{colors.triage-low-ink}"
    typography: "{typography.tape-code}"
  seal-row:
    textColor: "{colors.seal-open}"
    rounded: "{rounded.seal}"
    size: "1.75rem"
  seal-large:
    textColor: "{colors.seal-open}"
    rounded: "{rounded.seal}"
    size: "4.5rem"
  seal-solved:
    textColor: "{colors.seal-solved}"
    rounded: "{rounded.seal}"
  internal-note:
    backgroundColor: "{colors.note-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "1rem 1rem 0.75rem"
  discard-stamp:
    backgroundColor: "{colors.blocked-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.25rem 0.75rem"
---

# Design System: Tasuke Desk admin panel

## Overview

**Creative North Star: "Agenda y sellos hanko"**

The panel is the team's working planner. The work area is a plain, calm canvas, and every section, table and card on it is a white surface with a 1 px line. Every ticket carries its priority as a strip of flat washi tape at its leading edge and its status as a small round hanko seal, so an agent reads urgency and state before opening anything. Closing work means stamping it. The look sits between two things it rejects: the grey list with pastel status pills, and the cold control-room board.

The shell is a committed indigo rail with white work surfaces on a neutral canvas, and slate ink. Colour stays in its own containers: brand colour appears in the rail, the tapes, the seals, the pinned notes and the Tasu moments, while the work ground stays neutral. Density suits an all-day tool: 44 px one-line rows, a 15 px body, and type in place of boxes for hierarchy. The Japanese touches are materials that do a job (tape, seal, planner date, kanji on the stamp), not decoration. There is no Fuji, no sakura and no torii pattern. The torii appears only as the logo mark.

Private content, refusals and differences are told apart by pattern and words, never by colour alone. Motion has one signature, the hanko re-stamp. Everything else is short opacity/translate for panes and toasts.

**Key Characteristics:**
- A 200 px indigo rail (torii mark, product switcher, views, role sections). The current page has a coral inset edge. Below 64rem the rail becomes an indigo top bar with a drawer.
- A plain canvas (`#f3f4f7`) under the work area, with no pattern. Sections, tables, rows, cards and panes on it are white, edged by a 1 px line.
- Washi tape with zig-zag cut ends, used only for priority. A round hanko with a kanji, used only for status.
- Three faces with fixed territories: M PLUS Rounded 1c heavy for titles, Zen Kaku Gothic New for the interface, Klee One for the date line and seal kanji only.
- Hatch plus a sentence for every refused, blocked, absent or failed state.

## Colors

Indigo shell and action, a neutral cool page, and four reserved colour families: tape, seal, note and the hanko red.

### Primary
- **Planner Indigo** (rail / action): the rail and top bar ground, and the only colour of things that can be pressed (action fill, secondary edge and text, quiet and link text, links, `accent-color`, `::selection`). It is also the focus ring off the rail.
- **Pressed Indigo** (action-hover): the hover of the action fill.
- **Rail Lavender** (rail-muted): the role section headings on the rail (7.6:1).
- **Coral Edge** (rail-edge-current): the 3 px inset leading edge of the current rail item. It is the only coral in the shell.

### Secondary: the priority tape ramp (priority only)
One scale from solid to light. Alpha is 0.92, so the tape reads as laid on the surface. The ink stays ≥4.5:1 composited over white, ground, selected and sunken.
- **URG Vermilion Tape** (triage-urgent, white ink): solid, 4.6:1.
- **ALTA Light Coral Tape** (triage-high, ink triage-high-ink): 7.7:1.
- **NORM Light Amber Tape** (triage-normal, ink triage-normal-ink): 8.3:1.
- **BAJA Light Blue Tape** (triage-low, indigo ink): 7.6:1.

### Tertiary: the status seals (status only)
One ink per status category. The ring, the 10 % tint (`--seal-tint: 0.1`), the kanji and the word beside the seal share that ink. Each ink is ≥3:1 on white as a graphic, and every seal word is ≥4.5:1 on surface, ground, selected and sunken (`app/components/design/__tests__/contrast.spec.ts` enforces this).
- **New Blue** (seal-new) 新 · **In-progress Indigo** (seal-open) 進 · **Waiting Umber** (seal-waiting) 待 · **On-hold Slate** (seal-hold) 止 · **Closed Grey-Indigo** (seal-closed) 閉.
- **Hanko Red** (seal-solved) 済: the red of the stamp. It is used for the solved seal and nothing else.

### Note amber (internal notes only)
- **Note Card** (note-bg), **Note Edge** (note-line), **Note Writing** (note-text, 9.9:1 on the card), **Pin Tape** (note-tape, the blank strip that pins the card).

### Neutral
- **Canvas** (ground): the plain page under the work area (`.canvas`, the shell's work area, the conversation of a ticket). It is a step darker than the surface so each white block reads on its own; it never carries a pattern.
- **Surface White** (surface): rows, cards, panes, dialogs, controls.
- **Sunken** (surface-sunken): table heads, chips, quiet hovers.
- **Selected Wash** (selected): the open ticket's row. It is a wash and nothing else.
- **Brand Gray Line** (line): rules between rows and cards. **Control Edge** (line-strong): the 1 px edge of inputs, selects and blocked states (3.9:1).
- **Slate Ink** (ink) for text. **Muted Ink** (ink-muted) for secondary text (7.6:1 on white).
- **Blocked** (blocked-bg) under the hatch. **Scrim** (scrim) behind dialogs and the drawer.

### Named Rules
**The Tape-Is-Priority Rule.** The zig-zag washi tape and the four `--triage-*` colours mark priority and nothing else. They are never a button, a status, a tag or an ornament. Coral elsewhere never takes tape form.

**The Seal-Is-Status Rule.** A status is shown as a hanko seal in its category's ink. A seal never stands for anything else, and a status is never a pastel pill.

**The Hanko Red Rule.** `seal-solved` appears only in the solved seal (済) and its word.

**The Pressable Indigo Rule.** Off the rail, indigo means "press me". Nothing non-interactive is drawn in action indigo.

**The One Palette Rule.** Every colour is a token written once in `app/assets/css/tokens.css`. `pnpm --filter admin lint` runs `scripts/check-color-literals.mjs` (rule in `shared/color-literals.ts`), which fails on any hex or colour function elsewhere under `app/`. A new colour needs a new token, not a literal.

## Typography

**Title Font:** M PLUS Rounded 1c 700/800 (fallback Zen Kaku Gothic New, system-ui)
**Interface Font:** Zen Kaku Gothic New 400/500/700 (fallback system-ui, Segoe UI)
**Planner Font:** Klee One 600, subset to Latin plus the six seal kanji 新 進 待 止 済 閉 (`fonts.css`; the 2 MB full face is never loaded)

**Character:** The rounded heavy titles carry the brand's warmth and the hierarchy. The gothic interface face keeps the dense work legible. Klee One's handwritten stroke is used for the two places a person would write by hand in a planner: the date and the stamp.

### Hierarchy
- **Headline** (800, 1.5rem, 1.25): page titles (h1, "Bandeja") and the ticket number in the header (line-height 1.1).
- **Planner date** (Klee One 600, 1.0625rem): the date line on the page head's baseline. First letter capitalised.
- **State title** (800, 1.25rem): the title of an empty, error or stage state.
- **Title** (800, 1.0625rem): section, dialog and h2 titles. h1–h3 use `text-wrap: balance`.
- **Body** (400, 0.9375rem, 1.5): all running text, tabular figures app-wide. Message and note bodies are capped at 70ch.
- **Label** (600, 0.8125rem): field labels, the seal word, chips, compact selects.
- **Label caps** (700, 0.75rem, 0.04–0.08em, uppercase): functional term labels only. These are config table heads, rail section headings, the fact labels of the ticket header, and the PÚBLICO visibility tag.
- **Tape code** (M PLUS 800, 0.75rem; the wait in 700 at 0.85 opacity): URG / ALTA / NORM / BAJA plus the wait, with tabular lining figures. It is 0.8125rem in the ticket header.

### Named Rules
**The Three Territories Rule.** M PLUS Rounded 1c is for titles, ticket numbers, tape codes, label caps and the discard mark. Zen Kaku Gothic New is for everything else. Klee One is for the planner date line and the seal kanji, nowhere else.

## Layout

- **Shell:** a grid of `--rail-width` (12.5rem) plus the work area. At ≤63.99rem the rail becomes a sticky 3.5rem indigo top bar with a menu button and a drawer that slides on `--motion-pane`.
- **Inbox + detail:** at ≥80rem the detail pane (`--detail-width`, 28.75rem) sits beside the list. Below that, the detail replaces the list (phone: list full screen, then detail full screen with back, `j`/`k` and swipe to next).
- **Wide ticket (ADR-0068):** at ≥80rem «Ampliar» in the detail bar widens the open ticket over the whole workspace (`full=1` in the address, else the agent's last choice); «Reducir» returns to the pane. Two columns: the activity selector, activity and composers on the left; the header, notices and escalations on the right at `--detail-width`, sticky and scrolling on their own. Below 80rem there is no control and nothing changes.
- **Ticket detail:** a top bar, the header, then the conversation; no band of actions between them. The bar holds the way back (narrow screens), «Derivar» (secondary), «Más acciones» (`UiMenu`, `⋯`, only when it holds something: «Descartar…», «Restaurar ticket»), then «Ampliar»/«Reducir», ▲ ▼ and the close X (wide screens). Below 30rem the way back shows its arrow only and keeps its words for screen readers, so the bar stays one row at 390 px. A disabled «Derivar» says why on a muted line under the bar. The header keeps each fact once (`TicketFields`): label and value rows (label caps in a column as wide as the longest, values lined up) for Tema, Equipo, Prioridad, Asignado a and Estado. A fact the agent may change is its control in place (compact selects; the topic is a select-looking button that opens the topic dialog); one they may not is text. A refused move is listed hatched under the status select.
- **Rows:** `--row-height` 2.75rem one-line rows in a fixed-layout table. Columns are tape (`--band-width` 5rem), ticket (number + subject, then the excerpt muted; the column that gives way with an ellipsis), Cliente ("Company · contact", 15rem), Estado (seal + word, 12rem) and Asignado (7rem).
- **Container queries drop columns, not breakpoints.** The page's `queue` container decides. At ≤62rem the client narrows to 10rem, the seal to 10.5rem, and the muted contact goes. At ≤40rem the client column goes. At ≤30rem the assignee goes. Order is always contact → company → assignee. The filter bar is its own container: at ≤44rem the search takes the row.
- **Phone (≤47.99rem):** each ticket is a three-line block (tape | seal; number + subject clamped to two lines; company · contact | assignee). The table head is kept for assistive technology only. Configuration tables reflow into labelled blocks.
- **Verified widths:** 390 px and 320 px (reflow without horizontal scroll).
- **Spacing:** a 4 px rhythm (`--space-1`…`--space-7`: 4, 8, 12, 16, 24, 32, 48 px). Cells use 8/12 px padding. Targets use `--tap` 2.75rem. Compact controls use `--control-height` 2.25rem.

## Elevation & Depth

The world is flat paper. Depth comes from tonal layers (canvas → white surface → sunken head) and 1 px lines. Exactly one shadow exists, and it is only for layers that float above the page.

### Shadow Vocabulary
- **Pop** (`box-shadow: 0 12px 28px rgb(17 24 39 / 0.2), 0 2px 6px rgb(17 24 39 / 0.12)`): dialog, menu, product switcher, toasts, the login card.

Drawn rings that are not elevation: the seal's inner ring (`inset 0 0 0 2px surface, inset 0 0 0 3px seal`) and the rail's current-item edge (`inset 3px 0 0 coral`).

### Named Rules
**The Pop-Only Rule.** Rows, cards and panes on the page carry no shadow. A selected row is a wash. Keyboard focus is the ring. Neither is a lift.

**The Plain Canvas Rule.** The ground under the work area is one flat neutral colour (`--color-ground`), never a grid, a texture or a gradient: a pattern competes with dense text and separates nothing. A section, table or card is a white surface (`--color-surface`) with a 1 px `--color-line` edge and `--radius-md` corners (`.cfg-card` for a configuration section that is not a table; the inbox list, full width, takes a line above and below instead). A table has a sunken head row (`--color-surface-sunken`), a 1 px line between rows and the sunken wash on the row under the pointer; no zebra stripes.

## Shapes

Gently rounded controls (10px `--radius-md`) for buttons, inputs, dialogs, rail items and state cards. Tighter corners (6px `--radius-sm`) for selects, chips, notes, the discard stamp and small refusals. Two silhouettes break the rectangle, and each is reserved for one job. The tape has zig-zag cut ends (two 5 px teeth per end, `clip-path`). The seal is a perfect circle tilted −5° (row) or −7° (large). Hand-placed materials sit slightly crooked: the note's pin tape at −2° and the discard stamp at −1.5°. Refusals use a 135° hatch (`--hatch`, 1 px of 16 % ink every 6 px) with a dashed edge.

## Components

### Buttons (`UiButton`)
- **Shape:** 10px radius, min-height 44 px, 8/16 px padding, weight 600. Background transitions over `--motion-quick` 150 ms.
- **action:** indigo fill, white text. Use it for the one main move of a view.
- **secondary:** white with indigo edge and text. Use it for parallel moves such as workflow transitions ("Mover a"). Hover is sunken.
- **quiet:** transparent with indigo text, for low-weight moves ("Descartar…", "Actualizar").
- **link:** underlined indigo text, ≥24 px wide, for inline navigation-like actions.
- **icon:** a 44 px square in muted ink. It needs an accessible name.
- **rail:** full-width, white on the rail.
- **blocked:** a move the API refused. It has the hatch over blocked-bg, a dashed control edge, and the reason as a sentence under the label. It is not pressable. Disabled is 0.6 opacity. Busy is `aria-busy`.

### Inputs / Fields (`UiInput`, `UiSelect`, `UiMultiSelect`, `UiCheckbox`, `UiFieldHelp`)
- **Input:** label above (0.8125rem, 600), white, 1 px control edge, 10px radius, 44 px min-height. Hint in muted ink.
- **Error:** a 2 px edge, the hatch behind the text, and a 600-weight sentence. Never colour alone.
- **Select:** always a native `<select>` with `appearance: none`. It uses the icon set's chevron drawn as `--chevron-down` (`--chevron-down-on-rail` on the rail), 2.25rem high, 6px radius, and `field-sizing: content`.
- **Help:** `UiFieldHelp` is a click/keyboard toggletip beside the label. It never opens on hover.
- **Multi-select:** `UiMultiSelect` picks several values of one list (the inbox filters). Its button looks like a select (same height, edge, radius and chevron) and says what it filters and what is chosen: the short name, `Name: value` for one, `Name (n)` for several. It opens a white floating group of `UiCheckbox` rows with Pop, named in full, at least 14rem wide and scrolling past 18rem, with a «Quitar selección» row under a line when something is chosen. It is a `UiMenu`: arrows/Home/End move, Space checks, Escape closes and returns the focus, a press outside closes. A group of checkboxes, never a listbox. Every chosen value is also a removable chip.

### Chips (`UiChip`)
- **Style:** sunken background, 1 px line edge, 6px radius, 1.75rem high, 0.8125rem text.
- **Variants:** with a remove action (a 28 px icon button named for what it removes) or `plain`.

### Navigation (`AppRail`, `ProductSwitcher`, `UiTabs`, `UiMenu`)
- **Rail:** indigo, white 44 px items with 10px radius, hover at 12 % white. The current item is 700 weight on 14 % white with the coral inset edge. Section headings use label caps in rail lavender. Focus is white (`--color-focus-on-rail`). The foot holds the agent name, the locale select and sign-out.
- **Menu / switcher:** white floating list with Pop.

### Dialogs, toasts, states (`UiDialog`, `UiToastRegion`, `UiState`, `UiTasu`)
- **Dialog:** `min(32rem, 100vw − 2rem)`, 10px radius, Pop, over the scrim.
- **Toasts:** fade and translate 0.5rem over `--motion-pane` 180 ms. An error toast carries the hatch.
- **State:** one component for empty and error states. An error is a hatched card with a dashed edge and a 600-weight sentence. With Tasu beside it, the card turns white so the hatch does not run behind the art. The `stage` variant centres Tasu large (8.5rem) with the message under it on a working page.

### Table helpers (`UiSortHeader`, `UiIcon`)
- **Sort header:** a column-head button with the sort direction.
- **UiIcon:** the single inline-SVG icon set (stroke icons). No icon fonts or glyph icons.

### Priority Tape (`PriorityTape`), signature
Flat washi tape with zig-zag ends showing the code plus the time since the last message. The full sentence is in `sr-only`. It sits at the row's leading edge and beside the number in the ticket header. It repaints in place on change and never animates for attention. It is not a control.

### Status Seal (`StatusSeal`), signature
A round hanko in the category ink with the kanji (Klee One, `aria-hidden`) and the status name as the accessible word.
- **row** (1.75rem, single ring, word beside it in the seal ink, 0.8125rem 600) is for list rows.
- **large** (4.5rem, 3 px ring plus an inner ring) is the ticket header hanko, top-right, with the word below it in muted ink.
- `word="hidden"` keeps the word for assistive technology only.
- **Re-stamp:** on a status change (never on first render), a 160 ms (`--motion-stamp`) press from `scale(1.1) rotate(tilt − 5°)` to rest, on `--ease`. Under reduced motion there is no animation.

### Internal Note (`InternalNote`, `NoteComposer`), signature
A pale amber card (6px radius, 1 px note-line edge) pinned by a blank, straight-edged strip of amber tape (4.5 × 1rem, −2°, half above the card). The head line is in sentence case: "Nota interna · no sale al cliente". It is the only surface that draws private content. The composer uses the same pin.

### Discard Stamp (`DiscardStamp`)
A discarded ticket stays visible, cancelled by a stamp: blocked-bg, a 2 px double ink border, −1.5°, the uppercase mark in M PLUS 700, then the reason and "restaurable hasta …" (30-day window). `compact` (1 px border, xs) takes the seal's place in an inbox row.

### Workflow compare grid (`WorkflowGrid`, `WorkflowCompare`)
Two versions are shown on the same grid so only what changed moves. A changed row gets a striped 6 px leading edge and heavier step names. A missing side is hatched, with the absence stated in words. Change tags are 2 px for added, removed and changed rows. Unchanged rows say nothing.

## Do's and Don'ts

### Do:
- **Do** take every colour, size, space, radius, shadow and duration from `tokens.css` through `var(--…)`. When one is missing, add a token there.
- **Do** reuse a `Ui*` component before writing a raw `<button>`, `<input>`, `<select>`, dialog, menu or chip.
- **Do** give every new `Ui*` component a catalog section: its id in `components/design/sections.ts`, its `design.sections.<id>` copy in es and en, and its section in `pages/_design.vue`. `test/design.spec.ts` lists the same ids.
- **Do** show priority with `PriorityTape` and status with `StatusSeal`, wherever they appear.
- **Do** keep every seal word at ≥4.5:1 on surface, ground, selected and sunken. Extend `contrast.spec.ts` when a seal or tape colour changes.
- **Do** state every refused, blocked, absent or failed state with the hatch and a sentence.
- **Do** keep targets at 44 px (`--tap`), and nothing under 24 px.
- **Do** keep the 3 px focus ring at 2 px offset, indigo on the page and white on the rail.
- **Do** keep keyboard focus and selection distinct: the selected row is a wash, and the focused row is the ring.
- **Do** use Tasu only at the key moments: login (hello) and session ended (resting); empty inbox (inbox-zero); no results or not found (searching); errors such as an unreachable API (fixing); first use of a product or configuration (at-work); the avatar for small notices. The art is `alt=""` when the copy beside it says the moment.
- **Do** drop columns through the `queue` container queries in the order contact → company → assignee, and keep the panel usable at 390 and 320 px.
- **Do** let `prefers-reduced-motion: reduce` turn off every transition and animation (`base.css`).

### Don't:
- **Don't** write a hex or colour function outside `app/assets/css/tokens.css`. The lint fails.
- **Don't** use tape form or a `--triage-*` colour for anything but priority, and don't cut the note's pin tape in a zig-zag.
- **Don't** use `seal-solved` (the hanko red) outside the solved seal.
- **Don't** use action indigo on anything that cannot be pressed (outside the rail).
- **Don't** put Tasu in working rows, tables, or as decoration (an unreachable or missing ticket in the detail pane is an error moment, not decoration).
- **Don't** use the torii, Fuji, sakura or other souvenir motifs as decoration. The torii is the logo mark only.
- **Don't** use Klee One outside the date line and the seal kanji, or load the full Japanese face.
- **Don't** tell states apart by colour alone.
- **Don't** add shadows to rows, cards or panes on the page.
- **Don't** open help text on hover. Use `UiFieldHelp`.
- **Don't** animate anything for attention. The re-stamp happens only on a real status change.

## Recorded adaptations

- **URG tape is a deep vermilion (`#c8391f`), not solid brand coral `#ff7d61`.** White ink on coral fails AA. The ramp still reads as one coral family (solid → light coral), then amber, then blue.
- **Solved seal red is `#bf3a2d`**, moved from the contract's `#d9483b` so the seal word reaches 4.5:1. **New seal is `#1d4fd8`** for the same reason.
- **A sixth seal, 閉 closed** (`seal-closed`), because the API has a `CLOSED` status category the contract's five kanji did not cover.
- **The re-stamp starts at scale 1.1 with −5° extra tilt**, not 1.08 as the contract described.
- **The rail is 200 px and the detail pane is 460 px** (the contract said ~420 px).
- **No counts in the rail:** the API has no count endpoint.
- **Default inbox order is priority, then longest since last activity** (`sort=triage`), a stand-in for SLA ordering.
- **The internal note's pin tape is blank and straight-edged** so it is never read as a priority tape.
