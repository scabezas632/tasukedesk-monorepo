---
name: Tasuke Desk customer widget
description: Support as correspondence. Letters from «Tú» and «Soporte» in the host's type and accent, with one hanko seal when a request is solved.
colors:
  accent: "#1e3a8a"
  accent-ink: "#ffffff"
  accent-hover: "color-mix(in srgb, #1e3a8a 82%, #111827)"
  ink: "#111827"
  surface: "#ffffff"
  muted: "color-mix(in srgb, #111827 70%, #ffffff)"
  line: "color-mix(in srgb, #111827 13%, #ffffff)"
  edge: "color-mix(in srgb, #111827 51%, #ffffff)"
  sunken: "color-mix(in srgb, #111827 4%, #ffffff)"
  hover: "color-mix(in srgb, #111827 6%, #ffffff)"
  selection: "color-mix(in srgb, #1e3a8a 22%, #ffffff)"
  danger: "#b42318"
  seal: "#bf3a2d"
typography:
  body:
    fontFamily: "var(--tasuke-font), else inherited from the host page"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  headline:
    fontFamily: "var(--tasuke-font-heading, var(--tasuke-font)), else inherited"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1.25
  title:
    fontFamily: "var(--tasuke-font-heading, var(--tasuke-font)), else inherited"
    fontSize: "1.125rem"
    fontWeight: 800
    lineHeight: 1.25
  panel-title:
    fontFamily: "var(--tasuke-font-heading, var(--tasuke-font)), else inherited"
    fontSize: "1rem"
    fontWeight: 800
    lineHeight: 1.25
  ticket-number:
    fontFamily: "var(--tasuke-font-heading, var(--tasuke-font)), else inherited"
    fontSize: "0.875rem"
    fontWeight: 700
    fontFeature: "tnum, lnum"
  letter-name:
    fontFamily: "var(--tasuke-font), else inherited"
    fontSize: "0.875rem"
    fontWeight: 700
  label:
    fontFamily: "var(--tasuke-font), else inherited"
    fontSize: "0.875rem"
    fontWeight: 700
  meta:
    fontFamily: "var(--tasuke-font), else inherited"
    fontSize: "0.8125rem"
    fontWeight: 400
    fontFeature: "tnum"
  status:
    fontFamily: "var(--tasuke-font), else inherited"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.2
  seal-kanji:
    fontFamily: "Tasuke Seal, Klee One, serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1
rounded:
  md: "10px"
  sm: "6px"
  round: "50%"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.5rem"
components:
  button-action:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "2.75rem"
  button-action-hover:
    backgroundColor: "{colors.accent-hover}"
  link-quiet:
    textColor: "{colors.accent}"
    rounded: "{rounded.sm}"
    padding: "0 0.5rem"
    height: "2.75rem"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
    height: "2.75rem"
  status-label:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.ink}"
    typography: "{typography.status}"
    rounded: "{rounded.sm}"
    padding: "0 0.5rem"
    height: "1.375rem"
  status-label-waiting-customer:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
  status-label-closed:
    textColor: "{colors.muted}"
  seal-solved:
    textColor: "{colors.seal}"
    typography: "{typography.seal-kanji}"
    rounded: "{rounded.round}"
    size: "3.5rem"
  launcher-button:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.round}"
    size: "3.5rem"
  launcher-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    width: "23.75rem"
---

# Design System: Tasuke Desk customer widget

## Overview

**Creative North Star: "Support as correspondence"**

A request is an exchange of letters between the customer and one voice, Support. The widget refuses the chat-bubble messenger and its fake liveness: no bubbles, no avatars, no agent names, no presence or typing, no response-time promises. Each message is a full-width letter headed «Tú» or «Soporte» with a quiet date at the right. Requests are a compact spine list. Status is a small neutral label. The only stamp is the vermilion hanko on a solved request.

Identity works in layers. The structure is neutral ink on surface and takes on the host product through seven public custom properties and `::part`. The type is the host page's own unless the host names a face. On top sits an optional Tasuke brand layer (the solved seal and Tasu in empty and error states), which `brand="off"` removes completely. With nothing set, a host gets Tasuke colours and radius in its own type.

