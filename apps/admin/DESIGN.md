---
name: Tasuke Desk admin panel
description: The help desk's working planner, in layers. Washi tape for priority, hanko seals for status, white surfaces floating on soft indigo shadows over a tinted canvas.
colors:
  rail: "#1e3a8a"
  rail-ink: "#ffffff"
  rail-muted: "#c7d2fe"
  rail-edge-current: "#ff7d61"
  action: "#1e3a8a"
  action-hover: "#172e6e"
  action-ink: "#ffffff"
  action-text: "#1e3a8a"
  focus: "#1e3a8a"
  ground: "#eceff6"
  surface: "#ffffff"
  surface-pane: "#ffffff"
  surface-pop: "#ffffff"
  surface-sunken: "#f4f6fa"
  selected: "#e4eaf9"
  line: "#e2e6ee"
  line-tint: "rgb(23 37 84 / 0.06)"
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
  seal-solved: "#0e653f"
  seal-closed: "#4a557a"
  note-bg: "#ffecb0"
  note-line: "#d9a514"
  note-text: "#4a3b12"
  note-tape: "#fbbf24"
  state-on-bg: "#e8f5ec"
  state-on-ink: "#17602d"
  state-on-line: "#1f7a3a"
  state-off-bg: "#ffffff"
  state-off-ink: "#4b5563"
  state-configured-bg: "#e8f5ec"
  state-configured-ink: "#17602d"
  state-configured-line: "#1f7a3a"
  state-configured-mark: "#1f7a3a"
colors-dark:
  rail: "#101a3d"
  rail-ink: "#eef1fb"
  rail-muted: "#aab6e8"
  rail-edge-current: "#ff7d61"
  action: "#4a5bd8"
  action-hover: "#3f4fc4"
  action-ink: "#ffffff"
  action-text: "#9aa8ff"
  focus: "#9aa8ff"
  ground: "#161412"
  surface: "#201d1a"
  surface-pane: "#2a2621"
  surface-pop: "#322d28"
  surface-sunken: "#1b1916"
  selected: "#2b2c3a"
  line: "#443d35"
  line-tint: "rgb(236 230 220 / 0.08)"
  line-strong: "#8c8376"
  ink: "#ece6dc"
  ink-muted: "#b9b0a3"
  blocked-bg: "#2a2723"
  scrim: "rgb(8 7 6 / 0.66)"
  triage-urgent: "#f0705f"
  triage-urgent-ink: "#1e0805"
  triage-high: "#a64734"
  triage-high-ink: "#ffe6df"
  triage-normal: "#483c13"
  triage-normal-ink: "#fdeaa0"
  triage-low: "#24427a"
  triage-low-ink: "#d5e4fe"
  seal-new: "#81daef"
  seal-open: "#9aa8ff"
  seal-waiting: "#e3b35c"
  seal-hold: "#c4b79c"
  seal-solved: "#8ee0ab"
  seal-closed: "#9c958a"
  note-bg: "#463708"
  note-line: "#b08a1f"
  note-text: "#f1e2b6"
  note-tape: "#d9a514"
  state-on-bg: "#14321f"
  state-on-ink: "#aeeac3"
  state-on-line: "#55c27c"
  state-off-bg: "#201d1a"
  state-off-ink: "#b9b0a3"
  state-configured-bg: "#14321f"
  state-configured-ink: "#aeeac3"
  state-configured-line: "#55c27c"
  state-configured-mark: "#55c27c"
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
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.5
  label-caps:
    fontFamily: "'M PLUS Rounded 1c', 'Zen Kaku Gothic New', system-ui, sans-serif"
    fontSize: "0.8125rem"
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
  md: "12px"
  card: "14px"
  work: "20px"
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
    height: "3.5rem"
  inbox-row-selected:
    backgroundColor: "{colors.selected}"
  config-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "1rem 1.25rem"
  state-tag-on:
    backgroundColor: "{colors.state-on-bg}"
    textColor: "{colors.state-on-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: "1.75rem"
  state-tag-off:
    backgroundColor: "{colors.state-off-bg}"
    textColor: "{colors.state-off-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: "1.75rem"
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

The panel is the team's working planner, laid out in layers. The indigo rail sits behind; the work area is a canvas tinted towards indigo, tucked under the rail with a large rounded corner; lists, cards and messages float on it as white surfaces on soft indigo-tinted shadows, and the open ticket is the highest layer of the page. Depth says each thing's role, so the warmth comes from light and layering, not from new colour. Every ticket carries its priority as a strip of flat washi tape at its leading edge and its status as a small round hanko seal, so an agent reads urgency and state before opening anything. Closing work means stamping it. The look sits between two things it rejects: the grey list with pastel status pills, and the cold control-room board.

The shell is a committed indigo rail with white work surfaces on a faintly indigo canvas, and slate ink. Colour stays in its own containers: brand colour appears in the rail, the tapes, the seals, the pinned notes and the Tasu moments, while the work ground stays neutral. Density suits an all-day tool: 56 px rows of two lines in the inbox (36 px in the compact density) and 44 px one-line rows elsewhere, a 15 px body, and type in place of boxes for hierarchy. The Japanese touches are materials that do a job (tape, seal, planner date, kanji on the stamp), not decoration. There is no Fuji, no sakura and no torii pattern. The torii appears only as the logo mark.

Private content, refusals and differences are told apart by pattern and words, never by colour alone. Motion has one signature, the hanko re-stamp, and one journey: the hanko and the number of an open ticket going up to its bar with the scroll. Everything else is short opacity/translate for panes and toasts.

**Key Characteristics:**
- A 200 px indigo rail (the brand, which is the application switcher for who has two, product switcher, views, role sections). The current page has a coral inset edge. Below 64rem the rail becomes an indigo top bar with a drawer.
- A plain canvas tinted towards indigo (`#eceff6`) under the work area, with no pattern, its top-leading corner rounded (20 px) where it tucks under the rail, which runs on as a thin 8 px strip across the top of the work area. Lists, cards and messages on it are white raised surfaces; the open ticket pane is the highest layer. Rows inside a list stay flat.
- Washi tape with zig-zag cut ends, used only for priority. A round hanko with a kanji, used only for status.
- Three faces with fixed territories: M PLUS Rounded 1c heavy for titles, Zen Kaku Gothic New for the interface, Klee One for the date line and seal kanji only.
- A sentence on a plain ground for every refused, blocked, absent or failed state: pale red with a red edge for errors, pale yellow with an amber edge for warnings, plain gray for blocked or absent things. No stripes.

## Colors

Indigo shell and action, a neutral cool page, and three reserved colour families: tape, seal and note. Colours that mean different things also look different (the Distinct Families Rule).