Everything is written in one file, `src/theme/theme.ts`, and the colour test (`src/theme/__tests__/colors.spec.ts`) fails on a colour literal anywhere else.

**Key Characteristics:**
- Host-inherited type: the widget loads no interface font and names none.
- Full-width letters, Support's with a 2 px accent rule on the leading edge.
- A spine list with the ticket number in a fixed tabular column.
- Neutral status labels: only «Esperamos tu respuesta» is inverted, and only «Cerrado» is dashed.
- One stamp, the vermilion 済 seal, only in a solved request's header.
- 380 px launcher panel, full screen below 480 px, reflows at 320 px.

### Host theming contract (public API)

| Property | Default | Drives |
|---|---|---|
| `--tasuke-accent` | `#1e3a8a` | Anything pressable: actions, quiet links, focus ring, caret, `accent-color`, selection tint, Support's letter rule. Never status. `--tasuke-accent-ink` sits on it. |
| `--tasuke-accent-ink` | `#ffffff` in light, `#12172b` in dark | Text on the accent. A host that sets its own accent keeps this at 4.5:1 or more against it. |
| `--tasuke-font` | unset → inherits the page font through the shadow root | Interface text. |
| `--tasuke-font-heading` | `--tasuke-font`, else inherited | h1–h3 and ticket numbers. |
| `--tasuke-radius` | `10px` | Controls, inputs, the panel. Small radius is `min(radius, 6px)`. |
| `--tasuke-ink` | `#111827` | Text. Every neutral is mixed from ink and surface. |
| `--tasuke-surface` | `#ffffff` | Background. |
| `--tasuke-edge` | 51% ink on surface (`#868991`, 3.5:1 on white) | Edges of fields, selects and status labels, the list chevron and the topic elbow. |

Private `--_*` names are internal and may change. Hosts style through the eight public properties, the `theme` attribute and `::part`. A host that changes `--tasuke-ink` or `--tasuke-surface` keeps `--tasuke-edge` at 3:1 or more against its surface (WCAG 1.4.11), as it keeps its accent ink at 4.5:1 against its accent.

### Themes (ADR-0097)

The host chooses with `theme="light|dark|auto"`, on any element. Absent or unknown is light, and `auto` follows the visitor's `prefers-color-scheme`. The theme only changes the defaults, so a `--tasuke-*` the host sets wins in every theme.

Dark defaults: ink `#e8eaf4`, surface `#12172b`, accent `#a5b4fc`, accent ink `#12172b`, danger `#fda29b`, seal `#f0705f`. The shadow is mixed from black, because ink would glow on a dark surface. `themes.spec.ts` asserts the contrast of each pair in both themes.

## Colors

The palette is neutral ink on surface plus one host-owned accent. The danger red and the seal vermilion have one value per theme and no public property.

### Primary
- **Host Accent** (accent, default Planner Indigo): the colour of what can be pressed. Fills the action button and the launcher button and colours quiet links and the focus ring. In letters it appears only as Support's thin rule. Hover darkens it toward ink (accent-hover).
- **Accent Ink** (accent-ink): text on the accent, white in light and dark in the dark theme. Hosts that set their own accent keep at least 4.5:1 between the two.

### Tertiary
- **Hanko Vermilion** (seal): the brand layer's one stamp, mirrored from the admin panel's `seal-solved`. The host cannot theme it.

### Neutral
- **Ink** / **Surface**: text and ground. The host can override both.
- **Muted** (70 % ink): dates, ticket numbers, hints, loading text, closed labels. 6.6:1 on white.
- **Line** (13 % ink): row, letter, header and panel dividers.
- **Edge** (`--tasuke-edge`, default 51 % ink, 3.5:1 on white): field, select and status-label edges, the list chevron, the topic elbow.
- **Sunken** (4 % ink): status-label fill, the launcher's back-link strip, the follow-up notice.
- **Hover** (6 % ink): list row and icon-button hover.
- **Danger** (`#b42318`): field errors and the invalid field edge only.

### Named Rules
**The Accent-Is-Pressable Rule.** The accent marks actions, links and focus. The one non-pressable use is Support's 2 px letter rule, which marks the voice that answers. Status never takes the accent.

**The Mixed-Neutral Rule.** Every grey is a `color-mix` of ink and surface, so a host that changes ink or surface re-tints the whole structure. Don't add a literal grey.

**The One Stamp Rule.** Vermilion appears in the solved seal and nowhere else.

## Typography

**Body Font:** whatever the host page uses, or `--tasuke-font`.
**Heading Font:** `--tasuke-font-heading`, falling back to the body face.
**Seal Font:** `Tasuke Seal`, a one-glyph Klee One subset (済, U+6E08, SIL OFL 1.1). It is registered with `document.fonts.add` because `@font-face` is ignored inside shadow roots, and it falls back to a serif.

**Character:** the widget speaks in the host's voice. Hierarchy comes from weight (800 titles, 700 labels and names) and size steps, never from a borrowed display face.

### Hierarchy
- **Headline** (800, 1.25rem): view titles «Mis consultas» and «Nueva consulta».
- **Title** (800, 1.125rem): the request's subject in the thread header. Wraps anywhere.
- **Panel title** (800, 1rem): «Soporte» in the launcher bar.
- **Ticket number** (700, 0.875rem, heading face, muted, `tabular-nums lining-nums`): in the list column and the thread header.
- **Letter name** (700, 0.875rem, interface face): «Tú» / «Soporte».
- **Body** (400, 0.9375rem / 1.5, tabular figures throughout): letter bodies, capped at 70ch and kept with `pre-wrap`.
- **Meta** (400, 0.8125rem, muted): letter dates, list dates, opened date, hints.
- **Status** (700, 0.75rem / 1.2): status labels.

### Named Rules
**The Borrowed Voice Rule.** Never set an interface or heading face by default. Unset, `font-family` must stay invalid-at-computed-time so it inherits from the page. The test asserts that no default face is named.

**The Quiet Date Rule.** Dates are muted, 0.8125rem and tabular, at the right of the letter header. They are never a postmark, a stamp or a badge.

## Layout

- **Spacing scale:** 0.25 / 0.5 / 0.75 / 1 / 1.5rem (steps 1–5). Views pad at step 4. Rows pad at step 3 vertically and step 4 horizontally.
- **Tap target:** 2.75rem minimum height on buttons, rows, inputs, icon buttons and quiet links.
- **Launcher:** a 3.5rem round button fixed 1.5rem from the bottom-right corner. The panel is a modal `<dialog>` `min(23.75rem, 100vw − 3rem)` wide and `min(40rem, 100dvh − fab − 4.5rem)` tall, anchored above the button. The rows are header bar, back-link strip (hidden on the list) and a scrolling body with `overscroll-behavior: contain`.
- **Phone (`max-width: 479.98px`):** the panel fills the screen with no border and no radius.
- **Spine list:** an `<ol>` grid with columns `[number] max-content [main] 1fr [chevron] auto`. Rows use `subgrid`, so the number column has one width across all rows and a status change never reflows the list. The main cell holds the subject (700) over a meta line (status label, short date, origin).
- **Thread:** header (number + status on one line, subject, opened date, seal at the right when solved), then letters stacked full width with dividers, then the reply form.
- **Sticky reply:** the reply form is `position: sticky; bottom: 0` on the surface, with a top divider. The textarea starts at 2 rows and grows with its text up to 12rem, then scrolls. A request waiting for the customer opens on its last letter.
- **Reflow at 320 px and at 200 % text:** letter headers wrap the date under the name. Status labels wrap (`overflow-wrap: anywhere`). The action button keeps to the end of its line (`margin-inline-start: auto`) when the hint wraps above it. Nothing scrolls sideways (`test/layout.spec.ts`, `test/launcher.spec.ts`).

## Elevation & Depth

The widget is flat inside. Rows, letters and headers are separated by 1 px lines, not lifted. Only the launcher's two floating pieces sit above the host page.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 16px 40px color-mix(in srgb, ink 20%, transparent), 0 2px 8px color-mix(in srgb, ink 10%, transparent)`): the launcher button and the panel only.
- **Support rule** (`inset 2px 0 0 accent`): the leading-edge rule on Support's letters. It is drawn as an inset shadow, not elevation.
- **Seal rings** (`inset 0 0 0 2.5px seal, inset 0 0 0 4px surface, inset 0 0 0 5px seal`): the hanko's double ring. A drawing, not elevation.