### Primary
- **Planner Indigo** (rail / action / action-text): the rail and top bar ground, and the only colour of things that can be pressed. `--color-action` is the fill (the action button, `accent-color`, `::selection`, the skip link); `--color-action-text` is the same indigo as text or a thin line (secondary edge and text, quiet and link text, links, tabs, the caret, the workflow's arrows and anchors). In light the two are one value; in dark the text is a lighter indigo (ADR-0100). The focus ring off the rail is `--color-focus-on-surface` (the action indigo in light, `#9aa8ff` in dark); a component inside the rail that pops above the page, such as the bell's list, sets `--color-focus` back to it.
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
- **Solved Green** (seal-solved) 済: a deep green, for the solved seal and nothing else. It was the red of the stamp until ADR-0160; the ring, the kanji and the stamp motion still say hanko.

### State tags (configuration state only)
- **On Green** (state-on-bg / state-on-ink / state-on-line): «Encendido». A pale green fill, a green edge, a filled green dot and the word in deep green (6.8:1 on the fill).
- **Off Neutral** (state-off-*): «Apagado». White, the line edge, a hollow dot and the word in muted ink.
- **Configured** (state-configured-*): «Configurado». The On Green fill, edge and word, with a green check instead of the dot (decided 2026-10-22: done and on read alike as good; the mark tells them apart).

### Tag marks (ADR-0091, tags only)
- **Tag palette** (`--color-tag-gray`, `-red`, `-orange`, `-yellow`, `-green`, `-teal`, `-blue`, `-purple`, `-pink`): the fixed palette of a tag, drawn only as the small dot before its name inside a chip (`components/tags/TagChips.vue`), each at least 3:1 on white and on the sunken chip. The name carries the meaning; the colour never stands alone. A tag without colour has a Control Edge dot. An archived tag keeps its chip with a hollow dot and muted ink, and says «archivada» to assistive technology. None of the marks is a triage or a seal colour, and a tag chip never takes tape or seal form. In a row of the inbox and on a card of the board only the first tag shows, with «+n» for the rest (`FirstTag.vue`), so tags never take a second line; a company's tag is introduced by the word «Empresa». In a row of an escalation they all show, the ticket's first and the company's after that word (`ListItemTags.vue`).

### Agent tones (ADR-0102 §2.6, agent marks only)
- **Agent tones** (`--color-agent-<hue>-fill`, `-ink`, `-edge` for `rose`, `clay`, `sand`, `olive`, `sage`, `teal`, `sky` and `plum`): eight soft tints for the initials of an agent's `UiAgentMark` when there is no image. A pale fill, the initials in a deep ink of the same hue, and a 1 px edge a step stronger; the plain disc of a name with no initials takes the tone too. The hue comes from the agent's id (`utils/agent-hue.ts`, a stable FNV-1a hash), never from the name, so an agent wears the same tone in every list, on the rail, in the profile, on every device and in both themes, and a rename never recolours them. The tones are for agent marks only: a mark that names no agent keeps the neutral tone, nobody keeps the empty dashed ring, and an image keeps its faint edge.
- **Never a meaning.** A tone only tells agents apart at a glance; the name beside the mark says who it is. It is never a status, a priority, a tag, a seal, a tape or a note, and none of the tones is indigo (the Pressable Indigo Rule).
- **Contrast:** the initials hold 6.8:1 or more on their fill in light and 8.1:1 in dark (4.5:1 asked); the edge holds 3:1 or more on every layer (3.1:1 on the selected row in light, its tightest; 4.2:1 in dark). On the indigo rail the pale fill tells the mark from the rail in light (8.4:1 or more) and the edge does in dark (5.1:1 or more). `contrast.spec.ts` reads the pairs in both themes.

### Feedback (notices, errors and done things)
- **Warning** (`--color-warning-bg`, `--color-warning-line`), **Error** (`--color-error-bg`, `--color-error-line`), **Success** (`--color-success-bg`, `--color-success-line`): a pale ground with an edge of the same hue, always in the normal ink and always with words. Each edge holds 3:1 on its ground and on every surface; the ink holds 4.5:1 on each ground, in both themes (`feedback-colors.spec.ts`). The warning is a pale persimmon, apart from the amber of the Note Card and from the coral of the ALTA tape (`color-families.spec.ts`), and it is never drawn with a pin tape. A done thing said as a word with no ground takes `--color-success-ink` (6.35:1 or more in light, 9.96:1 in dark), and a failed one `--color-error-line`; both carry a mark.
- **Info:** no hue of its own (the One Palette Rule). A notice in this tone is Sunken with a Control Edge. It is never indigo (the Pressable Indigo Rule).
- **Fact:** no token of its own and no ground: Muted Ink on whatever surface it sits on (see Notices).

### Note amber (internal notes only)
- **Note Card** (note-bg), **Note Edge** (note-line), **Note Writing** (note-text, 9.3:1 on the card), **Pin Tape** (note-tape, the blank strip that pins the card).

### Neutral
- **Canvas** (ground, `#eceff6`): the plain page under the work area (`.canvas`, the shell's work area, the conversation of a ticket), tinted a step towards indigo in light (in dark it is warm sumi ink, ADR-0100). It is darker than the surface so each white layer reads on its own; it never carries a pattern.
- **Surface White** (surface): every layer above the canvas (lists, cards, messages, the ticket pane, dialogs) and the controls. The layer is told by its shadow, never by a second white.
- **Sunken** (surface-sunken): table heads, chips, quiet hovers.
- **Selected Wash** (selected, `#e4eaf9`): the open ticket's row. It is a wash and nothing else. The waiting seal's word on it is 4.92:1, the tightest seal of light; `contrast.spec.ts` holds every seal at 4.5:1.
- **Line** (line): rules between rows and inside a card. **Faint Edge** (line-tint, indigo at 6 % in light, washi ink at 8 % in dark): the faint edge of a raised surface or the pane. **Control Edge** (line-strong): the 1 px edge of inputs, selects and blocked states (3.9:1 on white, 3.3:1 on the canvas).
- **Slate Ink** (ink) for text. **Muted Ink** (ink-muted) for secondary text (7.6:1 on white, 6.6:1 on the canvas).
- **Blocked** (blocked-bg) behind blocked and absent things. **Scrim** (scrim) behind dialogs and the drawer.

### The dark theme (ADR-0097, values of ADR-0100)
«Sumi y añil», a desk at night: warm sumi ink grounds instead of navy, washi off-white ink, and indigo (*ai*) kept for the rail, the selected row and what can be pressed. The same families with their night values (`colors-dark` above); the names do not change, so a component does not know which theme it is in. Type, spacing, shapes and motion are the same in both. `data-theme` on `<html>` decides, and it always holds `light` or `dark`, never `system`. The catalog (`/_design`) previews either, with a control that sets the attribute while the page is open and gives the agent's theme back when it leaves. The token catalog says the values of the theme on view.
- **The selector:** `ThemeSelect`, a native select of Sistema, Claro and Oscuro with a visible label (a bare «Sistema» says nothing), between the language and the logout on the rail, and at the foot of the «Agenda abierta» frame on every screen before sign-in (ADR-0101, widening ADR-0097 §4): login, invitation, setup and the organization screens. The choice stays in this browser (`tasuke.theme`, ADR-0097 §5); Sistema is the default and follows the system live. A script in the head (`utils/theme-preference.ts`) applies it before the first paint.
- **Action:** a filled indigo (`#4a5bd8`) with white words (5.56:1). Under the pointer it darkens (`#3f4fc4`, 6.72:1), because a lighter fill would lose the white words. The fill reads 3.0:1 on the surface, too low for text, so a link, a tab, a quiet button or a thin line takes `--color-action-text` (`#9aa8ff`, 6.11:1 or more on every layer). It stays the only colour of what can be pressed. The toast is the ink colour with `--color-toast-ink` as its words, the base surface: an alias resolved on `:root`, so a layer that lifts `--color-surface` on itself never reaches it. It inverts in dark too.
- **The rail** is an indigo (`#101a3d`) behind the warm canvas, told from it by its hue rather than by being darker; its inks and control edges are a soft indigo (`rgb(170 182 232 / …)`), and nothing else of the panel is lavender.
- **Grounds and lines:** warm sumi steps from the canvas (`#161412`) to what pops (`#322d28`); the selected row is an indigo wash over the ink (`#2b2c3a`); the faint edge is washi ink at 8 %. The focus ring, the in-progress seal and the action text share `#9aa8ff`; the on-hold and closed seals are warm (`#c4b79c`, `#9c958a`).
- **Tape:** the same ramp, from a bright vermilion strip with a dark ink (URG) to washes with light inks: a brick (ALTA), a quiet olive (NORM) and a deep blue (BAJA), each a clear step from the next, for a colour blind eye too. Alpha rises to 0.96.
- **Seals:** light inks that hold 4.5:1 on every layer, up to the selected row; the tint rises to 18 % so the inside of a seal still shows. New is a sky blue, apart from the indigo of a ticket in progress; Solved Green stays reserved for the solved seal, and the URG tape is the only vermilion; an error edge is a rosier red (`#f2838e`).
- **Notes, feedback, state tags, tag marks:** deep grounds of the same hue, with a light edge and light words. Tag marks stay at 3:1 on every surface a chip can lie on.
- **Agent tones:** deep fills of each hue with light initials (8.1:1 or more) and a mid edge, 4.2:1 or more on every layer and 5.1:1 on the rail.
- **Brand:** the full lockup is for light grounds only, so `BrandLockup` shows `logo-mark-on-dark` in dark, through CSS and with one accessible name. On a ground that is dark in both themes (the indigo cover of the sign-in frame) `onDark` shows that mark always, with «Tasuke Desk» written beside it in the title face and hidden from assistive technology, so the name is said once. Tasu keeps its images: it reads on the dark surfaces with no backing.
- **Chevrons:** `--chevron-down` holds its stroke inside the SVG, so it has a dark value of its own (the muted ink).
- **Native controls:** the block sets `color-scheme: dark`. A native checkbox keeps the browser's dark look until it is checked; a text field takes the surface of its layer (`base.css`), and its placeholder the muted ink.

Tightest pairs in dark: the action fill on the pop layer 2.45:1 and on the surface 3.02:1, accepted because its white words (5.56:1) identify it; the focus ring against the action fill 2.49:1, which never touches it (it lies past `--focus-offset`, on the layer, 6.11:1 or more); the control edge on the pop layer 3.65:1, the note edge on its card 3.6:1 (graphics, 3:1 asked); the closed seal's word on the pop layer 4.59:1, the tightest text pair (4.5:1 asked). `contrast.spec.ts`, `layers.spec.ts` and `feedback-colors.spec.ts` read the pairs in both themes.

### Named Rules
**The Tape-Is-Priority Rule.** The zig-zag washi tape and the four `--triage-*` colours mark priority and nothing else. They are never a button, a status, a tag or an ornament. Coral elsewhere never takes tape form.

**The SLA badge's own colours.** The SLA badge sits beside the tape and takes none of its colours, so a NORM ticket at risk never shows two amber pieces that mean different things. «En riesgo» is the warning ground and edge (`--color-warning-bg`, `--color-warning-line`), «Vencido» the error ground with a 2 px edge (`--color-error-bg`, `--color-error-line`) and heavier words, both in the normal ink (`--color-ink`) with a decorative clock (`UiIcon`) ahead of the words, so state never rests on colour alone. The neutral, paused and met badges stay as ADR-0058 defines them, without the clock. In the inbox (ADR-0159 §3) the badge has a column of its own, so the due times are read down one edge, and its words are the brief ones: «Vence en 25 min» also when it is at risk (the ground and the clock say the risk), and one unit for a long span («12 h», «12 d»). On a phone it drops the clock picture, never the words.

**The Seal-Is-Status Rule.** A status is shown as a hanko seal in its category's ink. A seal never stands for anything else, and a status is never a pastel pill.

**The Solved Green Rule.** `seal-solved` appears only in the solved seal (済), its word and the solved node of the workflow. Red says urgent, late or failed, and never done.

**The Distinct Families Rule.** Contrast tells a colour from its ground, not from its neighbour. Two colours that mean different things keep a distance between them, measured in OKLab and held by `color-families.spec.ts` in both themes; the four tapes keep it for a colour blind eye too. Where red and green alone would tell two states apart, each carries a mark.

**The Tone-Is-An-Agent Rule.** The eight `--color-agent-*` tones colour an agent's mark and nothing else, and the hue always comes from the agent's id (`agentHueOf`), never chosen by hand. A tone never says a state, and a mark that is not an agent's stays neutral.

**The Pressable Indigo Rule.** Off the rail, indigo means "press me". Nothing non-interactive is drawn in action indigo, filled (`--color-action`) or as text and lines (`--color-action-text`). A fill holds only `--color-action-ink`; text or a thin line in the action colour is always `--color-action-text`, never `--color-action`. `pnpm --filter admin lint` runs `scripts/check-action-roles.mjs` (rule and allowed exceptions in `shared/action-roles.ts`, each exception with its reason), which fails on `var(--color-action)` as a colour, a border, an outline, a stroke, a caret or a text decoration.

**The Word-And-Mark State Rule.** A configuration card says its state with a tag: a mark (a dot or a check) plus the word, «Configurado», «Encendido» or «Apagado». «Encendido» and «Configurado» are green (the dot and the check tell them apart); «Apagado» is neutral (or, where something needs attention, the warning amber with its words). A state is never colour alone, never a seal (seals are ticket statuses) and never a tape.

**The Two Values Rule.** Every colour token has a value in each theme: `:root` is the light one and the single `:root[data-theme='dark']` block redefines it under the same name. A token that is a plain `var(--other)` follows its target in both. `dark-theme.spec.ts` fails on a colour token with no dark value, and on anything that is not a colour in the dark block.

**The One Palette Rule.** Every colour is a token written once in `app/assets/css/tokens.css`. `pnpm --filter admin lint` runs `scripts/check-color-literals.mjs` (rule in `shared/color-literals.ts`), which fails on any hex or colour function elsewhere under `app/`. A new colour needs a new token, not a literal.

## Typography

**Title Font:** M PLUS Rounded 1c 700/800 (fallback Zen Kaku Gothic New, system-ui)
**Interface Font:** Zen Kaku Gothic New 400/500/700 (fallback system-ui, Segoe UI)
**Planner Font:** Klee One 600, subset to Latin plus the six seal kanji 新 進 待 止 済 閉 (`fonts.css`; the 2 MB full face is never loaded)

**Character:** The rounded heavy titles carry the brand's warmth and the hierarchy. The gothic interface face keeps the dense work legible. Klee One's handwritten stroke is used for the two places a person would write by hand in a planner: the date and the stamp.

### Hierarchy
- **Code** (`--font-mono`, the system monospace): only what is copied as typed (a manifest, a key, a link). It names no face of its own.
- **Headline** (800, 1.5rem, 1.25): page titles (h1, "Bandeja") and the ticket number in the header (line-height 1.1).
- **Planner date** (Klee One 600, 1.0625rem): the date line on the page head's baseline. First letter capitalised.
- **Cover date** (Klee One 600): today on the cover of the sign-in frame, the day at 2.25rem over «noviembre · jueves» at 1.0625rem in Rail Lavender; on the phone's strip «5 nov» at 1.25rem over the weekday at 0.875rem. It is the same date line, written large as on a planner's page.
- **State title** (800, 1.25rem): the title of an empty, error or stage state.
- **Title** (800, 1.0625rem): section, dialog and h2 titles. h1–h3 use `text-wrap: balance`.
- **Body** (400, 0.9375rem, 1.5): all running text, tabular figures app-wide. Message and note bodies are capped at 70ch.
- **Label** (600, 0.875rem, `--text-sm`): field labels, the seal word, chips, compact selects.
- **Label caps** (700, 0.8125rem, `--text-xs`, 0.04–0.08em, uppercase): functional term labels only. These are config table heads, rail section headings, the fact labels of the ticket header, and the PÚBLICO visibility tag.
- **Tape code** (M PLUS 800, 0.75rem; the wait in 700 at 0.85 opacity): URG / ALTA / NORM / BAJA plus the wait, with tabular lining figures. It is 0.8125rem in the ticket header.

### Named Rules
**The Three Territories Rule.** M PLUS Rounded 1c is for titles, ticket numbers, tape codes, label caps and the discard mark. Zen Kaku Gothic New is for everything else. Klee One is for the planner date line and the seal kanji, nowhere else.

## Layout

- **Shell:** a grid of `--rail-width` (12.5rem) plus the work area. At ≤63.99rem the rail becomes a sticky 3.5rem indigo top bar with a menu button and a drawer that slides on `--motion-pane`.
- **Inbox + detail:** at ≥80rem the detail pane (`--detail-width`, 28.75rem) sits beside the list. Below that, the detail replaces the list (phone: list full screen, then detail full screen with back, `j`/`k` and swipe to next).
- **Wide ticket (ADR-0068):** at ≥80rem «Ampliar» in the detail bar widens the open ticket over the whole workspace (`full=1` in the address, else the agent's last choice); «Reducir» returns to the pane. Two columns: the activity selector, activity and composers on the left; the header, notices and escalations on the right at `--detail-width`, sticky and scrolling on their own. Below 80rem there is no control and nothing changes.
- **Ticket detail:** a top bar, the header, then the conversation; no band of actions between them. The bar holds the way back (narrow screens), «Derivar» (secondary), «Más acciones» (`UiMenu`, `⋯`, only when it holds something: «Descartar…», «Restaurar ticket»), then «Ampliar»/«Reducir» (a picture, its word in the tooltip and for a screen reader), ▲ ▼ and the close X (wide screens, where these pictures are 36 px wide so the start of the bar stays free). Below 30rem the way back shows its arrow only and keeps its words for screen readers, so the bar stays one row at 390 px. A disabled «Derivar» says why on a muted line under the bar. The large seal has a column of its own at the left of the header (5rem) and the number, the subject and the customer are beside it: it never lies on a text. Under both, across the whole width, the header keeps each fact once (`TicketFields`), the label caps above the value: Tema has a row, then Prioridad, Equipo; Asignado a, Estado. From 36rem they lie in thirds (Tema takes two, then Prioridad; Equipo, Asignado a, Estado). An alias (ADR-0116) sits beside Tema, and the other four stay in pairs. Where two columns would not fit (a container of ≤15rem) the facts collapse to one. The tags close the header on one line of their own (`TagLine`): their count and «Editar etiquetas» beside the label, the chips that fit, and the rest behind «+N más», which unfolds them in place («Ver menos» folds them). Folded, a name longer than 15rem ends in an ellipsis; without tags, «Sin etiquetas» is said beside the label and no line is spent. A fact the agent may change is its control in place (compact selects that fill the cell; the topic is a select-looking button that opens the topic dialog); one they may not is text. A value that does not fit ends in an ellipsis, the whole of it in the options of the select or in its `title`. A refused move is listed under the facts, on the error ground, across both columns. The foot of the ticket is docked at the bottom of its one scroll, so it stays in sight while the header and the conversation scroll above it, with no nested scroll: a 1 px `--color-line` rule on the surface, no shadow. It holds «Responder al cliente» (`action`, the one main move of the view) and then «Nota interna» (`secondary`), side by side, and it follows what the agent may do: a specialist who may only add notes gets the note alone, and who may do neither gets no foot. A read-only mailbox keeps the way to its locked composer, which says why, as `secondary`, since the API would refuse that reply. While a composer is open the foot is gone and the composer's own actions, with «Cancelar» above it, are the only ones. In the wide ticket the foot closes the left column; on a phone it is docked to the bottom of the screen. A control reached with the keyboard stops above it (`scroll-margin-block-end`).
- **The seal and the number on scroll (`TicketDock`):** where the bar is pinned over the header (the side pane, ≥80rem), the large seal and the number ride up with the header and stay at the start of the bar: the seal goes from 72 to 28 px, its inner ring fades and its tilt ends at −5°, and the number goes from 24 to 15 px (down to 13 in a narrow pane; where not even that fits, it stays in the header). They follow the scroll, never a clock, and never cover a text of the ticket or an action of the bar. The seal is re-stamped as it lands. The short subject joins them only once the one of the header is under the bar, and only with 6rem of room for it. It is a picture (`aria-hidden`): the header keeps the text. Under reduced motion nothing travels: each one shows in the bar once its own is under it. A phone pins no bar, so it has none of this.
- **The same in the widened ticket (`TicketWideDock`):** the side column scrolls on its own and takes the header away, at the other end of the screen from the start of the bar. So nothing travels across the conversation: the seal of a row (28 px), the number (15 px) and the short subject come up in their place at the start of the bar, in line with the tabs of the activity. The seal and the number follow the header's seal as it goes under the edge of the column, and the seal is stamped once it is whole; the subject follows its own, never before them, and ends in an ellipsis before «Derivar». It is a picture too (`aria-hidden`). Under reduced motion each one shows whole once its own is gone, with no stamp.
- **Escalations in the ticket (ADR-0098):** between the header with its notices and the activity, in the side column of the wide ticket, a section titled «Derivaciones» with its count («1 abierta de 2»), so the tabs of the activity sit right on what they control. It shows only on a ticket that has escalations. The open ones come first and the closed ones last. Each is one flat row, a real disclosure (`TicketEscalationRow`: a button with `aria-expanded`, at least 44 px): chevron, team, `EscalationStateChip`, SLA badge and who took it. A row starts open only when the viewer must act on it (`mustActOnEscalation`: they can take or resolve it, or it waits for the help desk and they belong to it). A click overrides that and stays through the reads of that ticket and a reload (this tab's session); a row that opened by itself stays open after the viewer acts on it, so it never closes under them. Open, it says «Tomada por … · Nivel n · Abierta el … por …», the redirects only when above zero, «Motivo», «Última actividad», the actions, the composer, and «Abrir la derivación», the page with the whole timeline, which is the only place that shows the summary and the policy. The team is said once, in the row. A link to `#escalations` opens and focuses the one the viewer must act on, or else the first open one. **Weight:** the pane has one `action` at most. It is the reply's while the foot or its composer shows it; otherwise the first open row the viewer must act on holds it («Tomar», «Resolver» or the answer), and every other button here is `secondary`. **The waiting question:** for the help desk it comes first, with the composer, on the internal note's material and pin with the words «interna, no sale al cliente», never on the warning ground. On the escalation's page it sits in its place in the thread on the same material, with the same words.
- **What the customer read (ADR-0170 §4):** in the side column between the Linear issue and the custom fields, only when there is something: one closed line, the whole of it a button, with a book, «Leyó 3 artículos antes de escribir», a chevron and, only when some did not help, a warning triangle with «1 no resolvió su consulta». Every ticket starts closed. Open, one row per article behind a 1 px line: its title, a link that opens in another tab (leaving the ticket would drop a reply) and covers the row, under it the answer with its own picture and words (triangle «No resolvió su consulta», check «Resolvió su consulta», dash «No respondió»; one read in the academy answers another question, «¿Te sirvió?», so its words are its own, «Le sirvió, en la academia»), and at the end when it was read, muted. An article no longer published is plain text and its answer says so.
- **What is kept of a contact (ADR-0170 §10):** on the contact's page, after their tickets, one card per product where the agent has a role in Desk, «En la academia», with the last ten articles the contact opened there: a row per article with its title (a 44 px link into Dojo only while it is published), its answer with the mark and words of the ticket's section, «Completado» and the moment, in columns where the card has 44rem and stacked below that. The foot says that readings are erased by themselves after twelve months. For who administers the product, who sees all that is kept, it says so of exam attempts too, and that the rest stays until they erase it, beside a quiet «Borrar estos datos», confirmed in a dialog that says how much is kept. Once the readings are gone and something else remains, the administrator's card says what in one row; nobody else gets a card without readings. A card shows only with something to say, so its absence means that there is nothing; a failed read is said once, with «Reintentar»; after an erasure the card stays to say so and takes the focus. When there are several cards, the product is in each one's name for a screen reader.
- **The articles of Dojo (ADR-0170 §3, §9), `/dojo`:** one row for the title, the search by title or by who is in charge (in the middle, 32.5rem at most) and «Nuevo artículo»; no context line nor description. It opens with «Por hacer», for who writes and only when there is something: up to three cards (a review due, an article of nobody for an editor, unpublished changes, the most asked topic without an article, with the tickets of its subtopics), each with a mark, a title, a sentence and one `secondary` link. Under it, the topics at the side (`ArticleTopicNav`, in the tree of «Formulario», `TopicTree`: «Todos» and the topics with how many articles each holds, their branches folded, and a search by name from eleven topics; under a line, apart from what scrolls, «Sin tema» and the views that hold something; the current one on the selected wash; at a desk it stays in view, bounded to the window) and one white card with a group per root topic: a sunken head with the topic and its count, then a list of flat rows (title, subtopic, tags, mark and name, when), no column titles. A topic without articles stays, with its tickets of the last 30 days for who has a role in Desk there and «Escribir el primero». What a search finds is one group, «Resultados», with each article once however many topics it has, and all of them said: beside the title when they hang from one root topic, a line for each root topic under it otherwise («Acceso › Login, Registro»), or «Sin tema»; a search in a chosen topic stays under the head of that topic. On a phone: title and «Nuevo», «Por hacer» as one card that shows one thing at a time («1 de 3», «Siguiente»), the search, and groups whose head opens and closes them (the first two open, a closed head on the white of the card), with the views as closed groups after the topics (of them, a search keeps only the archived ones it finds, after «Resultados»); under the title of a row go its tags and its topic. With no article yet, beside Tasu at work, «Lo que más preguntan»: up to five topics with tickets, each with «Escribir»; without a role in Desk, one card with its sentence and «Escribir el primero».
- **An editor of an article of Dojo (`ArticleEditor` in `EditorFrame`):** the article is written on the sheet the customer reads (`ArticleSheet`: white, 47.5rem at most, centred on the canvas). The bar says «Artículos» (the way back), the product when it is not the one in use, the state tag, «Con cambios sin publicar» and the state of the work («Sin cambios desde hoy, 14:53», «Cambios sin guardar», «Guardado», why a video is waited for); at its end the switch «Escribir» / «Como lo ve el cliente», «Más acciones» as an icon, «Guardar borrador» and «Publicar», the page's only `action` (an author has only «Guardar borrador», as `action`; an archived article only «Restaurar»). On the sheet the title and the summary are written where they are read (`SheetField`), a line, and the text, which grows with the page: no box and no scroll of its own. Its toolbar (`RichTextEditor`, `layout="sheet"`) is a card that floats over the sheet and stays right under the bar, however tall the bar is, with 40 px squares and a divider between groups: «Estilo» (normal text and the headings), bold, italic; link, the two lists; image, video, table and «Aviso» (the three callouts); «Más herramientas» holds the rest and what does not fit. Its layers open downwards. The caret is never left behind the toolbar, nor behind the actions at the foot of a phone. Each word is in the same place and of the same size written and read; where the side is beside the sheet, this one does not move either: the row of the toolbar stays, empty, while it is read. An empty sheet says where to write in each of its three places; a press on its blank part puts the caret in the text; the character count shows from 90 % of the limit. «Como lo ve el cliente» draws on the same sheet what is written now, saved or not; the editor stays behind it, with its undo, its caret and its video on the way (one that does not get there is then told in a toast too). At the side (`ArticleSide`), in tabs that stay in sight: «Detalles» (`ArticleValidity`: «Próxima revisión», «25 jun 2027, a cargo de …», «Sigue vigente», «Cambiar»; `ArticleTopics`: a chip per topic with its whole path and a cross, and «Elegir temas», which opens under them the list with its search and «Listo»; the language; `ArticlePlaces`: where the customer finds what is published, in sentences), «Examen» (`ExamCard`, for who publishes) and «Actividad» (who published and edited last, who completed it, the published versions). A new article has only the details, with no tabs. The sections are of one column with a line between them, not cards. Below 60rem of its own width the side is a third view of the switch, «Detalles»; on a phone the switch goes with the page, not in the bar. A wrong field opens the view or tab that holds it and takes the focus; what the API refuses without a field is said under the bar. Who else has it open, a conflict and «it moved on» are notices over the sheet. Whoever only reads gets the same sheet with the facts beside it.
- **Languages of an article (ADR-0172):** at the head of the text, the flag and name tabs (the original first) say in words what each language still needs. Each keeps its own sheet, draft, saved state and conflicts, also while the other is shown; topics, review and the rest of the side are of the article. A translation behind the original says so over the text, with the original to open and «Sigue al día».
- **The frame of an editor with its bar (`EditorFrame`), of an article and of a path:** a white bar that stays at the top (the way back, the state tag and a short fact; at its end whether there is something unsaved and the actions, «Archivar» quiet, «Guardar borrador» secondary and «Publicar» primary, «Guardar» primary once published, «Restaurar» alone while archived), the error of the form under it, then what is written on the canvas and, at its side, a white column with a line between them. Under 60rem of its own width the side goes below. On a phone the bar keeps the way back, the state and the fact, and the actions go to the foot of the window. What takes the focus stops under the bar and above the actions. What a save finds that somebody else saved meanwhile (a conflict, «it moved on») is a notice over the page, and it takes the focus: whoever saves may be far below it, or in the «Detalles» of a narrow article, which give way to the sheet. The page has no header of its own once it is ready: its `h1` is the saved title, read but not seen while the fields are there.
- **A video of an article (ADR-0170 §1).** To be read (`ArticleVideo`), it is a sunken box as wide as the text with its title and one `secondary` «Reproducir video · 1:30»; nothing of it is asked for before it is pressed. Playing, it is the browser's own player with the 12px radius, never taller than 30rem, and under it the title and the compact «Calidad». In the text that is being written (`ArticleVideoBlock`) the box holds its button, the title in a field and a quiet «Quitar el video». On its way (`ArticleVideoUpload`) it never covers the text: a dashed line in the text says «Aquí irá el video», and a sunken box under the field says the step in words, the percentage beside it and a native `progress`, with the title in a field and a quiet «Cancelar». The box comes into view by itself. When it fails, the box turns into the error with «Reintentar», left out when it would end the same way, and «Descartar». The foot of the page says why «Publicar» waits.
- **Learning paths (ADR-0170 §5), `/dojo/paths`:** one card per path, in the order of the API: its title as the link, its state tag and, at the end, who completed it («3 personas la completaron», «Nadie la completó todavía», «Sin artículos todavía»; a draft says nothing of people until somebody did). Under them its steps joined by a line, six equal columns: a numbered circle per article with its title («Sin publicar» with its icon when the customers do not read it), then «Examen» with its questions and «Certificado» «con nombre». Past six, the first articles, one step with how many more, and the two endings; where the card is narrower than 40rem the steps go down it. A path without articles has a dashed box with «Agregar artículo», which opens its editor ready to choose one. The archived ones wait in a closed disclosure at the foot. With more than six paths a search by title sits in the row of the page title and looks in all of them. **Its editor** (`EditorFrame`) is built as it is walked: title and description written where they are read (a field with an edge only under the pointer or the focus), then the steps joined by a line: a card per article (title as the link, topic, state tag, or «Cambios sin publicar», ↑ ↓ and a cross at 44 px), «Agregar aquí» between two and «Agregar otro artículo» after the last, which opens in place the search by title of up to eight and puts the chosen one there (Escape closes it); then the exam step with «se aprueba con N correctas» and «Editar» or «Agregar», and the certificate step. At the side, «Como la ve el cliente» (`LearningPathPreview`), a picture that cannot be pressed, with only what the customers read now, then the note of the state, who changed it last and whoever completed it. There is no dragging: the arrows are the whole control. Every change is said to a screen reader, and the focus stays where the next one is made.
- **The exam of an article or a path (ADR-0170 §6), `/dojo/articles/:id/exam` and `/dojo/paths/:id/exam`:** a page of its own, because it is written and saved apart from the text. A card (`ExamCard` beside an article, a step of the way in a path) says whether it is on, how many questions it has and the mark that passes it, and leads there with a link. The page has no header of its own once it is ready: crumbs («Artículos › title › Examen», the first two links) and, at the end of their row, the state tag and one muted line with how people did. Under them, three cards. The index (18rem, `ExamIndex`): «Reglas» with its summary, one row per question (its text in two lines at most, and how many missed it once somebody was asked) and «Agregar pregunta»; the open row is washed with `--color-selected` and has `aria-current`, a row with something to correct says «Falta algo» with a warning mark, and one that at least half missed (two people or more) is bold with that mark. The centre: the open question (`ExamQuestion`: «Pregunta n de m» as the `h1`, ↑ ↓ and the bin as icon buttons, a warning box when it is often missed, its fields and «Abrir el artículo») or «Reglas» (`ExamRules`; whether customers are asked for it is a checkbox, not a switch, because it is saved with the rest). The third (20.75rem): beside a question, how the customer sees it (`ExamPreview`, a picture that never says the answer); beside the rules, «Cómo les fue» with counts only, who passed it and who changed it last. From 64rem of its own width the three stand side by side, from 44rem the third goes under the centre, and below that they are steps: the index alone, then what was chosen in its place with «Todas las preguntas» back; the focus goes to the `h1`, and back to the row. A save that finds something wrong opens the first that has it and goes to its field; one that finds what somebody else saved meanwhile goes to the notice at the top. The bar of the editor runs across the foot of the page, with «Nadie pierde lo que ya aprobó.» and «Guardar».
- **Who completed it (`CompleterList`):** a card (in the «Actividad» tab of an article) with how many people, then each one's name and day, the last one first, and «Ver más». The name links to the contact only for who has a role in Desk there. A draft has no such card: nobody could complete it. The page of an exam has the same card for who passed it.
- **The certificate (ADR-0170 §7):** a checkbox in the exam of an article (`CertificateOption`), never a switch, because it is saved with the rest; under it, one muted line says who gets it and that it proves what an account did, not who was at the screen. In a path it is a switch (`PathCertificateStep`), as one more step, with the same muted line («A nombre de quien complete la ruta. Prueba que la completó su cuenta, no quién estaba frente a la pantalla.»), and it is saved with the rest like everything on the page. While the academy has no name, one that is on says in a compact warning that nobody gets it yet, and who sets the name; it never stops a save. In «Quién lo completó» each person has under their day «Certificado emitido el …» and a quiet «Anular», at the end of that line or under it where it does not fit. Annulling asks for a reason in a `ConfigDialog`; then the line says when and why in the place of the button, and takes the focus. It is the same muted ink as before: an annulled certificate is a fact of the list, not an alarm.
- **Publishing over what somebody completed:** when at least one person did, «Publicar» asks first, in a dialog, how many they are and whether the change matters, with a box that starts off. With nobody, it publishes at once, as before.
- **Indicators of the articles (ADR-0170 §3, §4), `/dojo/indicators`:** it answers «what do I write» and «what do I improve» before it gives figures. The head says it in one line, «En estos 30 días hay 2 temas por escribir y 3 artículos por mejorar.», told again to a screen reader when it changes (while the period is read it says what the page is for), with the date range at the end of the row (`ConfigPageAction`, `hideLabel`), under the title where it does not fit. Then two cards (`IndicatorCard`), 1fr and 1.35fr from 56rem of the page's width, «Qué escribir» first: a tinted square with its icon (action for writing, warning for improving), title, what the list is, and rows with a line between them, the action at the end, named with the article or the topic. Five rows at most, then «Ver los otros N», which moves the focus to the first it brought. A card with nothing to say uses one sentence, never Tasu; a failed or pending read of the topics concerns that card only, and whoever has no role in Desk in the product has no «Qué escribir», so the other card takes the whole width. Then one card with four figures (`IndicatorFigures`), in a row, two by two or one by one as the page narrows: each share says of what («12 de 18»), whoever left without answering is said apart, and with nothing to count the figure is words, never «0 de 0». Last «Artículo por artículo» (`IndicatorTable`), closed until «Mostrar la tabla»: one table, the widget's and the academy's columns under their own names, never added up; an article with no answers shows a dash and «Sin datos» for a screen reader, never 0 %; it scrolls sideways inside its card, a region the keyboard reaches. With nothing published and nothing counted, one empty state takes the place of the figures and the table, under «Qué escribir». No chart.
- **Settings of Dojo (ADR-0170 §4, §7, §8, §10), `/dojo/settings`:** for the product's administrator. First «Puesta en marcha» (`AcademyStart`), a card with what is missing for the academy to work: «3 de 4 pasos listos» and an ordered rail of steps (publish articles, turn the suggestions on, open the academy and, only in a self-hosted installation, give the certificates an address), each with its title, «Listo» or «Pendiente» for a screen reader and one muted line. A done step is a green mark with a check, a pending one an ochre mark with its number; the line after a done step is green. Across where the card has 44rem, down with the line at the left where it does not. Only a pending step that can be done on the panel is pressed (its title in the action ink): «Artículos», or the dialog of the suggestions or of the academy. With every step done there is no card, and none while the number of published articles is not known. Then four summary cards («Configuration as summary cards»), two columns from 48rem of the page's width: «Sugerencias en el widget», «Academia» (with «Nombre» and «Dirección»), «Certificados con enlace público» (with a warning-marked line where the links have no address of their own) and «Avance por empresa» (with who sees it, as a `fact`), each with its state in its own word («Encendidas», «Abierta», «Sin dirección»). Each card has one dialog (`SettingDialog`): the switch with its hint (`SwitchSetting`) or the two fields, and the longer sentences (what the links begin with, the advice for a self-hosted installation, how the product marks who sees the progress). Nothing is saved until «Guardar»; «Guardar» with nothing changed only closes. It opens from the quiet «Configurar» or «Cambiar» in the foot, or, off, from the first-use moment («Encender», «Dar una dirección»), the switch already on. An address that is not a whole `https` one is refused under its field. The focus returns to what opened the dialog, or to the card's action when that is gone. «Certificados con enlace público» also has «Personalizar el certificado» in its foot, on or off, which opens the page below.
- **Design of the certificate (ADR-0170 §7), `/dojo/settings/certificate`:** for the product's administrator, under «Configuración», with the way back to it. «Certificado», with «Cambios sin guardar» and «Guardar cambios» in the head: everything is one draft, saved whole, and leaving with changes asks. Three cards of choices and the preview: «Logotipo» (the brand's, on the ground it will have; «Cambiarlo en Marca» only for who can open that page; then «Encabezado», three option cards), «Estilo» («Marco», three option cards, and the «Medalla» switch) and «Textos» (the title under the tabs «Español» and «Inglés», and the signature). The option cards draw a small sheet with the brand's colours and what else is chosen. A limit passed, or a role without a name, is said at its field. Without a name for the academy a notice says that no certificate is issued and links to where it is given. «Vista previa» (`CertificatePreview`) draws the sheet of the public page in the language of the open tab, «Vigente» or «Anulado», «Computador» or «Teléfono» (a phone starts on «Teléfono»): paper stays white in the dark theme, the words never go under 12 px, and its code opens nothing. Two columns from 60rem of the page's width, the preview staying in sight; below that one column, the choices first and the preview last.
- **Rows of a list:** `--row-height` 2.75rem one-line rows in a fixed-layout table. Where the list marks tickets for a bulk action the box leads, in a column of its own at every width, never over the tape: the priority code stays in sight on hover, focus and selection. The whole cell is the box's target (at least 24 px; 44 px, `--tap`, on a phone).
- **Rows of the inbox (ADR-0159 §3):** `--row-height-ticket` 3.5rem, two lines, and every fact in one place. Box (2.75rem), Prioridad (the tape with its code only, 5rem), Ticket (the column that gives way: the subject in 700 on the first line, always at the same x; under it the number, the channel, «Empresa · contacto» and the first tag, muted), SLA (the badge and, under it, which clock it is, 11.75rem), Estado (seal and word, 12.5rem), Asignado (mark and name, or «Asignarme» in one press, 10.5rem), the custom fields chosen in «Vista» (8rem each), Último mensaje (how long ago and how many messages, 7.5rem) and `⋯`. The excerpt shows only where a ticket has no subject. With custom field columns the table scrolls sideways inside its sheet, never the page. **Density (ADR-0102 §5):** the table follows the agent's preference, set in the profile or in «Vista», one preference in two places. Compact is `--row-height-compact` rows (`--control-height`, 36 px) with the number and the subject on one line. On a phone the density changes nothing. The profile offers both as option cards with real-scale previews.
- **Status tabs (`StatusTabs`, ADR-0159 §2):** on the head of the inbox's sheet, `--row-height-tabs` 3rem: «Activos» first (the four open categories; the inbox opens there), then one per category with its seal and its count. «Resuelto» and «Cerrado» have no count, since they grow without end, and none has one while a text is searched. They are toggle buttons, not a `UiTabs`: they filter one list. The current one is 700 in ink over a 3 px `--color-action-text` line. Marking tickets puts the selection bar in their place at the same height, so the list never moves under the pointer.
- **Filter line (`InboxFilters`, ADR-0159 §1):** one line over the list, in this order: the search, «Vencidos» and «En riesgo» with their counts (toggles; the second leaves out the breached ones, so the two never count a ticket twice), the filters Asignado, Prioridad and Tema, and «Más filtros» for the rest, which join the line while they have a value. A filter that is on says its value on its own button, on the selected ground, with a × beside it that takes it off: there is no row of chips. «Limpiar» closes the line when something is on. What does not fit goes to a second line. How the table looks (density, columns) is no filter: it is the «Vista» menu in the page's head.
- **The board (`KanbanBoard`, ADR-0064, ADR-0159 §4):** one column per status, 16 to 26rem, each with its seal, its name and, under it, how many tickets it has and how many are breached. An empty column is a 2.5rem strip with the seal, the count and the name written down it: it is still a place to drop, it widens to 7rem while a card is over it, and it opens on a press or when a ticket enters it. A card is a white raised surface with no coloured edge: the tape with its wait, the number and the box; the subject in two lines; «Empresa · contacto»; the first tag; and a foot with the SLA badge, the assignee's mark (or «+» to take it) and `⋯`. While a card moves, the columns it may go to have a dashed action edge and the others fade.
- **Escalation queues (`EscalationQueueView`, ADR-0161):** «Derivaciones» and «Mis derivaciones» are one view on the inbox's own pieces (`components/queue`: the head, the filter line, the sheet with its tabs, the row, the card, the head that orders). Tabs: «Abiertas» first (the queues open there), then one per state; «Resuelta» and «Devuelta» have no count. Filters: «Vencidas» and «En riesgo» with their counts, then «Asignadas a mí» and Equipo in the queue, or «Asignadas a mí» and «Derivé yo» in the other, which exclude each other. Row: Prioridad (the tape with its code), Ticket (the subject; under it the number and its «+N», the product in «Mis derivaciones», the topic and the first tag), SLA (the badge and, under it, «Tomar» or «Resolver»), Estado (`EscalationStateChip`, a word in a box and never a seal, and how long ago it opened or closed), Equipo (the name and the level), Responsable (mark and name, «Tomar» in one press, or «Sin tomar» for who cannot) and `⋯`. Nothing of the customer is in a row or a card.
- **Order by column (`ColumnHead`, ADR-0161 §5):** every head that can order a list is a button: the first press orders, the second turns it around, the third goes back to the order of the screen. An arrow and `aria-sort` mark the one in force. A head that can change nothing (SLA in a closed tab, Estado in a tab of one state, any while a text is searched) is plain words. «Orden» offers the same, for the board and the phone, which have no heads.
- **Container queries drop columns, not breakpoints.** The page's `queue` container decides, for the inbox, its filter line and its tabs. At ≤76rem Estado, Asignado and Último mensaje narrow. At ≤70rem the SLA goes over the status in one column and the name of the clock goes. At ≤62rem (the list beside an open ticket, about 47.5rem at 1440px) Último mensaje, the tags and the assignee's name go: the mark stays, or «+» to take the ticket, so the subject keeps about 350 px. In the escalation queues it is the same, with two differences: the name of who has it goes at ≤62rem (nobody is the empty dashed ring) and the team at ≤54rem. There the tabs lose their seal and keep the name and the count, and the filters fold behind «Filtros», which says how many are on and opens them in a sheet, with the search, «Vencidos» and «En riesgo» left on the line. Every fact that leaves the row stays in the ticket beside it.
- **Phone:** in the inbox and the escalation queues each row is a block (the tape with its wait, the number and the SLA badge; the subject in two lines; the channel, company and contact, and the first tag; the status, the assignee and `⋯`), the tabs are a native «Estado» select, and «Filtros» opens a sheet from the bottom with the order of the list and every filter, 44 px each. In the other lists a ticket is a three-line block. The table head is kept for assistive technology only. Configuration tables reflow into labelled blocks. The board scrolls sideways one column at a time and a card moves with its menu.
- **Verified widths:** 390 px and 320 px (reflow without horizontal scroll).
- **Target layout (decided 2026-10-20, built in later steps):**
  - **Sections and sub-navigation (decided 2026-10-29, replaces the grouped rail of 2026-10-20; the row above the title replaces the side column, approved 2026-11-05).** The work views (Bandeja, Asignados a mí, Sin asignar, Descartados, Triage, the escalation views, and «Búsqueda de tickets» for the organization's administrator) stay on top. Under **Producto** and **Organización** the rail has one link per section, never a disclosure: Producto is Equipos, Identidad de clientes, **Tickets** (Estados, Flujo, Temas, Formulario, Etiquetas, SLA, Automatizaciones), **Respuestas** (Envío de respuestas, Respuestas rápidas), **Canales** (Casilla de correo, Slack, Widget) **Satisfacción** (Encuesta, Informe) and **Informes** (Tiempo en estado; the product's later reports join it); Organización is **Productos** (Productos, Apariencia del widget), Personas, **Acceso** (Proveedores de identidad, Claves de API), **Integraciones** (Instalación, Casillas de correo, Slack, Gmail; in hosted mode only Casillas de correo), **Migración** (Zendesk) and Retención de datos. Directorio (Empresas, Contactos) keeps its links. A section shows only the pages the agent is entitled to and that exist, is left out with none, and its link leads to its first page; the link is the current item (`aria-current`, the coral edge) on every page of the section. A section page with more than one page carries the section's sub-navigation, drawn by the layout. From 48rem up it is one row above the page's title, starting where the title starts: the section's name in bold in the title face, then its pages as links in muted ink, at least 44 px high (`--tap`), that turn action indigo and underlined on hover, and at the row's end the product's name («Organización» on a section of the organization, which is about no product). The current link is bold ink with a 6 px action-indigo dot ahead of it, `aria-current="page"`. The row is an index, not `UiTabs`, which a page may still use under its title: no underlined current link, no rule, no surface, no shadow, no colour per section. It stays pinned while the page scrolls, on the canvas's ground, under the rail's strip (under the top bar below 64rem), and the root's `scroll-padding-top` follows its height, so it never covers a focused control; 8 px above its links keep their focus ring clear of the strip and the top bar. Links that do not fit wrap inside the row, which grows (Verified widths: no horizontal scroll; the Tickets row takes one line at 1440 and wraps to two at 1024 and 768); nothing scrolls sideways or hides. On a phone a native select takes the place of the links, across the width and 44 px high, reading «Tickets: Estados», its label for assistive technology only; then the product's name, then the title. It is not pinned: the top bar already holds the top of a small screen. The title starts at the same x on every page, with or without the row (224 px at 1440 and 1024), and `ConfigPage` has no maximum width, so the content takes the work area less its inset (1192 px at 1440, 776 at 1024, 720 at 768) and every page ends at one right edge. A section with one page shows neither. «Respuestas rápidas» is one page with a scope filter (`UiTabs`: Producto, Equipo, Mías, only the scopes the agent may manage) under the header, its scope in the address (`?scope=`); the former team and personal addresses redirect to it. Built: `SECTIONS` and `navigationSections` in `utils/navigation.ts`, the section links in `AppRail`, `SectionNav` in `components/shell/`, the layout's section frame.
  - **Configuration as summary cards.** A configuration page is a column (or a two-column grid at wide widths) of raised summary cards. Each card has a title, one purpose line in muted ink, a state tag (the Word-And-Mark State Rule) at the head's trailing edge, and its own action in the foot (`secondary` or `quiet`). The page's main action lives in the `ConfigPage` header as the one `action` button (the panel that owns it wraps it in `ConfigPageAction`, which teleports it there); a card never repeats it. On a page with no row of its section, a muted context line above the title says where the screen is (its section, then the product; «Organización» and its section for the organization's pages; a section of its own names only the product), in plain words, not label caps; the row says it on the others, so the line goes there; the description under the title stays in every state (loading, error, refused). A card that is off or not configured yet shows the first-use moment inside it (Tasu at-work, a sentence when the purpose line does not already say it, the action that sets it up); its editor stays hidden until that action is pressed, and opens prefilled with the default text, still off until saved (decided 2026-10-20).
- **Spacing:** a 4 px rhythm (`--space-1`…`--space-7`: 4, 8, 12, 16, 24, 32, 48 px). Cells use 8/12 px padding. Targets use `--tap` 2.75rem. Compact controls use `--control-height` 2.25rem.

## Elevation & Depth

*Decided 2026-10-20 (direction «A · Capas»). It supersedes the flat-paper direction, in which only floating layers carried a shadow.*

The world is a planner in layers. Depth comes from where a thing sits: the rail behind, the canvas tucked under it, the work surfaces on the canvas, the open ticket above them, and the pop layers above the page. Every layer above the canvas is white; its shadow, tinted with the rail's indigo and never black, says its height. Lines stay for what is inside a layer (rows, card heads and feet).

### The dark exception (ADR-0097 §8)
A shadow barely shows on a dark ground, so in dark the rule turns around: **a higher layer is a lighter surface with a faint edge**, and the shadow only reinforces what floats. From back to front: the indigo rail `#101a3d`, then the warm canvas `#161412`, sunken `#1b1916`, surface `#201d1a`, pane `#2a2621`, pop `#322d28` (ADR-0100: the rail is told by its hue, not by being the darkest). In light the pane and the pop tokens are the white surface, so nothing changes there. A layer declares `--color-surface: var(--color-surface-pane)` (or `-pop`) on itself, so what lies on it (a field, a seal's tint, a card) takes that surface too. A new pop surface does the same. The faint edge is washi ink at 8 % instead of indigo at 6 %. The shadows stay three, a warm near-black of the sumi, never pure black.

### Shadow Vocabulary
- **Raised** (`--shadow-raised`: `0 1px 2px rgb(23 37 84 / 0.06), 0 6px 16px -6px rgb(23 37 84 / 0.12)`): the surfaces on the canvas. The inbox sheet, a configuration card (`.cfg-card`), a section or table, a message in the conversation, a state card. An internal note carries no shadow: its amber paper and pin tape say what it is.
- **Pane** (`--shadow-pane`: `0 2px 4px rgb(23 37 84 / 0.06), 0 22px 44px -14px rgb(23 37 84 / 0.26)`): the open ticket pane beside the list, the highest layer of the page. In the wide ticket view the side column is raised, not a pane.
- **Pop** (`--shadow-pop`: `0 12px 28px rgb(23 37 84 / 0.22), 0 2px 6px rgb(23 37 84 / 0.12)`): above the page. Dialog, menu, product switcher, multi-select group, toasts. The screens before sign-in are no longer a card on Pop: they are the «Agenda abierta» frame (see Components).

A raised or pane surface takes the faint edge (`--color-line-tint`, indigo in light and washi ink in dark) and `--radius-card` corners; a pop layer keeps its own radius.

Drawn rings that are not elevation: the seal's inner ring (`inset 0 0 0 2px surface, inset 0 0 0 3px seal`) and the rail's current-item edge (`inset 3px 0 0 coral`). The spine of the sign-in frame is a drawn shade too: `--color-spine` fading to transparent over 14 px on the paper where it meets the cover (10 px under the phone's strip). It is not a fourth shadow and lies on nothing else.

### Named Rules
**The Three Heights Rule.** There are exactly three shadows in each theme: raised, pane and pop, each for the surfaces listed above. A new surface takes one of them; it never invents a fourth, never stacks two, and never uses a black shadow.

**The Flat Row Rule.** Rows inside a list or table carry no shadow and do not lift on hover or selection. A selected row is a wash. Keyboard focus is the ring. A chip, a control, a tape and a seal carry no shadow either.

**The Plain Canvas Rule.** The ground under the work area is one flat colour (`--color-ground`), tinted towards indigo in light and a warm sumi in dark (ADR-0100), never a grid, a texture or a gradient: a pattern competes with dense text and separates nothing. The rail runs on as a thin strip (`--work-inset`, 8 px) across the top of the work area and stays there while the page scrolls; the canvas tucks under the rail and the strip with its top-leading corner rounded by `--radius-work` and a 1 px light inner edge (`--color-work-edge`, a drawn line, not a shadow). On the phone's top bar there is no strip and no corner. A section, table or card on it is a white surface (`--color-surface`) with the raised shadow, the faint edge (`--color-line-tint`: indigo at 6 % in light, washi ink at 8 % in dark) and `--radius-card` corners (`.cfg-card` for a configuration section that is not a table; the inbox list is one raised sheet). A table has a sunken head row (`--color-surface-sunken`), a 1 px `--color-line` between rows and the sunken wash on the row under the pointer; no zebra stripes.

## Shapes

Gently rounded controls (12px `--radius-md`) for buttons, inputs, dialogs, rail items and messages. Raised surfaces and the ticket pane use 14px (`--radius-card`); the work area's corner under the rail is 20px (`--radius-work`). Tighter corners (6px `--radius-sm`) for selects, chips, notes, the discard stamp and small refusals. Two silhouettes break the rectangle, and each is reserved for one job. The tape has zig-zag cut ends (two 5 px teeth per end, `clip-path`). The seal is a perfect circle tilted −5° (row) or −7° (large). Hand-placed materials sit slightly crooked: the note's pin tape at −2° and the discard stamp at −1.5°. Refusals and absences are plain gray with a dashed edge; there is no hatch (removed 2026-10-20, 55ee8afa).

## Components

### Buttons (`UiButton`)
- **Shape:** 12px radius, min-height 44 px, 8/16 px padding, weight 600. Background transitions over `--motion-quick` 150 ms.
- **action:** indigo fill (`--color-action`), white text. Use it for the one main move of a view.
- **secondary:** the surface with an indigo edge and text (`--color-action-text`). Use it for parallel moves such as workflow transitions ("Mover a"). Hover is sunken.
- **quiet:** transparent with indigo text (`--color-action-text`), for low-weight moves ("Descartar…", "Actualizar").
- **link:** underlined indigo text (`--color-action-text`), ≥24 px wide, for inline navigation-like actions.
- **icon:** a 44 px square in muted ink. It needs an accessible name.
- **rail:** full-width, white on the rail.
- **blocked:** a move the API refused. It is blocked-bg with a dashed control edge, and the reason as a sentence under the label. It is not pressable. Disabled is 0.6 opacity. Busy is `aria-busy`.
- **The link form (`href`):** an `<a>` in the button's shape, with the same looks and the same focus ring, for a full navigation on purpose, where the server answers with a redirect (a sign-in provider), never a router link. A link is never busy, disabled nor blocked: a move that can be one of them is a button. A filled one is in the catalog, so the focus-ring check reads it.
- **Sign-in providers (the weight rule):** one provider is the view's main move, the action fill; with two or more, all are secondary, because choosing one is a parallel move and none is «the» main one. The sign-in uses the link form; the setup screen, whose providers are buttons of its form, follows the same rule. After a refused sign-in that offers «Probar con otra cuenta», that link is the action and every provider steps back to secondary.

### Inputs / Fields (`UiInput`, `UiSelect`, `UiMultiSelect`, `UiCheckbox`, `UiFieldHelp`)
- **Input:** label above (0.875rem, 600), white, 1 px control edge, 12px radius, 44 px min-height. Hint in muted ink. A number (the widget's radius in px) is `type="number"` with `min` and `max` through `controlAttrs`, never a slider; its model stays a string.
- **Error:** a 2 px edge, the pale red ground (`--color-error-bg`, `--color-error-line`), and a 600-weight sentence. Never colour alone.
- **Select:** always a native `<select>`. It uses the icon set's chevron drawn as `--chevron-down` (`--chevron-down-on-rail` on the rail), 2.25rem high, 6px radius, and `field-sizing: content`. The taller select is a page's navigation on a phone, a section's or a wizard's steps, 44 px and across the width.
- **The list of `UiSelect`:** with a mouse, where the browser has it, `appearance: base-select` with `<button><selectedcontent>` where an option has a mark: a floating list on the Pop layer, at least as wide as the select, at most 28rem and inside the screen, scrolling past 18rem, the chosen option on the selected wash with a check at the line's end, a disabled one muted, a long word wrapping whole, each line 2.25rem high and 44 px (`--tap`) below 48rem. It stays a real select: same keyboard, same combobox for a screen reader, same `selectOption`. Elsewhere it is `appearance: none` and the system's list: a touch screen keeps the phone's own picker (`base-select` would replace it), and a browser without `base-select` (Firefox) shows the words alone. The raw selects of the rail and of the SLA forms stay `appearance: none`.
- **Marks on options (Word-And-Mark):** an option may carry a `mark` beside its word, never instead of it: `StatusSeal` for a status or a status category, `PriorityTape` for a priority (the seal only for status, the tape only for priority), or `UiAgentMark` for a person: their image when they have one (ADR-0102 §2, 64 px through the BFF, `alt=""` beside the name), else their initials in the tone of their id (Agent tones; a mark that names no agent stays neutral), a plain disc in that tone when their name gives none, an empty dashed ring for nobody. Other options are text only. The glyph is generated content (`attr()`), so the text of an option is always its word: what a screen reader says, what a system list shows, what a test chooses by label. The inbox's `StatusPicker` and `AssigneePicker` wear the same marks through `UiSelectMark`.
- **Help:** `UiFieldHelp` is a click/keyboard toggletip beside the label, or with its word in sight (`word`) where it stands in a bar with no label, as in the workflow canvas; the phone keeps the mark alone. It never opens on hover.
- **Multi-select:** `UiMultiSelect` picks several values of one list (the inbox filters). Its button looks like a select (same height, edge, radius and chevron) and says what it filters and what is chosen: the short name, `Name: value` for one, `Name (n)` for several. It opens a white floating group of `UiCheckbox` rows with Pop, named in full, at least 14rem wide and scrolling past 18rem, with a «Quitar selección» row under a line when something is chosen. It is a `UiMenu`: arrows/Home/End move, Space checks, Escape closes and returns the focus, a press outside closes. A group of checkboxes, never a listbox. The filters of the inbox do not use it since ADR-0159: they are filter buttons (below).

### Option cards with preview (`UiOptionCards`)
For a **visual preference only** (the inbox's density and layout on «Mi perfil»): the agent chooses by seeing. Any other choice is a `UiSelect` or a radio list; a configuration state is never one of these.
- **Anatomy:** a `fieldset` whose `legend` names the choice (Label, 600), and one card per option, side by side and wrapping (`flex: 1 1 18rem`). A card is a `label` holding a real `input type="radio"`, the option's word (700) and a hint in muted ink (`--text-xs`, the radio's description), then its preview under a 1 px `--color-line` edge with `--radius-sm`.
- **The preview** is drawn from the panel's real pieces at their real scale (the density's rows use `PriorityTape` and `StatusSeal` at 56 or 36 px), or a sketch in the canvas and surface tones (the layout). It is `aria-hidden`: the word and the hint say the option.
- **States:** at rest the surface with a 1 px Control Edge and `--radius-md`; under the pointer the sunken wash; chosen, a 2 px `--color-action-text` edge (the padding gives back the pixel, so nothing moves); keyboard focus, the 3 px ring on the whole card (`:has(input:focus-visible)`), never on the radio alone. No shadow: a card is a control (the Flat Row Rule).
- **Keyboard:** a plain radio group: Tab reaches the chosen one, the arrows move the choice.

### Color field (`UiColorField`)
A color the admin sets (the widget's appearance, ADR-0107). The hex text field is the source of truth for the keyboard and a screen reader; the swatch beside it is a second way.
- **Anatomy:** the label above (Label, 600), then one row: a 44 px swatch (the native `input type="color"` on the Control Edge, named «Elegir {label} en el selector de color») and the text field in the code face (`--font-mono`), as tall as an input, up to 12rem and across the width on a phone. A hint in muted ink under it.
- **Writing:** what is typed is reported as typed. Leaving the field writes `#rrggbb` in lower case (`8D95A8` and `#abc` are read too); a value that is still no color is the field error (the 2 px edge, the pale red ground and «Escribe un color en formato #rrggbb…»), never written. The swatch keeps the last color meanwhile. An `error` from the caller (the API's refusal) wins.
- **The contrast line:** under the field, its words and a mark: a green check with «Cumple 4,5:1», or an amber triangle (`--color-warning-line`) with «1,6:1, se recomienda 3:1.» in 600. Contrast is a recommendation, never a refusal (ADR-0119): a colour below it is saved, and the line is a warning, never the field error (no 2 px edge, no red, no `aria-invalid`). Never colour alone. A suggestion («Usar #8d95a8», secondary) writes the passing color and gives the focus back to the field.
- **On the «Widget» pages** (a product, a group, the organization), the warnings come from the API with every read and save, so a colour saved below its contrast keeps its warning: beside the colour while it still shows the saved value («No llega al contraste recomendado: el borde sobre la superficie. 1,1:1, se recomienda 3:1.», on the warning ground when the colour is inherited), «Se comprueba al guardar.» once it changes, and one warning notice above the cards. The organization's page also lists, in a warning notice, each product or group that inherits it below its contrast, with a link to its «Widget» page and its pairs. The panel never measures a contrast itself.
- **Inheritance** (the organization's value, «Personalizar») is the page's, not the field's.

### Switch (`UiSwitch`)
An option that is on or off and shows at once (Tasu or the 済 seal in a live preview). The other use is the row of a list of things that work on their own, each turned on or off right there: the automation rules. A yes/no answer inside a form, or the choice of rows in a list, stays a `UiCheckbox`; a configuration card says its state with `UiStateTag`, never with a switch.
- **Anatomy:** a native button with the switch role and `aria-checked`, holding the track and the visible label (Label, 600), so the whole line is the 44 px target and Space and Enter press it. A hint under it describes it.
- **In a row:** the name of the row is already in sight, so the label is only the switch's accessible name (never «Encender» or «Apagar», which would change with the state) and the word of the state («Activa», «Apagada») shows beside the track (`state`). It stands in for both the state tag and the button. It takes effect at once, with no save, and moves only when the API answers: meanwhile it is `busy` (the track at 0.6 opacity, the focus kept, presses ignored), and a refusal leaves it where it was with a notice.
- **States:** off, the sunken ground on the Control Edge with the thumb in muted ink at the start; on, the action fill with the thumb in its ink at the end and a check at the start. Disabled is 0.6 opacity. The position and the check say the state with the colour, never the colour alone. The ring is the panel's.

### Avatar crop (`AvatarCropDialog`)
The image of «Mi perfil» (ADR-0102 §2.1, §2.8), in a `UiDialog`. First a pick area: the sunken ground with a dashed Control Edge, «Elegir un archivo» (secondary), «o arrástralo aquí» and the accepted types and sizes in muted ink. Then the stage: a square frame (at most 16rem, Control Edge, `--radius-sm`) that is what is sent, beside the round preview at the profile's size (7rem, the mark's circle) named «Foto de perfil de {nombre}», «Alejar» and «Acercar» (secondary) and «Elegir otro archivo» (quiet). The footer holds «Cancelar» (quiet) and «Guardar imagen» (the action).
- **Keyboard:** the stage is one tab stop with a name and its instructions (`aria-describedby`): the arrows move the image, Shift for a larger step, `+` and `-` zoom, Enter saves. The pointer drags the image. The ring is the panel's.
- **Saying it:** a polite live region says the zoom («Zoom 1,5×») and when the image reaches its edge; a refusal (a type, a size, an image under 128 px, or the server's) is an error notice in the dialog, which stays open. A saved image is said on the card's status line.

### Chips (`UiChip`)
- **Style:** sunken background, 1 px line edge, 6px radius, 1.75rem high, 0.875rem text.
- **Variants:** with a remove action (a 28 px icon button named for what it removes) or `plain`.

### Navigation (`AppRail`, `ApplicationSwitcher`, `ProductSwitcher`, `UiTabs`, `UiMenu`)
- **Rail:** indigo, white 44 px items with 12px radius, hover at 12 % white. The current item is 700 weight on 14 % white with the coral inset edge. Section headings use label caps in rail lavender. Focus is white (`--color-focus-on-rail`). The foot holds the agent's name, a rail link to «Mi perfil» (`/profile`, ADR-0102 §1.1) led by their `UiAgentMark` in their tone (Agent tones), then sign-out and, last, the installed version in small rail-muted text (`shell.version`, read from the session-only `/api/version`; never on the sign-in page). The language and the theme are not on the rail: they are set only in the agent's preferences at `/profile` (ADR-0102 §1.1, amended 2026-11-13).
- **Rail foot:** pinned at the bottom under its divider, with the navigation scrolling on its own above it. At about 600 px of height or less (`37.5rem`, so 200 % zoom too) the whole rail scrolls as one and the foot follows the links. Each queue has its own icon: Triage the funnel, «Mis derivaciones» the swap arrows with a person.
- **Application switcher (ADR-0170 §8):** for who has more than one application the brand is the button: the torii mark, «Tasuke» over the application's name and a chevron, 52 px high, named «Tasuke Dojo. Cambiar de aplicación». It opens a 20rem white card with Pop, on the top layer so the rail never clips it: a `nav` with one link per application, each with its icon in a 40 px square (filled with the action colour for the one in use, which also has a check and the selected wash), its name in bold and a line of what it is for. A third application is one more row. At the foot, «Al cambiar sigues en {product}.», only when the agent would stay in it. Escape, a press or the focus outside, and choosing close it; it is a disclosure with links, not a `menu`. On a phone the button is in the top bar with the application's name alone, the card lies under the bar over the dimmed page, the product ends the bar (it is what gives way, with its name in the tooltip) and the drawer does not repeat the switcher. With one application the brand is the mark, a link home, as before. Dojo keeps the rail, its colours and the torii mark: it is the same desk. Its entries have their own icons: the note, the numbered list, the bars and the sliders.
- **Product switcher:** a plain row of the rail in both applications: the product's whole name in bold (in up to two lines when long), a chevron and a divider under it. The prefix is read in its list.
- **Menu / switcher:** white floating list with Pop. A list of actions in a `UiMenu` sits in `menu__items`: one column, each item as wide as the panel with its words at the start of the line, never centred.

### Wizard steps (`ZendeskSteps`)
A step says its state in words and with a mark, the Word-And-Mark State Rule applied to a wizard: «Hecho» with a green check, the words of what is wrong with a triangle, «En curso» with a clock, otherwise its number and a sentence («Disponible», or what it waits for: «Falta el mapeo»). Each step is at least 56 px high, six across from 80rem and three by two below; the current one is `aria-current="step"` on the selected wash. A step the wizard does not offer is disabled at full opacity in muted ink, because its sentence says why. On a phone the row gives way to where the wizard stands («Paso 2 de 6 · 1 hecho», the step, its state) and a 44 px select with the same steps and states.

### Sign-in frame (`AuthFrame`), «Agenda abierta»
The frame of every screen before sign-in: login, invitation, setup and the organization screens, and of the panel's error page (`components/auth/AuthFrame.vue`; decided 2026-11-05). The whole screen is an open planner, with no floating card.
- **The cover:** the rail's indigo (`--color-rail`) with `BrandLockup onDark` at the top, today's date in the planner face (Cover date) and Tasu in the pose the page names, at the foot. Then the theme selector (ADR-0101) after a 1 px `--color-rail-divider`, in the rail's look, with the rail's focus ring. No seal (Seal-Is-Status), no washi tape (Tape-Is-Priority), no texture (Plain Canvas): the cover, the spine and the date make it a planner.
- **The page:** the paper (`--color-surface`), with the page's Headline, an optional kicker above it in muted ink, the page's notice under the title, then its content, aligned to the start in a reading column of 26rem, never centred in a box.
- **Widths:** the frame is the `auth-frame` container and lays itself out by its own width. From 48rem the cover is a column of `clamp(15rem, 32cqi, 26rem)` beside the page, with the page's content centred vertically and `clamp(24px, 6cqi, 96px)` of inline padding: at 768 px the cover is 246 px and the page 522 px, so the 26rem column is whole; at 900 px 288 and 612; at 1440 px 416 and 1024. Below 48rem (the phone, from 390 down to 320 px) the cover is a strip on top: the mark, the short date at the end and a 3.5rem Tasu; the theme selector moves to the foot of the page, on the paper, after a 1 px line.
- **Tasu:** 9rem on the cover. It speaks only where it greets: whenever the pose is hello (the plain sign-in, the invitation while it starts, the organization form) the frame gives it «Tasu … te saluda»; in any other pose it is `alt=""`, because the title and the notice say the moment. The one page that gives it words is the sign-in after a session ended, «Tu sesión terminó». A page may also give it a speech bubble (`speech`): a white scrap of paper in both themes (`--color-speech`, `--color-speech-ink`, a 1 px `--color-speech-line` edge, 12px radius; the dark block repeats the light values, so it reads as a comic bubble on the indigo cover) in the planner face with a small tail pointing at Tasu; on the column it floats over Tasu's head, in the strip it sits before the small Tasu, wraps its words (never clips them) and stays within Tasu's 3.5rem so the strip never grows. It pops in from the tail in 180 ms (`--motion-pane`), with no motion under reduced motion. With a bubble, the bubble is the spoken text and Tasu is `alt=""`, so the words are read once. The pose follows the screen: hello on sign-in, invitation and the organization form, resting when the session ended, the agent signed out or the installation already has an administrator, at-work on setup and on a sign-in with no provider yet, searching only for an organization or a page not found, fixing on any failure (a sign-in, the list of providers, an invitation, the setup code, an installation whose state cannot be read, an organization that cannot be checked).
- **The sign-in's states:** while the list of providers loads, a muted line «Cargando las formas de entrar…» (`role="status"`), with no placeholder buttons. If it fails, an error notice «No pudimos cargar las formas de entrar» with «Reintentar» (the action), which asks again without reloading the page; the notice stays while the retry is pending. An empty list is a warning «Todavía no hay una forma de entrar» that says to ask whoever administers Tasuke Desk, with Tasu at work and «Configurar Tasuke» when the installation has no administrator yet. Every error notice before sign-in has a title; its message stays the one of its code. A refused sign-in (one text for every case, never the reason) is followed by «Probar con otra cuenta» (the action, only for a provider of the code flow, which asks for its account chooser), the line on whom to ask, and «Referencia: XXXX-XXXX» in muted small text. An invitation whose account is already another agent's returns to the invitation page: an error notice «Esa cuenta ya está vinculada a otro agente» with its three numbered steps, Tasu fixing and «Ir a iniciar sesión»; it never names the other agent and has no retry (the page no longer holds the invitation).
- **The greeting:** Tasu says it in its speech bubble on the cover, only on the plain sign-in, never with an error, a session that ended, a sign-out, nor on any other screen. A phrase of the hour in five slots (00–06, 06–12, 12–15, 15–20, 20–24), drawn once on the client when the page opens and kept while it stays open; Monday morning says «Nueva semana» and Friday afternoon «Ya casi es fin de semana». Never the person's name (`utils/greeting.ts`).
- **Embedded** (the catalog): no `main`, no `h1`, no theme selector and no viewport height.

### Dialogs, toasts, states (`UiDialog`, `UiToastRegion`, `UiState`, `UiTasu`)
- **Dialog:** `min(32rem, 100vw − 2rem)`, 12px radius, Pop, over the scrim. A `sheet` is a list to go through rather than a question (the filters of the inbox): its head and its foot stay in sight while its content scrolls, and on a phone it comes from the bottom, as wide as the screen.
- **Toasts:** fade and translate 0.5rem over `--motion-pane` 180 ms. An error toast is the pale red ground with a 2 px red edge.
- **A new notice (ADR-0102 §6.3):** every notice stays in the bell. One the agent did not silence on `PANEL` (and always `SLA_BREACHED` and `TICKET_ASSIGNED`) also pops up as an `info` toast with its words («Tienes 3 avisos nuevos» for several) and a soft two-note chime made on the spot; never for the notices already there when the page loads.
- **The setup's states** (`pages/setup.vue`, ADR-0052 §4): an installation the panel cannot read is an error notice «No pudimos leer el estado de la instalación» with «Reintentar» (the action), which asks again without reloading the page and keeps the notice while pending, and Tasu fixing. With no provider of the code flow the form keeps its code field but offers no way on: a warning «Falta un proveedor del flujo de código» names the settings to change, with Tasu at work. An installation that already has an administrator states it in a fact line, «Ir a iniciar sesión» is the main action (the link form), and Tasu rests. The code is never shown.
- **Error page** (`app/error.vue`): an address that matches no page, or a failure Nuxt cannot leave inside a page, shows on the sign-in frame, in the agent's language and theme. A 404 says «No encontramos esta página» with Tasu searching; any other status says «Algo falló al mostrar esta página» with Tasu fixing and «Reintentar» (the action) before the way out (secondary). The way out depends only on whether this browser has a session: «Ir a la bandeja» or «Ir a iniciar sesión»; every exit clears the error. A fact line under the buttons gives the status, and on a 404 the path (no query or fragment); never the status text, a stack or a problem detail. A ticket that does not exist stays a state of the ticket pane. After the agent signs out, the sign-in says «Cerraste sesión» in a `success` notice, with the line about the identity provider on a shared computer, and Tasu rests; the flag is in memory, so a reload or a link never shows it, and a failed sign-in or a session that ended wins over it.
- **State:** one component for empty and error states. An error is a pale red card with a red edge and a 600-weight sentence. An empty state is a deliberate state, never missing content: a raised white card (the `.cfg-card` surface: surface, tint line, card radius, raised shadow) as wide as its container, with Tasu resting (7.5rem) above the centred title and sentence unless the page names another pose. A pose the page names is a key moment and gets the `stage`: Tasu large (12rem) in the same card, the message under it. `compact` keeps an empty state plain (no card, no Tasu) where a card would nest: a table cell, a short list inside a card, a ticket's activity, a dialog, a board with no columns (decided 2026-10-22).

### Notices (`UiNotice`)
A sentence the agent must read, on the ground of its `tone`: `info`, `warning`, `error` or `success` (the tokens are under Feedback), with a `title`, an `actions` slot and the normal ink. A 6px radius (a small refusal, see Shapes), 8/12 px padding and the Label face (600, 0.875rem). With a title, the title carries the weight and the message is running text.
- **The mark:** each tone has its own decorative mark in the colour of its edge, hidden from assistive technology: a circled i, a triangle, an octagon with a cross, a check. So a tone never rests on colour alone. The words say the rest.
- **A line or a notice:** a sentence that asks nothing of the agent and warns of no risk is a fact, and a fact is a line: `tone="fact"`, no ground, no edge, 0.8125rem at weight 400 in Muted Ink, with the circled i in the same ink. It may still carry an action, as a way on, not a demand. A sentence goes in a box only when something is at risk or waits on someone: old data, a customer who will get nothing, a limit that stopped working, something to fix. Ask of each: what does it cost the agent to miss this? If nothing, it is a line. Facts go after the notices. An `info` box is for an explanation that must be read before acting (how a change applies), not for a passing fact.
- **Announcing:** an error is `role="alert"` and the rest `role="status"`. `silent` drops the role of a notice that is there from the page load, and a caller may name another role when a warning must interrupt.
- **`compact`** is for a narrow place (a Kanban column, a table cell). **`flush`** is a band from edge to edge of a pane, its edge only below it (the ticket's notices under the header).
- **Not a note.** The triangle and the plain box say «notice»; the amber paper and the pin tape say «internal content». Internal content never takes this form.
- **Which one:** `UiNotice` for something true of the screen that stays while the screen stands. `UiState` when there is no content to show (loading, empty, or a load that failed). A toast for the answer to what the agent just did, which goes away by itself. A field error (`UiInput`) for one field, beside it.

### Table helpers (`UiSortHeader`, `UiIcon`)
- **Sort header:** a column-head button with the sort direction.
- **UiIcon:** the single inline-SVG icon set (stroke icons). No icon fonts or glyph icons.

### Priority Tape (`PriorityTape`), signature
Flat washi tape with zig-zag ends showing the code plus the time since the last message. The full sentence is in `sr-only`. It sits at the row's leading edge and beside the number in the ticket header. It repaints in place on change and never animates for attention. It is not a control.

### Status Seal (`StatusSeal`), signature
A round hanko in the category ink with the kanji (Klee One, `aria-hidden`) and the status name as the accessible word.
- **row** (1.75rem, single ring, word beside it in the seal ink, 0.8125rem 600) is for list rows.
- **large** (4.5rem, 3 px ring plus an inner ring) is the ticket header hanko, in a column of its own at the left, with the word below it in muted ink.
- `word="hidden"` keeps the word for assistive technology only.
- **Re-stamp:** on a status change (never on first render), a 160 ms (`--motion-stamp`) press from `scale(1.1) rotate(tilt − 5°)` to rest, on `--ease`. Also as the seal of a scrolled ticket lands in its bar. Under reduced motion there is no animation.

### Internal Note (`InternalNote`, `NoteComposer`), signature
A pale amber card (6px radius, 1 px note-line edge) pinned by a blank, straight-edged strip of amber tape (4.5 × 1rem, −2°, half above the card). The head line says the author first, then in sentence case "Nota interna · no sale al cliente", then the assistant that wrote it when one did («vía …»), then the time (ADR-0158 §5). It is the only surface that draws private content. The composer uses the same pin around the white frame of the editor (below); the amber stays on the card, never in the frame or its bar. The question waiting for the help desk in the ticket pane uses the same material and says so in its head line.

### Conversation lanes (`TicketMessages`, `InternalRequestTab`, ADR-0158)
Who wrote a message reads before its words, by place, mark and word, never by colour alone.
- **Two lanes.** The other side (the customer, or the other product of an internal request) sits on the leading lane; the help desk (its replies, its automations' notices, its notes, or this ticket's product in a request) on the trailing lane. Each lane leaves the far side free (`--lane-offset`: 12 % of the thread, between `--space-5` and 6rem), so the place says the side before the text even in the narrow ticket pane. The facts of «Todo» are centred between two `--color-line-strong` rules: they belong to no side.
- **The mark** sits outside the card on the lane's outer edge, at the top: `UiAgentMark` at the `message` size (2.25rem). An agent wears their image or the tone of their id; the customer keeps the neutral tone (the Tone-Is-An-Agent Rule); an automation or an integration is a plain neutral disc, and so is an agent the directory does not know (named «—»). The mark is decoration: the name in the head says who.
- **The head** says the name (700), then the side in muted ink («Cliente», «Solicitante», «Mesa de ayuda»; in a request the product, as a sunken chip), then the assistant that wrote it when one did («vía …»), and the time at the end. The foot is left to «Dividir», on a customer message only. There is no «Público» badge: the amber note is what tells private content.
- **The card** is the raised surface on the canvas (surface, faint edge, raised shadow, `--radius-card`), with the corner towards its mark square (`--radius-sm`), like a speech bubble. A note keeps its amber card.
- **«Enviada»**, with a check in `--color-success-ink`, shows for five seconds when a reply leaves while the conversation is open, then the reply shows no state (the card keeps it in `data-delivery`, for the browser tests only). The states that ask for attention, «Enviada desde su correo», the delayed delivery and the marks of a common reply and of the fields link stay.
- **The history of an e-mail (`EmailHistory`, ADR-0167 §6)** stands above the message that brought it, across both lanes because it belongs to neither: the sunken ground with a dashed Control Edge, a title, how many messages, and «Mostrar»/«Ocultar» (secondary). Inside, oldest first, each quoted message is a flat card (no shadow) with a neutral mark, the author, the word «citado» and the date as the e-mail wrote it; the note under them says that nobody verified them. A real message is raised; a quoted one never is. It opens by itself only on the message that opened the ticket.

### Composer editor (`RichTextEditor`, `ReplyComposer`, `NoteComposer`)
One white frame (1 px strong line, 12px radius): the text on top, the files of the draft as `UiChip`s under it, and a 44 px bar at the bottom behind a 1 px line. The bar is one row that never wraps: `Aa` (the formatting switch), a divider, then the tools as fixed 32 px squares with a stroke picture from `UiIcon` at 18 px and an accessible name, and the composer's main move (Send, `action`) at the end. In the insert mode the tools are link, emoji, image, attach and the alternative text of a selected image; `Aa` switches to bold, italic, the two lists and `⋯` (headings, underline, strike, quote, code) at the same height. What does not fit the width goes into `⋯`. A pressed tool is the selected ground (`--color-selected`), its picture in `--color-action-text` and a 2 px bar under it; never bolder, never wider. The link, alternative-text and emoji panels and the `⋯` menu are pop layers that open upward from the bar over the text, so nothing moves; Escape gives the focus back to the tool that opened them. The label sits at the start of the head line with what can be inserted (`quiet`) at its end, on the next line where it does not fit: «Insertar artículo» (ADR-0170 §4), only in a reply to a customer and only when the product has articles to link, then «Respuestas rápidas · /». Each opens its list (`ComposerPicker`), one at a time. The articles' one is a popover under its button, over the text, never wider than the composer, on the pop layer, with its own scroll, the button on the selected ground while it is open; Escape, a click outside it and an insert close it. Its rows are the title in 500 and, when the customer read it, a mark («Ya lo leyó y no resolvió», «Ya lo leyó y le sirvió», «Ya lo leyó»), grouped «Del tema del ticket» and «Otros artículos»; it opens on the first one that did not fail the customer. The quick replies' one is under the frame: a search field that takes the focus, then a row per option with its title in 600, what is typed for it, its text in two lines at most and its facts, all muted; the active row is the sunken ground with a 2 px line, and the keys are said at the foot. What was chosen goes in at the caret, and the caret stays after it. The Ctrl+Enter hint and the character count sit under the frame. Surfaces without a send button (a common reply, a quick reply, the signature) keep the same bar without it. An article of Dojo uses another layout of the same editor, the sheet (see «An editor of an article of Dojo»).

### Discard Stamp (`DiscardStamp`)
A discarded ticket stays visible, cancelled by a stamp: blocked-bg, a 2 px double ink border, −1.5°, the uppercase mark in M PLUS 700, then the reason and "restaurable hasta …" (30-day window). `compact` (1 px border, xs) takes the seal's place in an inbox row.

### The product's hour of a due moment (`TicketHeader`, ADR-0102 §5.4)
Where the agent's zone reads the SLA badge's due moment differently from the product's calendar, the header says that moment in the product's zone too: muted, `--text-xs`, on one line and never clipped, with the date when the day differs. It reads the badge, so it travels with it: the badge and the hour are one unit of the number's line, and when that line wraps they move to the next row together. The hour never starts a row of its own, where it would read as a date of the ticket. A zone that names a place says it («15:00 en Santiago»); one that names none, UTC under any of its names or an `Etc/` offset, gives its offset after the time («15:00 UTC», «15:00 UTC-3»), as the e-mails write UTC.

### Workflow compare grid (`WorkflowGrid`, `WorkflowCompare`)
Two versions are shown on the same grid so only what changed moves. A changed row gets a solid 4 px ink leading edge (never a hue) and heavier step names. A missing side is plain gray with a dashed edge, with the absence stated in words. Change tags are 2 px for added, removed and changed rows. Unchanged rows say nothing.

### Workflow canvas (`WorkflowCanvasModal`, `WorkflowCanvas`, ADR-0099)
The plain surface holds no grid or dots; the list stays the accessible route and opens first.
- **Top bar:** the version the draft is based on and the unpublished changes, in words. «Revisar y publicar» closes the canvas towards the pending changes of the list: the canvas never publishes.
- **Node:** the `StatusSeal` of its category and the whole name, never cut; the node grows downwards with a long name.
- **Arrow:** words only for what the step asks and for «Sin publicar», and no words at all otherwise. No label falls on a status or on another label.
- **Targets:** the + is 24 px drawn with a 44 px active area, the end of a chosen arrow a 24 px target, on screen at every zoom. Anchors take no focus; the panel's selectors are their keyboard route.
- **Phone:** two rows of bar and one of tools come before the canvas, with «Añadir» folding the two ways to add. Below 64rem the form is a bottom sheet on a pop surface.

## Do's and Don'ts

### Do:
- **Do** take every colour, size, space, radius, shadow and duration from `tokens.css` through `var(--…)`. When one is missing, add a token there.
- **Do** reuse a `Ui*` component before writing a raw `<button>`, `<input>`, `<select>`, dialog, menu or chip.
- **Do** give every new `Ui*` component a catalog section: its id in `components/design/sections.ts`, its `design.sections.<id>` copy in es and en, and its section in `pages/_design.vue`. `test/design.spec.ts` lists the same ids.
- **Do** show priority with `PriorityTape` and status with `StatusSeal`, wherever they appear.
- **Do** keep every seal word at ≥4.5:1 on surface, ground, selected and sunken. Extend `contrast.spec.ts` when a seal or tape colour changes.
- **Do** state every refused, blocked, absent or failed state with its plain ground and a sentence.
- **Do** keep targets at 44 px (`--tap`), and nothing under 24 px.
- **Do** keep the 3 px focus ring at 2 px offset, indigo on the page and white on the rail.
- **Do** keep keyboard focus and selection distinct: the selected row is a wash, and the focused row is the ring.
- **Do** use Tasu only at the key moments: login (hello) and session ended (resting); empty inbox (inbox-zero); no results or not found (searching); errors such as an unreachable API (fixing); any empty state (resting by default, inside its white card); first use and missing configuration (at-work): a product with nothing set up, a configuration card that is off or not configured yet, a step the installation still lacks; and notifications: the round avatar beside the unread-notices count (`NotificationBell`) and at the head of the notices it opens (with nothing unread the button is the plain bell). The same state wears the same art: every configuration card that is off or not set up shows its first use with Tasu at work (`ConfigFirstUse`), so two such cards on one screen both show it and neither looks finished while the other waits (decided 2026-10-22, replacing «first card only»). The art is `alt=""` when the copy beside it says the moment.
- **Do** give every raised surface the raised shadow, the faint edge (`--color-line-tint`) and 14px corners, and the open ticket pane the pane shadow.
- **Do** say a configuration state with a mark and its word (Configurado / Encendido / Apagado); «Encendido» and «Configurado» are green, «Apagado» is neutral.
- **Do** drop columns through the `queue` container queries in the order contact → company → assignee, and keep the panel usable at 390 and 320 px.
- **Do** let `prefers-reduced-motion: reduce` turn off every transition and animation (`base.css`).

### Don't:
- **Don't** write a hex or colour function outside `app/assets/css/tokens.css`. The lint fails.
- **Don't** use tape form or a `--triage-*` colour for anything but priority, and don't cut the note's pin tape in a zig-zag.
- **Don't** use `seal-solved` outside the solved seal and its workflow node, or red for anything done.
- **Don't** use action indigo on anything that cannot be pressed (outside the rail).
- **Don't** put Tasu in working rows, tables, ticket headers, conversations, a configured or on card, a notice's every line, or as decoration (an unreachable or missing ticket in the detail pane is an error moment, not decoration). Once per view applies to repeated lines: a notices list carries one avatar at its head, not one per notice; distinct cards in the same state each show their first use.
- **Don't** use the torii, Fuji, sakura or other souvenir motifs as decoration. The torii is the logo mark only.
- **Don't** use Klee One outside the date line and the seal kanji, or load the full Japanese face.
- **Don't** tell states apart by colour alone, and don't draw a configuration state as a seal, a tape or a pastel pill without its mark.
- **Don't** add a shadow to a row, a chip, a control, a tape or a seal, invent a fourth shadow, or use a black one. Rows stay flat.
- **Don't** open help text on hover. Use `UiFieldHelp`.
- **Don't** animate anything for attention. The re-stamp happens only on a real status change, or as the seal of a scrolled ticket lands in its bar.

## Recorded adaptations

- **2026-12-26: the topics at the side of the articles of Dojo are the tree of «Formulario» (ADR-0170 §9).** They were a list with every subtopic in sight: with many topics it was longer than the window, scrolled away with the articles, and finding one meant reading it. Both pages share `TopicTree` now: its branches fold, a search finds a topic by its name, the arrows walk it and, at a desk, it stays beside the articles. What a line says at its end and what goes under the tree is of each page.
- **2026-12-26: a search in the articles of Dojo finds each one once (ADR-0170 §9).** Its results kept the groups by topic, so an article of three root topics came out three times and read as three articles. They are one list now, and each row says all the topics of its article.
- **2026-12-25: the exam of Dojo is an index, one question and how the customer sees it (ADR-0170 §6).** One long form showed every question at once, told the facts apart from what they were about and never showed what the customer gets.
- **2026-12-25: a path of Dojo reads and is built as the way it is walked (ADR-0170 §5, §9).** A table told how many articles a path had and nothing of what was in it, and its editor was a form where the exam and the certificate, which end it, sat apart.
- **2026-12-25: the articles of Dojo open with what there is to do, grouped by topic (ADR-0170 §9).** A table with four filters said nothing of what waited, and a topic without articles did not show at all.
- **2026-12-25: the brand is the application switcher (ADR-0170 §8).** Two half-width links under the brand took 56 px of the rail, said nothing of what each application was and left no room for a third. The brand now opens a list that does, and on a phone it is in the top bar, so changing application no longer goes through the drawer. The product switcher drops the swap icon, the prefix and «Cambiar» for the plain row, the same in both applications.
- **2026-12-24: the panel holds two applications (ADR-0170 §8, §9).** Desk keeps everything it had; Dojo, where the team writes for the customers, starts at `/dojo` with its own menu. The rail says which one is open in a switcher above the product's, and who has only one application sees no switcher and nothing of the other. «Agentes» is now «Personas». Since 2026-12-25 it has no tabs: each person appears once, with one line per application they hold a role in (in the panel's order, then «Todas» for a product administrator), a chip per product that changes or removes that role, and under the name only the facts that apply. The list is found by name (through the search POST, so the text never travels in an address) and narrowed by any application and any product, in the same white card as the table; on a phone each person is a card and the two selects open from «Filtrar». One action stays in sight («Invitar» while they cannot sign in, «Dar un rol» after), the rest in «Más acciones». «Dar un rol» is a sheet where the application and the role are option cards with a line each. The profile leaves out what is about tickets for who only has Dojo.
- **2026-12-21: the escalation queues follow the inbox, and every column orders (ADR-0161).** The inbox had been redesigned and the two escalation screens had not, so an agent who works in both read one kind of list in two ways: the SLA inside the state, the state as a select, no way to see what is late, and with «Todos los equipos» no team on the row. The pieces of the inbox move to `components/queue` and both queues are one view on them. The tables of the inbox and of the queues now order by any column, from the head or from «Orden»; what has no value goes last both ways. In the inbox, the custom field columns and the head of «Asignado» line up again at the widths where they had come apart.
- **2026-12-21: the inbox says first what needs attention (ADR-0159).** The SLA badge stood between the number and the subject, so in three rows the subjects began at three places and the due times could not be read down; nine filters had one weight and each value showed twice, in its button and in a chip that pushed the list 52 px; and the board gave an empty status as much room as a full one. The row now has two lines and a column for the SLA, the statuses are tabs that open on «Activos», a filter says its value on its own button, and an empty column of the board folds into a strip that still takes a card. Marking tickets no longer moves the list. The comfortable row goes from 53 to 56 px, and the excerpt leaves it. No colour changes its meaning.
- **2026-12-21: colours that mean different things look different (ADR-0160).** The specs held every colour against its ground and never against its neighbour, so pairs that passed AA were nearly one colour: «Resuelto» and the URG tape, «Enviada» and «No se pudo enviar», the internal note and a warning, and in dark the new and in-progress seals, ALTA and NORM, and the open ticket and the list beside it. Solved is now green, the warning is persimmon, the note a deeper amber, and the dark tapes, new seal, pane, pop and lines move apart. A reply that left has a check and one that did not a triangle. The unused `--brand-*` tokens are gone. Two costs are accepted: the warning and error grounds of light are closer to each other (3.2, told by the edge, the icon and the words), and the action fill on the dark pop layer goes from 2.56:1 to 2.45:1. The widget keeps its vermilion seal.
- **2026-12-17: who wrote a message reads at a glance (ADR-0158).** The customer's message and the help desk's reply were the same white card with the same edge, told apart by a written label and a 24 px indent, with the author at the foot and a «Público» badge on every public message; the two sides of an internal request were identical. The conversation now has two lanes (the other side leading, the help desk trailing), the author's mark outside the card, the name, side and time in the head, and a square corner towards the mark. «Enviada» stays only a few seconds after a reply leaves.
- **2026-12-21: the seal of a ticket goes up to its bar.** With a long conversation the number and the status left the screen, and the pinned bar had actions only. The seal moves from the right of the header to a column at its left, so on its way to the start of the bar it crosses no text, and the facts take the whole width under it. The tags leave their cell for one line that folds: a ticket may have fifty, with names of fifty characters. «Ampliar» becomes a picture so the pair has room at 460 px.
- **2026-12-14: an automation rule is tried on a ticket, and its history says what changed (ADR-0148).** «Probar con un ticket» is a `secondary` button beside «Guardar», since it is no step of the rule; its detail takes the place of a step's, with the edge of the open one on the button. The answer is said first, in 600, then one sheet of flat rows for what each action would do and another for the conditions, with a word in the first column («Cumple», «No cumple», «Lo haría», «Sin cambios», «No podría») and never an icon or a colour alone. Only a condition that keeps the rule from applying has the error ground: an alternative that does not hold beside one that does is no failure. An answer for a rule that has changed since is dropped, not greyed. The history was a dialog with one line per action; it is now a table on its own address, one block per ticket, with the value after the change in 600 after an arrow that is read aloud as «pasó a». The list has a column with when each rule last applied, in muted ink.
- **2026-12-14: an automation rule is written in steps.** The editor was one long form where the order of things was hard to see. A rule now reads from top to bottom as «Cuando», «Si», each action and «Después»: one white card per step on the canvas, joined by a 2 px line, each saying what it holds in the words of the rule's sentence; the chosen one has the action edge and its detail is beside it, in a raised card. What a step still needs is a small error label inside it, so a failed save is seen without opening anything. A phone shows the steps or the detail, never both, with «Listo» fixed at the foot. A new rule starts from a template or from its trigger, as links: a template is a card with its name in action ink and what it does in muted ink; what it cannot know is left to choose, never guessed. The text of a notice has one `secondary` button per datum instead of a list of codes, and «Así lo recibe el cliente» on the sunken ground, with example data.
- **2026-12-14: the automation rules are grouped by what triggers them, and each one is a sentence.** One numbered list mixed triggers, though the order only counts between rules with the same one, and a row said «3 acciones», so what a rule does was only in its editor. Each trigger is now a title over its own sheet; a rule has its number only where there is more than one; under its name, a sentence says which tickets it reaches and what it does, in muted ink, with «Lo ve el cliente.» in full ink when it writes to the customer. A rule that stops says so in a `fact` line with the names of the rules it leaves out. «Subir» and «Bajar» moved into `⋯`, as in «Formulario»: two arrows on every row weighed more than the rule, for a move that is rare.
- **2026-12-14: a rule is turned on and off with a switch in its row.** The list of automations said the state with a tag and changed it with an «Encender» or «Apagar» button beside it: two pieces for one fact, and a word that named the opposite of the state. A switch is now both, with the state's word beside it. The exception is for rows that work on their own; a configuration card keeps `UiStateTag`, since what turns it on is a form.
- **2026-11-23: fields of the organization (ADR-0120 §12).** «Campos de la organización» sits under Organización › Productos, after «Apariencia del widget», for the organization administrator only. It reuses the «Formulario» pieces instead of new ones: the same table rows (name, key in the code face, the sentence of what the customer does), the same count line against the limit (30 there), the same archived list and the same field dialog, which takes `audience="organization"` and then asks only the kind and the shared part (name, help, fixed options). A `fact` notice under the bar says what is shared and what each product decides, and repeats the golden rule 7 line. «Usar en productos» is a dialog of checkboxes over the active products whose answer replaces the list with one line per product: its name in 600 and the outcome in words. An archive refused while the field decides another one names the products in an `error` notice inside the dialog, never the code. On «Formulario», a field the product uses from the organization carries «De la organización», a small outlined word in the muted ink beside its name (`OrganizationFieldBadge`: a word, not a colour, and not a `UiStateTag`, which is a state); its dialog shows the shared part in a bordered block, read-only, with a link to the organization page for who can open it; «Archivar» becomes «Dejar de usar» and «Restaurar» «Volver a usar». «Agregar un campo de la organización» is a secondary button before «Agregar campo», opening a radio list where a field whose key the product already has is disabled with the reason under it.
- **2026-11-20: «Contexto» on «Formulario» and on the ticket (ADR-0118 §8–§10).** The «Formulario» page lists the CONTEXT fields apart from the form table, in a «Contexto» section under it: one flat row per field (name, key in the code face, how the value arrives in label caps, its sentence muted) with «Editar» and «Archivar» as `quiet`. The code the product sends it with is a block of its own: the code face at `--text-xs` on `--color-surface-sunken` with a 1 px `--color-line` edge and the small radius, kept on its lines and wrapping a long line rather than scrolling sideways, each block after a one-line caption that says where it goes. On the ticket, the product's values join the «Contexto» section after «Creado desde», each value with «Firmado por el producto» or «Informado por la página» muted under it, never a control. A list of site options in «Campos» is corrected with two inputs (the option's name, then its value) under the field's name and a muted line on why.
- **2026-11-20: widget contrast is a warning (ADR-0119).** A colour below its recommended contrast used to be a red refusal that blocked the save. It is now saved, and the contrast line, the inherited colour's sentence and the notices above the cards use the warning ground and edge with their words; the organization's list of products below their contrast moves from the refusal to a warning notice. The suggestion stays.
- **2026-11-13: the rail's foot drops the language and the theme, and shows the version.** Both selectors repeated what the agent sets in their preferences at `/profile` (ADR-0102 §1.1, amended), so the foot now holds the agent's name, sign-out and the installed version in small rail-muted text. The screens before sign-in keep their theme selector (ADR-0101) and never show the version. No token changes.
- **2026-11-08: the composer's tools move into one bar under the text («B · Barra abajo, junto a Enviar»).** The toolbar sat above the text as wrapping text buttons that turned 700 when pressed, so a press could widen a button, add a row and move the text box; the link, alternative-text and emoji panels opened in the flow between the bar and the text and pushed it down; every command scrolled the page; and the bar appeared a tick after the text. The tools are now fixed 32 px icon squares in one 44 px row inside the editor's frame, with `Aa` switching between the insert and formatting tools, `⋯` for what does not fit, the pressed state as the selected ground and a 2 px bar, the panels as upward pop layers, and Send at the end of the bar. The files of the draft become chips inside the frame (the dashed box and its button go; the bar's attach tool opens the chooser), the Ctrl+Enter hint moves under the frame and «Respuestas rápidas · /» beside the label. `UiMenu` was not used for `⋯`: its trigger is a 44 px button and its layer opens downward. The tool pictures are part of `UiIcon`, on its grid and stroke. `composer.spec.ts` checks that the text box keeps its top and height through every press and panel.
- **2026-11-08: the product's hour travels with the SLA badge.** At 1440 × 900 the ticket pane leaves the number's line about 330 px: the number, the tape and the badge filled its first row, so the product's hour wrapped alone to the start of the next one, under the number and beside the policy, where «9 nov 2026, 01:51 en UTC» read as a date of the ticket. The badge and the hour are now one unit that wraps together, and a zone that names no place is said by its offset («01:51 UTC»), not as a place. No token changes.
- **2026-11-07: agent tones (ADR-0102 §2.6).** Every agent's initials wore one neutral tone, so a list of assignees read as a column of identical grey discs and the ADR's colour derived from the id was missing. Eight soft tints («A · tinte suave», chosen over a ring and a solid disc) now colour the initials, the plain disc and its edge, in light and dark: 24 new tokens per theme (`--color-agent-<hue>-fill|ink|edge`). The hue is a stable hash of the agent's id, carried by `UiAgentMark`'s `hue` and by the `hue` of an initials `SelectMark` (`agentMark(name, { agentId })`, `personMark`), so the lists, the pickers, the agents' table, the rail and the profile agree. Hues that would read as a meaning stay out: no indigo, no hanko red, nothing shaped like a seal or a tape.
- **2026-11-07: «Mi perfil» (ADR-0102).** A page of four summary cards (Identidad, Acceso, Preferencias, Notificaciones), each saving at once with a `role=status` line instead of a save button. `UiAgentMark` gains the agent's image over the initials, and a large size for the profile. Two patterns are new and recorded above: option cards with preview, for the inbox's density and layout (a select could not show what a density looks like), and the avatar crop. The access rows say the current session in words and carry no state tag, since the Word-And-Mark rule is for configuration state. The notices that always sound show a check and «Siempre suena» with its help, never a disabled checkbox. No token changes.

- **2026-11-05: the screens before sign-in share their components.** The sign-in's providers were hand-styled links, all filled, so two providers made two main moves; a failed list of providers left a card with no buttons and no way to try again, and an empty one said nothing of what to do. `UiButton` gains a link form (`href`), the providers move onto it under the weight rule (one is the action, two or more are secondary), and the sign-in shows loading, failure (with «Reintentar») and empty states. Every error notice before sign-in has a title, Tasu speaks only where it greets (the frame decides, so the organization form now greets too), and the retry of an organization that cannot be checked is the action. Klee One stays only in the cover's date on these screens.

- **2026-11-05: the screens before sign-in become «Agenda abierta».** Four screens copied one floating card at two widths (38 and 40rem) with Tasu at 9, 10 or 11rem, and only the login carried the theme. They now share `AuthFrame`: the indigo cover with the mark, the date and Tasu, and the paper page with the form at the start. The login card leaves the Pop layer, the tagline «Ayuda, sin complicaciones» goes, the plain sign-in greets by the hour, and the theme selector is on every screen before sign-in (ADR-0101). The full lockup no longer shows there: the cover is dark in both themes, so it carries the mark and the written name. A spine token (`--color-spine`) is the only new colour.
- **2026-11-05: the dark palette becomes «Sumi y añil» (ADR-0100).** The first dark palette translated the colours but not the planner: navy grounds, a pastel lavender action and lavender on the focus, the edges, two seals and the muted ink read as generic. The grounds are now warm sumi ink, the ink washi, and indigo is kept for the rail, the selected row and what can be pressed: a filled `#4a5bd8` with white words. Because that fill is 3.0:1 on the surface, `--color-action-text` carries the action as text or a line (in light it is `--color-action`, so light does not change), and the toast's words become the surface. The rail is told by its hue, the dark canvas is no longer tinted towards indigo and the dark shadows are warm. Tape, note, coral edge and the new, waiting and solved seals stay; the widget's dark theme does not change.
- **2026-11-02: two themes (ADR-0097).** The dark palette, the layer exception and `--color-surface-pane` / `--color-surface-pop`: the light theme had one surface token for every layer, and a token alone could not lift the pane and the pop layers in dark. Light renders exactly as before.
- **2026-11-04: one notice component.** Twenty-two views had copied their own yellow box, with two radii, five paddings and two weights, and the only sign of its meaning was the colour. They now use `UiNotice`, which also has the tones `info`, `error` and `success`; the panel's other error and success boxes move next. Every box keeps its copy, its condition and how it announces, and each now carries the triangle. All of them take the 6px of a small refusal. The SLA badge, the zendesk mapping flag and the untaken-escalation tag keep their form, since they are tags; the pending question in an escalation keeps its own too, until its material is decided.
- **2026-11-05: the escalation queues become work views.** At 1440×900 they sat in `ConfigPage`, with the first row at y=262 and y=285 and the table ending at 1328 px, and in the queue the badge between the number and the subject started the subjects at three x positions in three rows. They now have the inbox's one-row head (`QueueFrame`), the first row at about y=106 and the sheet on the whole work area; the badge joins the state in both lists and the subjects line up. The context line goes with the frame; «Mis derivaciones» keeps its «Todos tus productos» in the sentence beside the title. At 1024 px a row with a badge takes two lines, so the subject keeps its room. On a phone a row of «Mis derivaciones» gains a fourth line, for the state and its badge.
- **2026-11-05: the workflow canvas says what is unpublished.** With a draft it said nothing, and at 1440 px the seeded flow had 11 arrow labels, 5 on a status. It now has a top bar with the draft in words, seals on the nodes, words on an arrow only for conditions and «Sin publicar» (ADR-0099 reverses that part of ADR-0088 §2), a 24 px + with a 44 px active area and 24 px arrow ends at every zoom, and a bottom sheet on a phone. A status with no saved position gets the wider spacing; a saved position never moves.
- **2026-11-05: the error boxes join it.** The panel's inline error boxes now use `UiNotice` with the octagon, one radius and one padding; they keep their copy, their condition and how they announce. The ones in the tags and topics dialogs had lost their box (a scoped rule that never reached them) and get it back. Toasts, `UiState`, field errors, invalid edges, badges and the done state of a first step keep their form. No inline success box existed to move.
- **2026-11-05: a fact is a line.** The yellow box said four things: old data, a risk, a plain fact and even an internal question. A sentence that asks nothing of the agent now takes `tone="fact"`, a grey line with no box (no survey, seen through an escalation, the search lines of the queue, an active or cancelling Zendesk run, a finished migration, a shared Slack channel), so a warning means something again. The pending question on the escalation's page moves to the internal note's material with «interna, no sale al cliente» (golden rules 1 and 2). The API key's dialog says its sentence once, as a warning from the start. The contacts page's failed registry and the triage page's refusal join `UiNotice`. Token values do not change. If a line proves too easy to miss in use, the sentence goes back up to a notice.
- **2026-11-05: the ticket's escalations become rows.** At 1440×900, with two escalations, the section measured 1923 px between the tabs and the messages they control, a closed card could come before an open one, and the first message started at y=2585. The section moves above the tabs as one row per escalation, open only when the viewer must act. The escalation's page keeps its full card. Who follows a dialogue in progress pays one click, so the row carries the state, the SLA and who took it. The pending question in the pane takes the note's material; `message--pending` in the page's timeline is a different component and waits for proposal 14.
- **2026-11-05: the open list of a select belongs to the panel.** The status, priority and assignee selects could not show a seal, a tape or a person in the list the system drew. `UiSelect` keeps its `<select>` and turns on `base-select`, so all its uses share one list, while status, priority and agent options add a mark. A touch screen stays out on purpose: `base-select` skips the operating system's picker. Firefox has no `base-select`, and its list and closed select show the words alone.
- **2026-11-05: the section's pages move to a row above the title.** This reverses the side column chosen on 2026-10-29. At 1440×900 the column took 208 px, so the title started at x=432 on a page with it and at x=224 on one without, pages ended at 1416 or 1328 px, and «Tickets» read three times. At 1024 px the content had 568 px, at 768 px 512 px, and the column stood empty below its links. Now the title starts at x=224 on every page, every page ends at 1416 px, and the content has 1192, 776 and 720 px. The context line goes under the row and stays on a page with no row, where it is the only line naming the product. On a phone the 88×36 px select becomes a 44 px one across the width that says «Tickets: Estados». `ConfigPage` loses its 72rem limit, so tables grow at 1920 px; forms keep their own measure.
- **2026-11-04: the box of a row takes a column.** Below the queue's 62rem the box rode over the start of the tape on a hovered or focused row, so the open ticket's row read «11m» with no «URG», against the Tape-Is-Priority Rule, and it measured 18 px against the 24 px floor. It now has its own 2rem column at every width, the whole cell its target. Beside an open ticket the company ends in an ellipsis instead of wrapping, the status word reads whole and the filters fold behind «Filtros». The ticket column keeps its room on narrower cell padding; a ticket's tags (ADR-0091 §4) and a discarded ticket's deadline still add a line.
- **2026-11-04: the ticket pane docks its main move.** At 1440×900 in the 460 px pane the first message started near y=697 and the composer buttons sat below the fold, both `secondary`, so the view had no main action. The facts move to a two-column grid and the buttons to a foot at the bottom of the scroll, the reply first as `action`. The agent now cancels one composer to open the other, since the foot is gone while one is open; a draft is kept as before.
- **2026-11-04: the SLA badge leaves the tape's colours.** «En riesgo» and «Vencido» were painted with `--triage-*` right beside the priority tape, against the Tape-Is-Priority Rule: a NORM ticket at risk showed two amber pieces that meant different things. They now use the warning and error tokens with the normal ink and carry a clock; the words, the neutral, paused and met badges and the badge's height do not change. The ink holds on both grounds in both themes (16.4:1 and 15.5:1 in light, 11.6:1 and 12.6:1 in dark).
- **2026-11-04: the rail pins its foot.** At 1440×900 an administrator's «Cerrar sesión» sat below the fold, because the account scrolled with the navigation. The foot now stays in view and the navigation has its own scroller, reached by keyboard through its links; a window of about 600 px or less, or 200 % zoom, goes back to one scroll so the foot never covers a link. Still one link per section. Triage and «Mis derivaciones» stop borrowing the icons of Bandeja and «Derivaciones» (`funnel`, `swap-user`).
- **2026-10-22: the small sizes grow one step.** `--text-xs` goes from 12 to 13px and `--text-sm` from 13 to 14px; the body stays 15px. Most text sat at 12–13px, at the edge of the usual floors (Material 3 body 14–16px; 12px as the floor for secondary text). The priority tape keeps its own 0.75rem.
- **2026-10-20: the layered direction («A · Capas») replaces the flat one.** The Pop-Only Rule and "no shadows on rows, cards or panes" are replaced by the three heights (raised, pane, pop) and the Flat Row Rule; the canvas moves from neutral `#f3f4f7` to indigo-tinted `#eceff6` (sunken `#f4f6fa`, selected `#e4eaf9`, line `#e2e6ee`); `--radius-md` goes from 10 to 12px with 14px cards. Two elements come from direction «C»: Tasu in notifications and missing-configuration states, and the green «Encendido» state tag. Typography, hierarchy, the accent and the tape, seal and hanko red rules are unchanged. The token values land first; components adopt the shadows, the grouped rail and the summary cards in later steps.

- **URG tape is a deep vermilion (`#c8391f`), not solid brand coral `#ff7d61`.** White ink on coral fails AA. The ramp still reads as one coral family (solid → light coral), then amber, then blue.
- **Solved seal red was `#bf3a2d`**, moved from the contract's `#d9483b` so the seal word reaches 4.5:1; it is green since ADR-0160. **New seal is `#1d4fd8`** for the same reason.
- **A sixth seal, 閉 closed** (`seal-closed`), because the API has a `CLOSED` status category the contract's five kanji did not cover.
- **The re-stamp starts at scale 1.1 with −5° extra tilt**, not 1.08 as the contract described.
- **The rail is 200 px and the detail pane is 460 px** (the contract said ~420 px).
- **No counts in the rail:** the API has no count endpoint.
- **Default inbox order is priority, then longest since last activity** (`sort=triage`), a stand-in for SLA ordering.
- **The internal note's pin tape is blank and straight-edged** so it is never read as a priority tape.