### Named Rules
**The Float-Only-Above-The-Page Rule.** Only the launcher button and panel cast a shadow. Nothing inside a view does.

## Shapes

- Controls, inputs, selects and the panel use the host radius (default 10px).
- Small things use `min(radius, 6px)`: status labels, quiet links, icon buttons and the notice. A host radius of 0 squares everything.
- Two things are round: the launcher button and the seal.
- Edges are 1 px everywhere. The CLOSED status label uses a dashed edge. The new-ticket form hangs a subtopic from its parent with a 1 px edge elbow.
- Icons are inline SVG on a 20 grid with a 1.75 stroke, round caps, `currentColor` and `aria-hidden`. The set is chevron, back, close and speech.

## Components

### Buttons
- **Action:** accent fill, white 700 text, host radius, 0.5rem × 1rem padding, at least 2.75rem tall. Hover moves to accent-hover over 150 ms. While sending it is `aria-disabled`, shows a `progress` cursor and drops to 0.72 opacity, but stays focusable.
- **Quiet:** accent text, 600, 1 px underline at 0.2em offset that thickens to 2 px on hover. Used for retry, «Cargar más» and the «‹ Mis consultas» back link (which drops the underline).
- **Icon button:** a 2.75rem square in muted colour. On hover it gets the hover fill and ink colour. Used for close.

### Status label (ADR-0043)
Fixed copy per status category: Recibido, En curso, Esperamos tu respuesta, En pausa, Resuelto, Cerrado (en: Received, In progress, Waiting for your reply, On hold, Solved, Closed). By default the label is a sunken fill with a 1 px edge and ink text. **WAITING_CUSTOMER** is inverted, surface text on ink, because it is the one status that asks something of the customer. **CLOSED** is transparent with a dashed edge and muted text, so it differs by edge as well as by word. Parts: `status` plus `status-<category>`. The list keeps a plain «Resuelto» label and never shows a seal.

### Letter
An `<article>` labelled by its `<h3>` («Tú» / «Soporte»). The header is a flex row with the name on the left and a `<time>` on the right that wraps under the name when it doesn't fit. The body is `pre-wrap` and at most 70ch wide. Support letters add the 2 px accent rule. Letters show public content only, with no agent names.

### Spine list row
A full-width `<button>` inside each `<li>`: number, then subject and meta, then the chevron (edge colour). Hover gets the hover fill. Focus uses an inset ring (offset −3px) so it isn't clipped. An empty subject reads «Sin asunto · {date}».

### Inputs / Fields
The label sits above the control (700, 0.875rem) and «(opcional)» or hints are muted 0.8125rem. Controls have a 1 px edge, the host radius and a surface fill. On focus they keep the 3 px accent outline at offset 0 and the edge turns accent. An invalid field gets a danger edge plus a danger sentence below (`aria-describedby`). The topic is up to three cascading selects, each nested level indented 1.5rem with an elbow, and the chosen path is echoed muted.

### Launcher
The bar holds «Soporte» (focus target on return to the list) and close. The back-link strip is sunken. The panel enters with a 200 ms fade and a 0.5rem rise. The backdrop is transparent, and a click outside, Escape or close closes the panel and returns focus to the button. The views stay mounted while the panel is closed, so drafts survive.

### States
Loading is muted text with `role="status"`. Empty and error are centred: Tasu art (6rem, `alt=""`, brand layer only), a 700 title (max 32ch), muted text (max 36ch) and an optional quiet «Reintentar». Error uses `role="alert"`. Poses: empty → inbox-zero; not found → searching; other errors → fixing. With `brand="off"` the sentence stands alone.

### Solved seal (signature, brand layer)
A 3.5rem circle with a vermilion double ring and 済 in Tasuke Seal 600 at 1.625rem, rotated −7°, `aria-hidden` (the «Resuelto» label carries the meaning). It renders only in the thread header, only when the category is SOLVED and only when the brand layer is on.

### Parts
| Element | Parts |
|---|---|
| `tasuke-launcher` | `launcher-button`, `panel`, `panel-header`, `title`, `close`, `back`, `panel-body` |
| `tasuke-my-tickets` | `header`, `new-ticket`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`, `ticket-subject`, `ticket-meta`, `status`, `load-more`, `state`, `error`, `tasu` |
| `tasuke-ticket-thread` | `header`, `ticket-number`, `status`, `seal`, `notice`, `letters`, `letter`, `letter-customer`, `letter-support`, `letter-body`, `reply`, `reply-input`, `send`, `state`, `error`, `tasu` |
| `tasuke-new-ticket` | `form`, `topic`, `topic-1`, `topic-2`, `topic-3`, `topic-path`, `subject`, `message`, `submit`, `status` |

Every status label also exposes `status-new | status-open | status-waiting-customer | status-on-hold | status-solved | status-closed`. The views inside the launcher have their own shadow roots, so their parts are styled through the view tags.

### Accessibility contract
- Target WCAG 2.2 AA. Every action, input, row and icon button has a 2.75rem target.
- Focus is a 3 px accent outline at 2 px offset (inputs offset 0, list rows −3 px). Focus moves on view change (title, back link, first form field) and returns to the launcher button on close.
- The launcher is a modal `<dialog>`, so the page behind is inert.
- Live regions: loading, sent and follow-up notices use `role="status"`, errors use `role="alert"`, and empty ones are hidden.
- The seal, icons and Tasu art are decorative and hidden. Words carry every state.
- Under `prefers-reduced-motion: reduce`, every transition and animation is off.
- Muted text is 6.6:1 on white and 6.1:1 on sunken. `test/layout.spec.ts` asserts 4.5:1 on rendered text.
- The edge of fields, selects and status labels defaults to 51% ink (#868991, 3.5:1 on white), the least share at 3.4:1, which leaves a margin over the 3:1 of WCAG 1.4.11. It holds for the Tasuke ink and surface only: a host that changes them sets `--tasuke-edge` to keep 3:1 against its surface. `src/theme/__tests__/colors.spec.ts` checks the default mix and `test/layout.spec.ts` the rendered edges and that `--tasuke-edge` is applied.

## Do's and Don'ts

### Do:
- **Do** write every colour, font, radius and space in `src/theme/theme.ts`, as a public `--tasuke-*` property with a Tasuke `var()` fallback or a private `--_*` mixed from them.
- **Do** keep the accent for what can be pressed, plus Support's 2 px letter rule.
- **Do** show status with the fixed category label, neutral, with WAITING_CUSTOMER inverted and CLOSED dashed.
- **Do** keep the ticket number in the fixed tabular column of the spine list.
- **Do** head every message «Tú» or «Soporte» with a quiet tabular date at the right.
- **Do** keep the reply box sticky at the foot and the action at the end of its line.
- **Do** gate the seal and Tasu on `brandOn`; `brand="off"` must leave no trace of either.
- **Do** expose a `::part` for anything a host may reasonably restyle, and list it in the README.
- **Do** verify every view at 380 px, at 390 and 320 px full screen, and at 200 % text.

### Don't:
- **Don't** name or load an interface font. The host's type is the default.
- **Don't** set messages in chat bubbles (the launcher's speech-bubble icon is the one bubble, an entry-point affordance), or add avatars, agent names, presence, typing indicators, read receipts or response-time promises.
- **Don't** tint a status with the accent or any hue, or tell statuses apart by colour alone.
- **Don't** use the seal anywhere but a solved request's header: not in the list, not as decoration, not for other statuses.
- **Don't** use vermilion for anything but the seal.
- **Don't** lift anything inside a view with an elevation shadow. Only the launcher button and panel float; the inset Support rule and seal rings are drawings.
- **Don't** put Tasu anywhere but empty and error states.
- **Don't** use an icon font or glyph characters as icons. Use the inline 20-grid SVG set.
- **Don't** write a hex or colour function outside the theme file. The colour test fails.
