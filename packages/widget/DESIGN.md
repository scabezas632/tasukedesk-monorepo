---
name: Tasuke Desk customer widget
description: Own brand with the rhythm of a case (B′, ADR-0107). Every request is a case card that says what happens and what is expected of the customer, in the bundled Tasuke Sans, with the product's colours and logo.
colors:
  accent: "#1e3a8a"
  accent-ink: "#ffffff"
  accent-hover: "color-mix(in srgb, accent 82%, ink)"
  ink: "#111827"
  surface: "#ffffff"
  ground: "color-mix(in srgb, ink 5%, surface)"
  card: "{colors.surface}"
  muted: "color-mix(in srgb, ink 70%, surface)"
  line: "color-mix(in srgb, ink 13%, surface)"
  edge: "color-mix(in srgb, ink 51%, surface)"
  sunken: "color-mix(in srgb, ink 4%, surface)"
  hover: "color-mix(in srgb, ink 6%, surface)"
  status-tint: "color-mix(in srgb, accent 10%, surface)"
  header-bg: "{colors.accent}"
  header-ink: "{colors.accent-ink}"
  header-hover: "color-mix(in srgb, header-ink 16%, header-bg)"
  selection: "color-mix(in srgb, accent 22%, surface)"
  danger: "#b42318"
  seal: "#bf3a2d"
typography:
  body:
    fontFamily: "var(--tasuke-font), else 'Tasuke Sans' (bundled Plus Jakarta Sans), system-ui, sans-serif; font=host inherits the page's font"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  greeting:
    fontFamily: "var(--tasuke-font-heading), else the body face"
    fontSize: "1.375rem"
    fontWeight: 800
    lineHeight: 1.25
  headline:
    fontFamily: "var(--tasuke-font-heading), else the body face"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1.25
  case-title:
    fontFamily: "var(--tasuke-font-heading), else the body face"
    fontSize: "1.1875rem"
    fontWeight: 800
    lineHeight: 1.25
  panel-title:
    fontFamily: "var(--tasuke-font-heading), else the body face"
    fontSize: "1rem"
    fontWeight: 800
  section-title:
    fontSize: "0.875rem"
    fontWeight: 800
  message-name:
    fontSize: "0.875rem"
    fontWeight: 700
  meta:
    fontSize: "0.8125rem"
    fontWeight: 400
    fontFeature: "tnum"
  status:
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.2
  field:
    fontSize: "1rem"
  seal-kanji:
    fontFamily: "Tasuke Seal, Klee One, serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1
rounded:
  base: "var(--tasuke-radius), else the product's radius, else 10px (0–24)"
  card: "min(r × 1.6, r + 6px)"
  control: "min(r × 1.2, r + 2px)"
  sm: "min(r, 6px)"
  pill: "999px"
  round: "50%"
elevation:
  float: "0 16px 40px color-mix(in srgb, shadow-ink 20%, transparent), 0 2px 8px color-mix(in srgb, shadow-ink 10%, transparent)"
  raised: "0 1px 2px color-mix(in srgb, shadow-ink 6%, transparent), 0 8px 24px color-mix(in srgb, shadow-ink 10%, transparent)"
  flat: "0 0 0 1px {colors.line}"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.5rem"
  tap: "2.75rem"
components:
  launcher-pill:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.pill}"
    height: "3rem"
    elevation: "{elevation.float}"
  launcher-panel:
    backgroundColor: "{colors.ground}"
    rounded: "{rounded.card}"
    width: "min(var(--tasuke-panel-width, 23.75rem), 100vw − 3rem)"
    height: "min(var(--tasuke-panel-height, 40rem), 100dvh − 3rem − 4.5rem)"
    elevation: "{elevation.float}"
  panel-header:
    backgroundColor: "{colors.header-bg}"
    textColor: "{colors.header-ink}"
  card-raised:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.card}"
    elevation: "{elevation.raised}"
  card-flat:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.card}"
    elevation: "{elevation.flat}"
  status-block:
    backgroundColor: "{colors.sunken}"
    rounded: "{rounded.control}"
  status-block-waiting-customer:
    backgroundColor: "{colors.status-tint}"
  button-action:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
  button-secondary:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    border: "1px {colors.edge}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
  input:
    backgroundColor: "{colors.surface}"
    border: "1px {colors.edge}"
    rounded: "{rounded.control}"
    typography: "{typography.field}"
  status-label:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.ink}"
    border: "1px {colors.edge}"
    rounded: "{rounded.sm}"
    typography: "{typography.status}"
  status-label-waiting-customer:
    backgroundColor: "{colors.status-tint}"
    border: "1px {colors.accent}"
    icon: "clock in {colors.accent}"
  status-label-closed:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    border: "1px dashed {colors.edge}"
  bubble-customer:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "min(16px, card) with a 4px tail corner"
  bubble-support:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    elevation: "{elevation.flat}"
  seal-solved:
    textColor: "{colors.seal}"
    typography: "{typography.seal-kanji}"
    rounded: "{rounded.round}"
    size: "3.5rem"
---

# Design System: Tasuke Desk customer widget

## Overview

**Creative North Star: "Own brand with the rhythm of a case" (B′, ADR-0107)**

The widget has a voice of its own and is organised around the case, not the conversation. Every request opens with a case card: its number, the day it was opened, the customer's subject and a status block that says what is happening and what Support expects from the customer. The request that waits for the customer is the one thing in the panel that stands out. The help desk is asynchronous, so the widget never pretends to be a live chat: no agent names, no presence, no typing, no response-time promises, in either variant.

Identity works in three layers:

1. **Structure:** ink on surface over a `ground`, white cards in two depths, one accent. It takes on the product through twelve public custom properties, the product's appearance configured in the admin panel, and `::part`.
2. **Type:** the bundled Tasuke Sans face by default. The host can write in its own face (`font="host"` or `--tasuke-font`).
3. **Brand layer:** the header mark, Tasu in empty and error states, dressed for the category the brand chose (ADR-0185), and the solved seal. `brand="off"` removes all of the Tasuke layer; `tasu` and `seal` remove one piece each. The product's own logo is not part of the Tasuke layer and stays.

Every colour, font and radius is written in `src/theme/theme.ts`. The colour test (`src/theme/__tests__/colors.spec.ts`) fails on a colour literal anywhere else. The product's appearance enters through `src/theme/appearance-sheet.ts`, which writes only private `--_product-*` names.

**Key characteristics:**

- Tasuke Sans (Plus Jakarta Sans, 400–800, Latin subset) travels inside the bundle; nothing is fetched from a font CDN.
- A filled header in the accent (or the product's header colours) carries the only mark in the panel.
- The case card with its status block heads every request. «Esperamos tu respuesta» sits on an accent tint with a clock icon and its words.
- A grey ground with cards in two depths: raised for what leads a view, flat for the rest.
- Radii derive from one value, so a square product (radius 0) stays square.
- Two variants: `case` (message cards and a reply view) and `chat` (bubbles and an always-open composer). Only messages and reply differ.
- A pill launcher «Ayuda» with the count of requests waiting for the customer.
- An academy (`tasuke-academy`, ADR-0170 §8) that a product puts in a page of its own, with the same cards, type and accent, a menu beside them and no panel around it.

## Named Rules

**The Own-Voice Rule** (replaces *Borrowed Voice*). The widget writes in Tasuke Sans unless the host says otherwise. `--tasuke-font` wins when set. `font="host"` (or a product whose appearance says `host`) unsets the bundled face, so `font-family` inherits the page's font through the shadow root. The face is registered with `document.fonts.add` from bytes in the bundle, never from Google Fonts or another CDN, so the host's visitors are never sent to a third party.

**The Case-First Rule.** A request is a case, not a chat log. The case card (number, opening day, subject, status block) comes first in both variants. Messages follow it, and replying is an explicit action.

**The Accent-Acts-And-Asks Rule** (replaces *Accent-Is-Pressable*). The accent marks what can be pressed (actions, links, focus, the customer's chat bubble) and the one status that asks something of the customer. That status always carries its words and a clock icon too, never colour alone. Other statuses stay neutral.

**The Two-Depths Rule** (replaces *Float-Only-Above-The-Page*). Inside the panel a card is either raised (soft shadow) or flat (a 1 px line). Raised is kept for what leads a view: the home card, the case card and Support's messages in `case`. Only the launcher pill and the panel float above the host page.

**The Header-Only Mark Rule.** The mark (the product's logo, the Tasuke mark or the product name) lives only in the panel header. It never sits beside a message, in either variant. The one other place is a certificate of the academy (ADR-0170 §7), which people show to others: it carries the logo and the colours the product chose for its certificates, on white paper in both themes (see **Academy, certificate**). In `chat` no mark and no person appear beside Support's bubbles (user decision of 2026-11-12: a wide wordmark at 28 px was illegible).

**The Mixed-Neutral Rule.** Every grey, the ground included, is a `color-mix` of ink and surface. A host or product that changes ink or surface re-tints the whole structure. Don't add a literal grey.

**The Service-State Rule** (ADR-0173 §4). An incident of the service is the one thing on a tint of its own: orange while it is open, green once resolved, in the cards and rows of the home, over «Nueva consulta» and in the pill of its detail. It always says its state in words beside an icon («Caído» with a crossed circle, «Con problemas» with a triangle, «Resuelto» with a check). The tints (`serviceColors` in `theme.ts`) are mixed from a hue, ink and surface, so they follow the theme and the product's colours; `themes.spec.ts` asserts their contrast in both themes. No other part of the widget uses them.

**The One Stamp Rule.** Vermilion appears in the solved seal and nowhere else.

**The Honest-Async Rule.** In both variants: public messages only, no agent names, no avatars of people, no presence, no «escribiendo…», no read receipts, no response-time promises.

## Colors

The palette is ink and surface, one accent, and the header pair. Danger and the seal have one value per theme and no public property.

| Token | Default (light) | Use |
|---|---|---|
| accent | `#1e3a8a` | Actions, quiet links, focus ring, caret, `accent-color`, the customer's bubble, Support's message name in `case`, the waiting status edge and clock. |
| accent-ink | `#ffffff` | Text and icons on the accent. |
| accent-hover | 82 % accent into ink | Hover of an action. |
| ink / surface | `#111827` / `#ffffff` | Text and card ground. |
| ground | 5 % ink | The panel body under the cards. |
| card | surface | Cards, bubbles of Support, secondary buttons. |
| muted | 70 % ink | Dates, numbers, hints. 6.6:1 on white. |
| line | 13 % ink | Flat card edge, dividers, the docked foot's top edge. |
| edge | 51 % ink (`#868991`, 3.5:1 on white) | Fields, selects, status labels, secondary buttons, the list chevron. |
| sunken | 4 % ink | Status labels and the neutral status block. |
| hover | 6 % ink | Row and button hover, skeleton blocks. |
| status-tint | 10 % accent into surface | The waiting status label and status block. Ink on it is a validated pair (ADR-0107 point 20). |
| header-bg / header-ink | accent / accent-ink | The panel header. |
| header-hover | 16 % header-ink into header-bg | Header buttons on hover, the Tasuke mark's square. |
| danger | `#b42318` | Field errors and the invalid edge only. |
| seal | `#bf3a2d` | The hanko only. |

### Themes (ADR-0097)

`theme="light|dark|auto"` on the element picks the defaults. With no attribute, the product's theme applies (point 22); with neither, light. `auto` follows `prefers-color-scheme`. The theme changes only the `--_default-*` names, so every `--tasuke-*` and product colour still wins in every theme.

Dark defaults: ink `#e8eaf4`, surface `#12172b`, accent `#a5b4fc`, accent ink `#12172b`, danger `#fda29b`, seal `#f0705f`. The shadow mixes from black, because ink would glow on a dark surface. The dark theme also swaps which header logo shows. `themes.spec.ts` asserts the contrast of each pair in both themes, the status tint included.

## Typography

- **Interface face:** `Tasuke Sans`, the bundled Plus Jakarta Sans 2.071 (SIL OFL 1.1, no Reserved Font Name), variable 400–800, cut to Latin and Spanish/English punctuation: 16,508 bytes of woff2 (`src/brand/plus-jakarta-sans-latin.woff2`, provenance and hash in `src/brand/provenance.json`, embedded by `scripts/encode-brand.mjs` into `brand-font.ts`). It is registered under its own family name, so it never stands in for a Plus Jakarta Sans the page loads. The fallback is `system-ui, sans-serif`.
- **When it is registered:** once per document, and only when an element that writes in it knows its product (`api-url` and `product-key`). A page with `font="host"` never decodes it.
- **`font="brand|host"`:** the attribute, then the product's `font`, then `brand`. `host` sets `--_brand-font: initial`, so `font-family` inherits the page's.
- **Heading face:** `--tasuke-font-heading`, else the interface face.
- **Seal face:** `Tasuke Seal`, a one-glyph Klee One slice (済, U+6E08, SIL OFL 1.1), registered the same way, with a serif fallback.

### Hierarchy

- **Greeting** (800, 1.375rem): «Hola, ¿en qué te podemos ayudar?» in the home header.
- **Page title** (800, 1.75rem, −0.01em; 1.5rem on a phone): what each page of the academy's menu is, «¿Qué necesitas resolver?» in its home, and how an exam went. It is a page of the product, not a panel.
- **Headline** (800, 1.25rem): «Tus consultas», «Nueva consulta», «Responder» outside the launcher, the sent confirmation, the next step of the academy's home and the name of the course or the certificate open in it. The question of an exam on screen is 1.375rem.
- **Case title** (800, 1.1875rem): the customer's subject (the number when it is empty), and the title of an article.
- **Panel title** (800, 1rem): the header title («Soporte», «Nueva consulta», «Consulta enviada», «Responder»).
- **Page section** (800, 1.125rem): «Temas» and «Cursos que completaste» in the home of the academy. The name of a card of a topic is 1rem, and so is the academy's over its menu (1.0625rem).
- **Section title** (800, 0.875rem): «Tus consultas recientes», «Historial de la consulta»; list groups at 0.8125rem.
- **Message name** (700, 0.875rem): «Tú escribiste» / «Soporte respondió», Support's in the accent.
- **Body** (400, 0.9375rem / 1.5, tabular figures): message bodies, at most 70ch, `pre-wrap`.
- **Meta** (0.8125rem, muted): dates, the case meta line, hints, how long an article takes («3 min»); at 600, how far a customer is in a course and what they completed, or how long it takes until they start it («4 artículos · unos 12 minutos», ADR-0178). Who a course is for is in ink, of the size of its description.
- **Status** (700, 0.75rem / 1.2): status labels; chat day pills and bubble times are 0.75rem too.
- **Fields** (1rem): every input, select and textarea is 16 px, so iOS does not zoom.

## Layout

- **Spacing:** 0.25 / 0.5 / 0.75 / 1 / 1.5rem. Views pad at step 4.
- **Tap target:** 2.75rem minimum on buttons, rows, inputs and icon buttons.
- **Launcher pill:** 3rem tall, 1.5rem from the bottom-right corner, fixed.
- **Panel:** a modal `<dialog>` `min(var(--tasuke-panel-width, 23.75rem), 100vw − 3rem)` wide and `min(var(--tasuke-panel-height, 40rem), 100dvh − 3rem − 4.5rem)` tall, anchored above the pill. Rows: the header, then a scrolling body on the ground with `overscroll-behavior: contain`. On the home the header grows and the home card climbs 2.5rem over it.
- **Panel size (ADR-0117):** the customer drags the `resize-handle` at the panel's top-left corner (0.75rem, as wide as the header's left padding, so it never covers Back), from 20rem × 24rem to the window less its edges and the space above the pill. Arrows resize per axis by 1rem (Shift 4rem; up and left grow), Home or a double click restore the initial size, a cancelled gesture restores the size before it. The size is kept in `localStorage` (`tasuke.widget.panel-size:<product-key>`, `…:group:<group-key>`) and fitted to the window on opening and on resize (`test/panel-resize.spec.ts`).
- **Text size (ADR-0175):** the customer reads at 100, 115, 130 or 150 %. Every font size is multiplied by `--_text` when an element's styles are defined (`src/theme/scaled-text.ts`): write it in `rem` as always and it grows; spaces, icons and targets do not. A container query about how much text fits is written in `em`, which there is the container's own text, so it answers to the choice and to the browser's font size. «A−», the value and «A+» are outlined buttons in the ink of where they are: in the launcher under the header's row, opened by «Aa»; in the academy, at the top right of every page. The elements on their own follow the size without showing them (`test/text-size.spec.ts`).
- **Phone (`max-width: 479.98px`):** the panel fills the screen with no radius and has no resize handle.
- **Academy:** as wide as the space the page gives it, on the page's own ground (it paints none). It measures itself, not the window, because the page of a product may have a menu beside it. From 52rem on, its menu is a column of 14.5rem that stays while the page moves, under a header of the product when it says how tall it is (`--tasuke-academy-top`); with less, it folds. The topics of the home are two columns of cards from 34rem of page on, and the rows of a single card with less; the cards of a topic go one under the other in as many columns of at least 20rem as fit. The articles of a course, an article and an exam keep the 70ch measure of the text, aligned to the start. One certificate is the sheet (at most 47.5rem) and, from 52rem on, a column of 27rem beside it, 2rem apart; under that they are stacked.
- **Portal of the academy (`layout="cover"`, ADR-0176 §3, ADR-0186):** the whole window, with no column beside a page. Bands from edge to edge tell it apart. The first is the line of the menu, of 4.5rem in the colour of the header: the brand, which leads to the home with no change under the pointer but the pointer itself, the pages with the open one underlined, and at the corner three dots of 44px («Opciones», said and not seen), at every width: they open a card over the page, which pushes nothing, with the size of the text and, under a line, the way out. It folds with Escape, by pressing outside and when the keyboard leaves it; with less than 60em the menu folds. Joined to it, in the same colour, is what the page is: the home, a course, a path, a finished course and an exam. «Cursos», «Rutas», a topic and what a search found have their title and the search on the surface, with a line under them. Then what there is, on a ground of 12 % ink, and the foot in the ink. The lines of a page are up to 82rem, in the middle of a wider window; the menu and a lesson use all of it. The highlight of the brand (ADR-0182 §1), when it has one, marks where to go on: the button, the bar in the colour of the header, and the mark and the soft ground of the step they are in. It is never the colour of a text, its own ink goes on it, and without it they are in the ink of what they are on. What is done has a green of its own, `--_done`. An article is on the surface, to be read: its words at 1.0625rem over 1.65, in lines of 65 to 75 characters, with what is beside them and both in the middle of the window.
- **Docked foot:** in the launcher (`layout="panel"`), the submit of «Nueva consulta» (with the row of the articles over it, ADR-0170 §4), the thread's «Responder» foot and the chat composer stay at the foot of the panel with a line above them; so does the question of an open article.
- **A table of an article with little width** (under 30rem of its own, by a container query, in the widget and the academy alike) is read by row: the first cell heads a block and each other column is «name … value» under it. It stays a table for assistive technology; wider, it is the table as written.
- **Reflow at 320 px and at 200 % text:** message headers wrap the date under the name, status labels wrap (`overflow-wrap: anywhere`), the product name in the header cuts with an ellipsis, the place of an article in its course goes over the title when the row is narrower than 12rem. Nothing scrolls sideways (`test/layout.spec.ts`, `test/launcher.spec.ts`).

## Elevation and shape

- **Float:** the launcher pill and the panel only.
- **Raised:** the home card, the case card, Support's message cards in `case`.
- **Flat (1 px line):** list rows, the topic and message cards of the form, the reply card, the quoted question, the customer's message cards (transparent), Support's chat bubbles, the chat day pill, every card of the academy (nothing leads it). In its portal that line is 35 % ink instead of 13 %, since the ground under it is darker.
- **Radii** derive from `r` (`--tasuke-radius`, else the product's 0–24, else 10px):
  - **card:** `min(r × 1.6, r + 6px)`: the panel, cards, list rows (16 at the default);
  - **control:** `min(r × 1.2, r + 2px)`: buttons, fields, selects, the status block, the Tasuke mark (12 at the default);
  - **sm:** `min(r, 6px)`: status labels, quiet links, code blocks, inline images.
  - A radius of 0 squares everything except the round things: the pill, the count, the seal, the chat send button, the day pill and the switch of the academy.
- **Drawings, not elevation:** the seal's double ring (`inset 0 0 0 2.5px seal, inset 0 0 0 4px surface, inset 0 0 0 5px seal`).
- **Icons:** inline SVG on a 20 grid, `currentColor`, `aria-hidden`: chevron, back, close, speech, plus, clock, check, send; book, up, down and pencil in the articles of a request; eye and lock beside a certificate that is public or private; info, bulb and warning in the notices of an article; magnifier in the academy's search field; award beside «Con certificado» and in the last step of a course; in the menu of the academy, house, numbered steps, book, award and building, and the menu and down of its button on a phone; three dots for the steps that are counted together.

## Host theming contract (public API)

### Custom properties

Set them on the element or any ancestor. They win in every theme and over the product's appearance.

| Property | Default | Drives |
|---|---|---|
| `--tasuke-accent` | `#1e3a8a`; dark `#a5b4fc` | Everything pressable, the customer's bubble, the waiting status. |
| `--tasuke-accent-ink` | `#ffffff`; dark `#12172b` | Text on the accent. Keep 4.5:1 against it. |
| `--tasuke-ink` | `#111827`; dark `#e8eaf4` | Text; every neutral mixes from it. |
| `--tasuke-surface` | `#ffffff`; dark `#12172b` | Card ground; every neutral mixes from it. |
| `--tasuke-edge` | 51 % ink on surface | Fields, selects, status labels. Keep 3:1 against the surface (WCAG 1.4.11). |
| `--tasuke-header-bg` | the accent | The panel header's fill. A plain header is `var(--tasuke-surface)`. |
| `--tasuke-header-ink` | the accent ink | Text and icons in the header. |
| `--tasuke-radius` | `10px` | The base radius every other radius derives from. |
| `--tasuke-font` | Tasuke Sans | Interface face. |
| `--tasuke-font-heading` | `--tasuke-font`, else Tasuke Sans | Titles and headings. |
| `--tasuke-panel-width` | `23.75rem` | The launcher panel's initial width, cut to the window. |
| `--tasuke-panel-height` | `40rem` | The launcher panel's initial height, cut to the space above the pill. |
| `--tasuke-academy-top` | `0px` | How tall a header of the product fixed over the academy is: its menu stays under it. |

### Attributes (every element)

| Attribute | Values | Absent |
|---|---|---|
| `theme` | `light`, `dark`, `auto` (reflected property) | the product's theme, else light |
| `brand` | `off` | on: the Tasuke mark, Tasu and the seal may show |
| `tasu` | `off` (any other value is on) | the product decides, else on |
| `seal` | `off` (any other value is on) | the product decides, else on |
| `variant` | `case`, `chat` | the product decides, else `case` |
| `font` | `brand`, `host` | the product decides, else `brand` |
| `layout` | `home` (`tasuke-my-tickets`), `panel` (`tasuke-new-ticket`, `tasuke-ticket-thread`) | standalone layout |

`brand="off"` beats `tasu` and `seal`, and removes the Tasuke mark, but never the product's logo (hide that with `::part(logo)`). With the seal off, the status label and the status line still say in words that the request is solved. The launcher passes every attribute above (except `layout`, which it sets itself) to its views.

### Precedence

**Host (CSS and attributes) > product appearance > Tasuke defaults.** The API already resolves the product over the organization (ADR-0107 point 22), so the widget sees one appearance.

- **Colours and radius:** the theme reads `var(--tasuke-x, var(--_product-x, var(--_default-x)))`. `appearance-sheet.ts` writes the product's values as private `--_product-*` names in one sheet per shadow root, never the public names. A `--tasuke-*` set anywhere by the host, on the element or an ancestor, wins with no special rule.
- **Derived roles:** when the product's edge equals the mix of its ink and surface, or its header equals the accent and accent ink, the sheet leaves them to the theme. A host that sets only `--tasuke-accent` still gets a header in that accent.
- **Product theme:** applies only to an element with no `theme` attribute.
- **Switches and choices** (`tasu`, `seal`, `variant`, `font`): the attribute, then the product, then the default.

Private `--_*` names are internal and may change. Hosts style through the twelve public properties, the attributes above and `::part`. A host that sets colours by CSS answers for their contrast; the API measures only what the panel saves, and warns without refusing (ADR-0119).

### Appearance fetch and cache

- **The read:** `GET /v1/widget/appearance` through the SDK (`widgetAppearanceLoad`) with the `product-key` header and no customer token, so the widget can paint before it authenticates. The API answers only allowed origins (ADR-0044), with a strong `ETag` and `Cache-Control: no-cache`.
- **Checked on arrival:** every field is checked before it reaches a style sheet: six-digit hex colours, a whole radius of 0–24, known enums, booleans, `http(s)` logo URLs. An answer that fails is ignored. `productName` is optional: a missing or invalid one is dropped and the rest still applies.
- **Cache:** one entry per `api-url|product-key`, in memory and in `localStorage` (`tasuke.widget.appearance:<api-url>|<product-key>` → `{ etag, appearance }`). An element paints the kept appearance at once (no flash of the defaults).
- **Revalidation:** the first element of a product on a page revalidates with `If-None-Match`; the others share that read. A 304 keeps what is applied. A changed answer is stored and repaints every element of the product.
- **Failure:** a failed read keeps the cached copy, or the Tasuke defaults, and is forgotten once it settles, so a later mount tries again. Storage errors (private window, quota) are ignored.

### Logos and the header mark

The product's logo (or the organization's, already resolved by the API) comes as an absolute URL per theme from the API's public origin (`/v1/widget/logos/:productId/:ref`, content-hashed, cacheable forever). A missing dark logo is the light one, and the dark theme swaps which one shows. It is drawn at most 32 px tall and 160 px wide, never cropped or stretched, on the header's fill; beside a long title it shrinks whole.

The header mark, in order:

1. **The product's logo**, part `brand logo`. Its alt text is the product's name (`productName`); without a name it is decorative beside the title. `brand="off"` keeps it.
2. **The Tasuke mark** (the speech icon in a 2rem square of header-hover), part `brand`, when the brand layer is on.
3. **The product's name as text**, part `brand product-name`, one line with an ellipsis.
4. **Nothing.**

In the views with Back the mark gives way to the title: under 23.5em of header (a narrow panel, or large text) it shows only on the home. Under 16em the word of Back goes too, and its arrow keeps the name (ADR-0175).

### What a host page needs

- `api-url`, `product-key` and `getToken` as before, and the page's origin in the product's allowed origins (ADR-0044).
- **CSP:**
  - `connect-src` for the API origin (as before);
  - **`img-src` for the API's public origin, new: the logos load from it**;
  - `img-src data: blob:` as before, for the Tasu the widget carries and inline images. The Tasu of another category (ADR-0185) loads from the API, as the logos do; where the page does not allow it, the one the widget carries shows.
  - The fonts are added from bytes in the bundle, not fetched.
  - Nothing for `style-src`. What an element is given as it is drawn (a row of a grid, a size, a colour of the brand) goes in with `ownStyles` (`src/elements/own-styles.ts`), never in a `style` attribute, which a page that forbids inline styles ignores.

## Views

The views of a request live in the launcher's panel, or stand alone as elements the host wires through events. The academy lives in a page of the product.

| View | Element | What it shows |
|---|---|---|
| **Launcher pill** | `tasuke-launcher` | «Ayuda» with the speech icon and, when requests wait for the customer, a count bubble. Accessible name «Abrir ayuda» («Abrir ayuda: 1 consulta espera tu respuesta» / «…: {count} consultas esperan tu respuesta»); «Cerrar ayuda» while open. The count comes from the first page of the list (20), read when configured and again when the panel closes. While the bar of an academy article is on screen on the same page, the pill (and its open panel) rises over it, by the custom property `--_tasuke-bottom-bar` the academy sets on the root element and removes; nothing else of the page is touched. |
| **Header** | `tasuke-launcher` | The back button (not on the home), the mark, the title and close. On the home, also the greeting and the expectation line «Escríbenos cuando quieras; las respuestas quedan guardadas aquí.» |
| **Home** | `tasuke-my-tickets layout="home"` | A raised home card overlapping the header: the request waiting for the customer (its status, subject, number, day and «Soporte necesita tu respuesta para seguir.»), then «Nueva consulta». Then up to three «Tus consultas recientes» and «Ver todas tus consultas». |
| **List** | `tasuke-my-tickets` | «Tus consultas» and «Nueva consulta», then the first page grouped in «Esperan tu respuesta», «En curso», «Resueltas y cerradas», each request a flat row (number, subject, status label, short day, origin, chevron). Older pages load with «Ver consultas anteriores» and go below, ungrouped, under «Consultas anteriores», so nothing above them moves. |
| **Empty** | `tasuke-my-tickets` | Tasu (inbox zero), «Todavía no tienes consultas» and a sentence, then «Cómo funciona» in three numbered steps. On the home it sits in the home card with «Nueva consulta». |
| **Loading** | every view | A skeleton in the shape of the view (home, list, or lines), hidden from assistive technology, which hears «Cargando…». |
| **Error** | every view | Tasu (fixing; searching for a request not found), «No pudimos completar esto», the reason by error code, and «Reintentar» where a retry can help. `role="alert"`. |
| **New request** | `tasuke-new-ticket` | Two cards: the topic (a cascade of up to three selects) and the message (an optional one-line subject and the message), with the submit «Enviar consulta» docked at the foot. A refusal keeps what was written. |
| **Articles** (ADR-0170 §4) | `tasuke-new-ticket` | Only while the product offers its articles. In the foot, right over «Enviar consulta», one closed row in a flat card: the book, «2 artículos que quizás te sirvan» and a chevron. It is a button (`aria-expanded`) that opens the list in its place, upwards in the launcher: the titles in the accent, one row of 44 px each with a chevron and no summary, and one muted line that says who sees what is opened, before anything is: «El equipo de soporte puede ver cuáles abres.» (§10). It stays as the customer leaves it, also while the list is refined; past about 40 % of the panel's height it scrolls inside. Nothing over the foot changes place when articles arrive, change or go, and the focus stays; with none there is no row. No spinner and no error: a read that is slow or fails says nothing. While the request is being sent none opens: the titles turn muted until the answer arrives. An article counts as shown once its title is on screen. |
| **Article** (ADR-0170 §4) | `tasuke-new-ticket` | Over the form, which stays as it was underneath, in the same panel, whose header keeps saying «Nueva consulta». First a muted line with the pencil, «Tu consulta sigue aquí: «…»» with the first line of the message or of the subject, cut with an ellipsis («Tu consulta sigue aquí.» without text): a button that goes back without answering. Then a white sheet with rounded top corners holding the title and the article (headings, lists, images as wide as the sheet, tables, notices on the sunken fill with an icon and their name in words, videos as below). At the foot, always in sight in the launcher and never over the end of the article, «¿Resolvió tu consulta?» with «Sí» and «No, continuar» side by side, both secondary: neither answer weighs more. |
| **Article, video** (ADR-0179, ADR-0181) | both elements | Between the summary and the words, from edge to edge of the sheet: a 16/9 frame no taller than 30rem on the sunken fill. Until it is pressed, its cover with a round accent play mark and a chip with its length; «Cargando…» and «Reintentar» take the place of the length, and the reason goes under the frame. Then the picture with a bar of our own over it, never the browser's: the line of the time, and under it play, sound, «0:12 / 4:32», subtitles, gear and full screen, each at least 44px. Everything over the picture is `--_on-film` on `--_film`, the same pair in every theme, because the picture may be of any colour: 6.3:1 at the least, over a white one. The bar hides three seconds after the last use while the video plays, and never while it is stopped, its menu is open or the keyboard is in it. The gear lists «Calidad», «Subtítulos», «Audio» and «Velocidad» with what is chosen, only those with something to choose; each opens its own list, with a way back. The menu lies over the picture, and opens under it below 30em. The bar gives room to its buttons first: the length goes below 23em and the clock below 19.5em. Subtitles are drawn over the bar, about two lines at any size of text. In the portal of the academy, «Lo que dice el video» is a list beside the picture, as tall as it, with the moment and the words of each line; under it, in a list that moves on its own, where the stage is narrow. A press on a line plays the video from there; the one being said has the ink as its ground and stays in sight inside the list. The list is one stop of the keyboard, walked with the arrows. Without subtitles there is no list and the picture has the whole width. |
| **Solved by an article** (ADR-0170 §4) | `tasuke-new-ticket` | The raised card of the confirmation: the check, «Nos alegra que lo hayas resuelto», that no request was sent, «Volver al inicio» and, for a press by mistake, «Seguir con mi consulta». When there were others, a flat card «También puede servirte» under it with their titles, which open as before. |
| **Academy, menu** (ADR-0170 §8) | `tasuke-academy` | In a page of the product, beside its pages: the academy's name, then «Inicio», «Cursos» with how many there are, «Rutas» with theirs (only once one is published, ADR-0177), «Temas» with one line per topic and its number, «Mis certificados» with theirs and «Avance de tu empresa», each only when it has something. An item is a full tap target with a muted icon; the page on screen has the accent, 700, over the tint. «Temas» is a label, muted, since nothing opens with it. At its foot, one muted line says who sees what is opened (§10). On a phone it folds into a secondary button that names the page on screen, with the search behind a button of its own beside it; opened, it is a flat card in its place, over what there is to read and never on top of it. No mark: the page around it already says whose it is. An article, a course, an exam and a certificate have no menu: a way back is over them. |
| **Academy, portal** (ADR-0176 §3) | `tasuke-academy layout="cover"` | The academy as a site of its own: the menu and, under it, the bands of «Layout». The home asks «¿Qué necesitas resolver?» at 3.25rem in the colour of the header, with its search (field of 3.75rem with an edge of 2px in the ink), and beside them a card on the surface has the course to go on with: its image, «Tu curso», its name, which leads to its page, a bar, «1 de 5 pasos. Sigue: {title}» and one button, «Seguir con el paso 2» («Empezar el curso», «Hacer el examen»). Without one its place is of the page around, and where the page is narrow it goes under the search. Then «Respuestas por tema» (ADR-0187): a card for each topic, two a line from 34em, with its name and up to three of its articles as buttons of 44px in the accent, each with the icon of what it is, and «Ver los 7 artículos» when it has more; on a phone the name has a soft ground and each article is a row of 3.25rem. After it, «Otros cursos»: up to three cards with the image of the course from edge to edge on top (ADR-0182 §2: 16/9, cut to it, an ornament that a reader does not say), the title in the ink, the description (not on a phone), «4 artículos · unos 4 minutos» and «Con certificado», with «Ver los 7 cursos» beside the title when there are more. Under the pointer, what is a row, a card or a button darkens, and loose words get a line, never both. On the ground, links and crumbs are of the ink, underlined: the accent of a product may be too light for it. The foot says who sees what is opened and has the links of the page around. How far a course is always counts its steps, the exam among them. «Cursos» has its title over the search, in the same band, and its courses in cards by how far the customer is: «En curso», one card a line with its title at 1.3125rem and a bar of the whole width in the ink; «Por empezar» and «Cursos que completaste», up to three a line. A group with none is not there. A course has over it «Cursos › {course}», its name at 3rem, its description, who it is for, what it takes, the button that goes on with the bar beside it and its image. Under it, «Contenido del curso»: a card for each section, whose title of 3rem folds it and says «1 de 2», with a row for each step: a 36px circle, its title at 1.0625rem, what it is about and, at the end, what it is with its icon («Lectura, 3 min», «Video, 12 min», «4 preguntas») and «Completado» or «Sigues aquí» («Empieza aquí»). What there is of each is said over them («3 lecturas, 1 video y un examen»), and a topic and the search say it of their articles too. The next one has a soft ground and its circle in the highlight; the exam is the last card. Beside them, «Lo que recibes al terminar» with the small sheet. A path has the same over it, from «Rutas»; in it each stop says what its course is about, what is done has its circle in the ink, the next one is a card with an edge of 2px in the ink, and «Certificado de la ruta» closes it in the ink with «Al terminar los 4 cursos». Over an article there is no band (ADR-0186): under the menu, a strip that stays while the page moves has the name of the course, which is the way back to it, «Paso 2 de 5» and a bar of the steps completed, the exam among them. Beside its video (under it where there are less than 56em) a panel in the lead has two tabs, underlined in the highlight: «Contenido del curso», which is the one that is open in every lesson, and «Lo que dice el video»; without subtitles there are no tabs. In a reading the same content is a card beside the words, and under it «En este artículo» (alone over «Más de {topic}» outside a course): its parts, when there are two or more, as underlined buttons of 44px that take to each one, with the one being read in bold ink. It stays while the page moves, and it is not there where it would be under the words. The headings of an article go one level at a time under its title, whatever levels were written: 1.4375rem, 1.1875rem and 1.0625rem. A warning is on a yellow ground and a tip on a green one, with their icon at the side and «Atención.» or «Consejo.» as the first word of what they say; a note stays on the grey one. It has every step, under its section with «2 de 4», in rows of 3.25rem with a 30px circle, the icon of what it is (its word is hidden) and how long it takes: the step on screen has a ground of its own and its circle in the highlight. A search has its results counted together, «4 resultados con «{words}»» at 2rem (1.5rem where it is narrow). «Curso» or «Cursos» has up to three cards, the words marked in the title on 35% of the highlight; one alone takes the line with «Ver el curso» at its end, and on a phone the image is at the side of the words, so that the articles are in sight too (under 17em there is no image). «Artículos» is one card with a row for each: a tile of 2.5rem with the icon of what it is (not on a phone), the title at 1.0625rem, the piece that has the words in the ink, or «En 0:04 dice: «…»» when only its video says them, where it is in small («Tema: Presupuestos. Es el paso 1 de «{course}».», «… de tu curso.»), and at the end «Lectura, 1 min» or «Video, desde 0:04», whose video starts at that second when the article is opened. «¿No es lo que buscas?» closes it with «Ver los temas», which leads to those of the home, and the links of the page around. Inside a product only the piece of the article changes. A search that finds nothing has under its field Tasu looking for it and «No hay nada con «{words}»» at 1.875rem (1.375rem where it is narrow); then what each word finds by itself, up to three words and three articles each in those same rows, «Por tema» with a card for each topic and how many it has, and beside them, when the page around has links, «Fuera de la academia»: a card in the colour of the header with those links as buttons in the highlight. The field says «Como «subir un archivo»» while it is empty. Under 60em, a phone and most tablets, there is one line over what is read and one under it. The header has the brand and the three dots. The pages of the menu are at the foot of the window: an icon of 22px over its name at 0.8125rem, in targets of 3.75rem, the one on screen in the accent under a line of 3px; under 20em only that one has its name in sight. A lesson and an exam have neither: over them, a line of 3.5rem in the colour of the header has the way back («‹», with the name of the course from 34em), «Paso 2 de 5» and «Pasos», with how far the customer is as 4px of the highlight at its edge; «Pasos» opens «Contenido del curso» over the whole page, with the size of the text at its foot. Under them there is only what goes on, in 66px: who sees what is completed is said over the article, before it is. While an exam is taken, over the question are the way back to the course, «Examen», what it takes and its questions as 44px circles, answered ones with a check and the one on screen in the highlight, with «Revisar y enviar» at the end; under them «Pregunta 2 de 4», the question at 2rem and its answers as boxes of 4.5rem with an edge of 2px, no wider than 56rem, and the note about who sees what as the foot of the page. A finished course has a page of its own: the band of the header with «Terminaste «{course}»» (its `h2`), the day, that the certificate is ready, «Ver certificado» in the highlight and the small sheet beside it (under it on a phone); then, on the ground, «Siguiente curso» with the next one of its path, that the path is finished too, or «Sigue con otro curso» with up to three cards. Under them is «Contenido del curso» with every step, which opens again. |
| **Academy, home** (ADR-0170 §5, §8) | `tasuke-academy` | «¿Qué necesitas resolver?», which the search answers under it, at 3rem. Then the next step, by its name: «Sigue con {course}» («Empieza con {course}» when nothing of it was done), the title of the article and its summary, one primary «Seguir» or «Iniciar», and where it is in the course, a step for each article, for the exam and for the certificate. A step completed carries a check; the current one, its number in ink; at most six fit, and the ones that do not are counted together at each end. They are only read: the course is where its articles are opened. Then «Temas», a card for each with how many articles it has, and «Cursos que completaste», the last five at most, with a check and the day. |
| **Academy, courses** (ADR-0170 §5) | `tasuke-academy` | «Cursos» in the menu: one flat card with all of them. A row is an article's with one more line that says how far the customer is, always in words: «5 artículos» («4 artículos y un examen» when it ends with one), a bar with «2 de 5 artículos», «Falta el examen» once only that is left, or a check with «Completada el {date}». One that gives a certificate adds «Con certificado» until it is finished. The ones they are in the middle of come first and the finished ones last, as they were on arriving: nothing moves while they read. The bar is neutral (muted on the line): the accent is for what is pressed. A portal draws them in cards: see **Academy, portal**. |
| **Academy, course** (ADR-0170 §5) | `tasuke-academy` | Where they are («Academia › {course}», see **Academy, article**), the course's name and description, and its steps joined by a line in 36px circles. A completed one is a low card with its title and «Completado» with a check; the next one is open: «Lo que sigue», its title, its summary and one primary «Iniciar» or «Seguir» («Hacer el examen» for the exam); the others are low cards with their title. Any of them opens: the order guides, it does not block. In a course with sections (ADR-0177) the steps go in a list under the title of each (a page section, `h3`, which names the list; the title of the next step is then `h4`), with how much of it they did beside it («2 de 5», read as «Artículos completados: 2 de 5»; a check once all of it is) and the language mark when the title comes in another one; the numbers count through the whole course, and the exam and the certificate follow the last section in a list of their own. A title and its count wrap onto two lines where narrow. The home and the cover, which show only the next step and those near it, do not name sections. The exam says «4 preguntas, se aprueba con 3», and «Aprobado» with a check once passed; a course that gives a certificate ends with «Tu certificado» «Al terminar». Finished, nothing is open, it says «Completada el {date}» and the last step leads to the certificate. Beside it (312px, under it where narrow), only when it gives a certificate, «Lo que recibes al terminar» with the small sheet of **Academy, certificates**, in the look the product chose: «Tu nombre» and «La fecha en que apruebes» until it is earned; finished, it shows the day and opens theirs, with the name once the list of certificates already read has it (it is not asked for this alone). Who sees what they open goes at the foot of that column, or under the title without one. One that is gone: Tasu (searching) and «Este curso ya no está disponible.» |
| **Academy, paths** (ADR-0177 §4) | `tasuke-academy` | «Rutas» in the menu, an ordered list of courses each: the card and rows of **Academy, courses**, with how many courses it has («3 cursos»), a bar with «2 de 4 cursos» or a check with «Completada el {date}», «Con certificado» and the language mark. The home and the cover do not list them: they keep leading to the next step of the first unfinished course. |
| **Academy, path** (ADR-0177 §4) | `tasuke-academy` | «Academia › Rutas › {path}», the title, the description, «2 de 4 cursos» and the courses in order as the steps of a course: a finished one with its check, the next one open («Lo que sigue», description, progress and one primary «Iniciar» or «Seguir»), the others as low cards with their progress; any of them opens. «Tu certificado» at the end and, beside, «Lo que recibes al terminar», as in a course; finished, «Completada el {date}» and «Ver certificado de la ruta». A course opened from here says «Parte de la ruta «{path}».» and its crumbs go through the path; once it is finished, «Siguiente curso: {title}» (the bar of its articles says «Siguiente curso»), or «Completaste la ruta «{path}».» with its certificate, or «Volver a la ruta» when it gives none. A reload or a link forgets the path. One that is gone: Tasu (searching) and «Esta ruta ya no está disponible.» |
| **Academy, search** | `tasuke-academy` | The same field in the home, over the topics and over «Cursos»; not in what is of the customer or of their company, where nothing is searched. What it finds takes the place of the page, under the field: «2 artículos con «correo»», «En toda la academia» and one flat card, the most useful first. Under each title goes a piece of the article with the words that were looked for in bold ink: its summary, or the line of its text that says what neither its title nor its summary does; the cells of a table are told apart with « · ». What was found stays until the next answer, so nothing flickers while the customer writes. With none: Tasu (searching), «No encontramos artículos», «Prueba con otras palabras.» |
| **Academy, topic** | `tasuke-academy` | The topic's name, «7 artículos, 2 completados», and a flat card per subtopic with its name, how many it has and its articles by title, one line each: they are looked for by name, and the summary is in the search. «General» has the ones in no subtopic. At the end of a row, «Completado» with a check, «Actualizado desde que lo leíste» with the info icon, or «En inglés» when it is not in the language of the page; the same marks in every list of the academy, and never in the form of a request. A topic inside a subtopic is a list group of the same card (0.875rem, muted). |
| **Academy, article** | `tasuke-academy` | Crumbs, a navigation named «Dónde estás»: «Academia › {course} › Paso 2», or «Academia › {where} › {title}» outside a course (what they searched, the page they came from or the article's topic); where the academy is narrow only the nearest place shows, as a link. Under them, who sees what is opened (a link opens an article before any list is seen); then «Actualizado desde que lo leíste» when it changed, and the card of **Article**. **In a course:** «Paso 2 de 5» at the end of that row and, beside the article (312px, not shown where narrow), the course: its name as a link, a bar with «1 de 4 artículos» and its steps, completed with a check, the current one filled, the exam last. With sections, their titles (section titles, muted; that of the article on screen in the ink) head their steps, with the same count. A bar stays in sight, a raised card 8px from the foot of the window: «¿Te sirvió?» with «Sí» and «No», the note that the product's team and their company can see what was completed, and one primary button, «Marcar como leído y seguir», which completes and opens the next step; «Hacer el examen» when the exam completes it; «Seguir», or «Volver al curso» in a finished course, once completed, with no note. Before that button, «Anterior» goes to the article before (secondary; its icon alone where narrow, always with that article's title for who listens); the first one has none. Where narrow the question closes the article and only the buttons and the note stick. In the portal the question is a band of the ground and the bar the foot of the window, both from edge to edge, under a line of 2px in the ink. What takes the focus is scrolled clear of the bar, and the launcher's pill rises over it. **Outside a course:** no bar. One card in two halves closes it: «¿Te sirvió?», and «Marcar como leído» with its note (or «Examen», what it takes and «Hacer el examen»; or «Completado el {date}.» with «Ver certificado»). Beside it, «Más de {topic}» with up to four other articles of the topic, its own subtopic first, and «Ver los 7 artículos». The answer given to the question carries a check and can be changed. |
| **Academy, exam** (ADR-0170 §6) | `tasuke-academy` | In place of its article or its course, with the crumbs «Academia › {title} › Examen». One question at a time, in a card: «Pregunta 3 de 4» (600, muted) over a segment per question (8px: muted when it has an answer, ink for the one on screen, the line for the rest), the question (800, 1.375rem), «Puede haber más de una respuesta correcta.» when it is so, and its options, a box each, 56px at least, that is pressed whole; the chosen one takes the accent line, the 10 % tint and bold. «Anterior», outlined, at the left and the primary button at the right: «Siguiente», or «Revisar respuestas» in the last question. Nobody has to answer to go on. Beside it (312px) a card with «Examen: {title}», «Se aprueba con 3 de 4. Te quedan 3 intentos hoy.», every question with its number in a 28px circle («Pregunta 1, respondida» with a check, the one on screen filled) and «Revisar y enviar»; past eight questions they scroll between two lines, with the one on screen in the middle. Under that card, who sees what is passed and how many attempts were made (§10). «Revisa tus respuestas» comes last: «3 de 4 respondidas» and a row per question with its answer, or «Falta responder esta pregunta.»; each opens its question, whose button goes back to it. «Enviar respuestas» sends nothing while a question has no answer: over the buttons it says how many. Where narrow the question is on the page itself, then what the exam takes in one muted paragraph, and the buttons in the raised bar of an article, which the launcher's pill rises over. Of a double press only the first counts: what it brings is under the second by then. |
| **Academy, result of an exam** (ADR-0170 §6) | `tasuke-academy` | In place of the questions, without colour of its own, 46.5rem at most. Not passed: «Estás a una respuesta de aprobar», «2 de 4 correctas. Se aprueba con 3. Repasa y vuelve: hoy te quedan 2 intentos.» and what to do about it, as the steps of a course: a card per article to review, in the order it was asked («Repasa «{title}»» and «Fallaste: {question}», or the list of them), with «Abrir», and last «Haz el examen otra vez» with «Intentar de nuevo», which nothing blocks, or the day and time of the next attempt. The first step is the current one and its button the only primary. What was right is never said. Passed: «Aprobaste el examen», with the day and how many were right, then «Ver certificado» and what follows in the course, and what was missed under «Para repasar», the same cards without circles. |
| **Academy, certificates** (ADR-0170 §7) | `tasuke-academy` | «Mis certificados» in the menu; under the title, «Nadie más los ve hasta que los haces públicos.», only while one can still be made public. The last one earned first, in two columns where each is at least 17rem, else one. Each is its small sheet, a picture hidden from assistive technology (band or logo, frame, the design's title, the name, what it was, the short day, the medal; long words are clamped and the sheets of a row share their height), and under it «Público» (eye) or «Privado» (lock), nothing without a public link, or «Anulado el {date}»; «Ver» and «Compartir», 44px, named with their certificate. A heading for who listens says what it is, the day and, in a group, the academy. Pressing the picture is pressing «Ver»; it is no third stop of the keyboard. «Compartir» opens the certificate on «Compártelo». With none: Tasu (inbox zero) and «Todavía no tienes certificados». |
| **Academy, «Hazlo ahora»** (ADR-0189) | `tasuke-academy layout="cover"` | The end of an article of a portal that names the screen it explains: a plane of the status tint with no line around it, the heading at 1.25rem, one sentence and one `secondary`, «Abrir {screen}», with the icon of another tab, which is also said to who listens. Never the `action`: that one completes the lesson. After the words; under a video, beside them, in 24rem, where the academy is wide (52rem). Never in an academy inside a product. |
| **Academy, «Mi avance»** (ADR-0186) | `tasuke-academy layout="cover"` | In the menu of a portal in place of «Mis certificados», without a number, once there is a course, a path or a certificate. Under the title, one line counts what there is: «1 curso en marcha y 1 ruta a medio camino». «En marcha»: a flat card for each course begun, with its picture (17.5rem beside its words, over them where the page is narrow), its name, which opens its page, the bar in the ink, its steps and what comes next when it is known, and one «Seguir», which opens its next step. Then two columns, one under 60em: «Mis rutas», a card for each path begun or finished with its courses, each a row of 3.5rem with its number in the highlight while it is in progress or a green check; and «Mis certificados», one card with a row for each: a disc in the highlight, whose it is and its day, «Público» or «Privado», and «Ver certificado», and last, with a dashed disc, those that a course in progress will give, with the steps that are left. The certificates are read apart: when they fail, the rest stays. «Cursos que completaste» goes last. With nothing begun: Tasu, «Aquí verás tu avance» and «Ver los cursos». No streaks, points or comparisons. |
| **Academy, certificate** (ADR-0170 §7) | `tasuke-academy` | Crumbs in place of a way back: where it was opened from (the exam, the article, the course, the search or «Mis certificados»), then what it was given for. «Tu certificado» is a heading for who listens. Then the sheet, the same one the public page of the API draws and in its reading order: header (band, centred logo or name), frame (classic, plain or none), the academy or its logo (at most 64 × 320px; the name in its place when there is none or it does not load), the design's title, «Se certifica que», the name, «aprobó» or «completó», what, the version of the exam, the medal, the day written long, the issuer or who signs, and, once public, the QR code and words that open the public page in a new tab. It is wide from 34rem of its own and narrow under it. Its colours are the brand's as the API gives them, the others mixed from them, the same in both themes, with no rules for printing. Under it, «Lleva el nombre de tu cuenta. Si lo corriges en ella, podrás actualizarlo aquí.»; when the account has another name, a flat card that says which and the primary «Actualizar el certificado», and «El certificado ya lleva tu nombre actual.» once done, over the sheet. One the team annulled is the sheet in grey with the stamp «Anulado», no name, medal, code or signature, and under it the day and «Ya no es válido.» |
| **Academy, public link** (ADR-0170 §7) | `tasuke-academy` | «Compártelo», a card beside the sheet (under it where narrow), when its product offers public links: three numbered steps joined by a line. «Hazlo público» says who will see what and has «Es público», the one switch of the widget, for what takes effect at once: words first and the track last (2.75 × 1.5rem, the accent when it is on). «Copia el enlace»: the field «Enlace», read whole when focused, with «Copiar» in it, which says «Copiado» with a check until something else happens. «Muéstralo en LinkedIn»: «Compartir en LinkedIn» (a new tab) and «Agregarlo a tu perfil», closed: the name, the issuer, the month and the address, called as in the form of LinkedIn, each with «Copiar» except the month, which is chosen there. While private the last two say «Cuando sea público.» and offer nothing to press. The last line says what became of it: «Tu certificado ya es público.», «Copiado: Nombre.» Whoever had made theirs public keeps only the first step, without number, once the product offers no links or the team annuls the certificate. With nothing to decide there is no card and the sheet is centred. An error is said beside the switch. |
| **Academy, company** (ADR-0170 §10) | `tasuke-academy` | «Avance de tu empresa»: the list and what is open in it, seen together. Where the academy is wide, the crumbs «Academia › Avance de tu empresa» take the place of the menu and of the search (both stay for whoever has words in the field), the title and the note are on the left and the two ways, one segmented control, on the right; under them the list (21rem) and the detail, 1.5rem apart. Narrow, the menu bar names the page (the title is for who listens), then the note, the two ways sharing the width and the list. The control is a tinted track with 4px of padding; the way in use stands on the surface, in the accent and in bold. It stays while the list loads, when it fails and when there is nothing; it opens by person. A row is one button with `aria-expanded`: a person is the name in the accent, wide «Último avance: {date}», narrow the day on the right and «2 cursos, 7 artículos, 2 exámenes» (only what there is) under it. Once the list is read, wide opens the first row by itself, without moving the focus; narrow opens nothing. The open row has the tint where wide, and pressing it does nothing; narrow it is a card of its own with a chevron, and pressing it closes it. With nothing open where both fit: «Elige de la lista para ver el detalle.» No bar, no percentage and no order by how much: it is not a ranking. More than a page: «Ver más personas» at the foot of the card, with the reason above it when it fails. With nobody: Tasu (searching) and «Nadie completó nada todavía». |
| **Academy, person of the company** (ADR-0170 §10) | `tasuke-academy` | What the open row shows, right after it in the document: a region named by the person («Persona sin nombre» when the product sends none), with that title over it where wide, and a table each for «Rutas», «Cursos» and «Artículos» (only the ones with something, the last thing first) with the columns «Completado» and «Examen aprobado», «–» (said «Sin fecha») without a day; a path has no exam, so its table has no such column. Narrow, a row is the title, the day it was completed on the right and «Examen aprobado el {date}» under it; the first six things show and «Ver los otros {count}», which never hides only one. It scrolls on its own, and stays in sight, when it is taller than the window. Loading, a failure with its way to try again and «Esta persona ya no aparece…» show in its place; the list is read again when that row is left. |
| **Academy, company by content** (ADR-0170 §10) | `tasuke-academy` | «Solo aparece lo que alguien de tu empresa completó o aprobó.», and a card each for «Rutas», «Cursos» and «Artículos», only the ones with something, by title. A path says «Completada por 3 personas»; a person's summary counts them first («1 ruta, 2 cursos»). A row is that of a person: the title in the accent, «Completada por 3 personas · Examen aprobado por 2 personas» with only what there is, and narrow also the day of the last thing. How many is said in words, never as a share of the company, because who is missing is not told. |
| **Academy, who did a course or an article** (ADR-0170 §10) | `tasuke-academy` | What the open row shows: a table of «Personas» by name, with the columns of a person's. More than a page: «Ver más personas» at its foot. One that is gone: Tasu (searching) and «Este contenido ya no aparece en el avance de tu empresa.»; when its row is left the list is read again, without it. |
| **Sent** | `tasuke-new-ticket` | `role="status"`: a check in the tint, «Enviamos tu consulta {number}», what happens next, «Lo que nos enviaste», then «Ver la consulta» and «Volver al inicio». The header says «Consulta enviada». Focus goes to the heading. |
| **Thread** | `tasuke-ticket-thread` | The raised case card («Consulta {number} · abierta el {day}», subject, status block with the label and a line per category, the seal when solved), then the history, then the foot with «Responder» and «Puedes cerrar esta ventana; la respuesta quedará aquí.». A request waiting for the customer opens on its last message. |
| **Reply** (`case`) | `tasuke-ticket-thread` | «Responder» and the request's number and subject; Support's last message quoted («Soporte preguntó · {date}»); a labelled 16 px box «Tu respuesta»; «Cancelar» (keeps the draft) and «Enviar respuesta». The header says «Responder» and Back returns to the request. |
| **Solved / closed** | `tasuke-ticket-thread` | The foot offers «Volver a escribir sobre esto» (ADR-0035). On a closed request the hint says a follow-up will be opened, and a reply that opens one switches the thread to it with a notice. |

### Variants (ADR-0107 point 16)

`case` and `chat` share the home, list, case card, form, confirmation and states. They differ only in the messages and the reply:

- **`case`:** full-width message cards headed «Tú escribiste» (flat, transparent) or «Soporte respondió» (raised, name in the accent), with the full date at the right. No bubbles, no sides, no avatars, no «Hoy» separators. Replying opens the reply view.
- **`chat`:** bubbles, the customer's on the right in the accent, Support's on the left on a flat card, each with its time below, and a day pill for each day. **No mark and no person beside Support's bubbles.** The author is said to assistive technology only. The reply is a composer always open at the foot: a labelled box («Escribe tu respuesta») and one round send button named «Enviar respuesta».
- Neither variant lets the customer attach files: the API takes none from customers (ADR-0049).

### Status label and status block (ADR-0043, ADR-0107 point 3)

The label text is fixed per category: Recibido, En curso, Esperamos tu respuesta, En pausa, Resuelto, Cerrado (en: Received, In progress, Waiting for your reply, On hold, Solved, Closed).

- **Default:** sunken fill, edge border, ink text.
- **WAITING_CUSTOMER:** the status tint, an accent edge and a clock.
- **CLOSED:** transparent, dashed edge, muted text.

The case card's status block repeats the label with one line of what it means for the customer, on sunken, or on the tint for WAITING_CUSTOMER. The list never shows a seal.

### Solved seal (brand layer)

A 3.5rem vermilion double ring with 済 in Tasuke Seal 600 at 1.625rem, rotated −7°, `aria-hidden`. It shows only in the case card of a SOLVED request, and only when the brand layer and `seal` are on.

## Parts

| Element | Parts |
|---|---|
| `tasuke-launcher` | `launcher-button`, `launcher-count`, `panel`, `panel-header`, `brand`, `logo`, `product-name`, `title`, `greeting`, `expectation`, `close`, `back`, `text-size-button`, `text-size`, `text-size-smaller`, `text-size-value`, `text-size-larger`, `panel-body`, `resize-handle` |
| `tasuke-my-tickets` | `header`, `new-ticket`, `home-card`, `waiting-ticket`, `recent`, `all-tickets`, `ticket-group`, `older-tickets`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`, `ticket-subject`, `ticket-meta`, `status`, `load-more`, `how-it-works`, `state`, `skeleton`, `error`, `tasu` |
| `tasuke-ticket-thread` (both variants) | `header`, `case-card`, `case-meta`, `ticket-number`, `case-status`, `case-status-text`, `status`, `seal`, `letters`, `notice`, `send`, `link`, `inline-image`, `inline-image-label`, `inline-file`, `letter-files`, `letter-file`, `file-download`, `file-size`, `file-expired`, `file-error`, `state`, `skeleton`, `error`, `tasu` |
| `tasuke-ticket-thread` (`case`) | `letter`, `letter-customer`, `letter-support`, `letter-body`, `thread-foot`, `reply-button`, `reply`, `reply-head`, `reply-context`, `reply-quote`, `reply-quote-head`, `reply-quote-body`, `reply-input`, `reply-actions`, `cancel` |
| `tasuke-ticket-thread` (`chat`) | `bubble-row`, `bubble`, `bubble-customer`, `bubble-support`, `bubble-body`, `bubble-time`, `day`, `composer`, `composer-input` |
| `tasuke-new-ticket` | `form`, `topic-card`, `topic`, `topic-1`, `topic-2`, `topic-3`, `topic-path`, `message-card`, `subject`, `message`, `foot`, `submit`, `sent`, `sent-check`, `sent-text`, `sent-summary`, `sent-actions`, `view-ticket`, `home`, `resolved`, `keep-writing`, `articles`, `articles-toggle`, `article-button`, `articles-note`, `article`, `article-body`, `article-back`, `article-table`, `article-callout`, `article-question`, `article-resolved`, `article-continue`, `link`, `inline-image`, `inline-image-label` |
| `tasuke-academy` | `text-size`, `text-size-smaller`, `text-size-value`, `text-size-larger`, `page`, `cover-home`, `cover-head`, `cover-main`, `cover-foot`, `topic-article`, `my-progress`, `course-in-progress`, `path-in-progress`, `path-course-button`, `found-courses`, `found-where`, `found-more`, `see-topics`, `course-strip`, `video-tab`, `course-content`, `content-section-button`, `content-step`, `content-certificate`, `course-kinds`, `exam-length`, `outline`, `outline-link`, `elsewhere`, `page-tabs`, `page-tab`, `steps-button`, `steps-sheet`, `screen`, `screen-link`, `complete-note-over`, `cover-back`, `cover-next`, `course-finish`, `header`, `about`, `note`, `menu-bar`, `menu-button`, `search-button`, `menu`, `menu-name`, `menu-item`, `search`, `search-field`, `clear-search`, `found`, `results`, `excerpt`, `next-step`, `next-step-button`, `steps`, `step`, `topics`, `topic-button`, `finished-courses`, `all-courses`, `courses`, `course-button`, `progress`, `topic`, `back`, `crumbs`, `crumb`, `step-count`, `closing`, `read-bar`, `read-actions`, `read-previous`, `read-next`, `course-card`, `course-link`, `course-step`, `more`, `see-topic`, `course-receives`, `certificate-sheet`, `course-description`, `course-progress`, `course-continue`, `course-articles`, `course-section`, `course-section-title`, `course-section-progress`, `article-button`, `updated`, `article`, `article-body`, `article-table`, `article-callout`, `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-quality`, `article-video-speed`, `article-video-menu`, `article-video-controls`, `article-video-time`, `article-video-toggle`, `article-video-mute`, `article-video-volume`, `article-video-clock`, `article-video-subtitles-toggle`, `article-video-settings`, `article-video-full-screen`, `article-video-script`, `article-video-line`, `article-question`, `article-resolved`, `article-unresolved`, `thanks`, `completion`, `completed`, `complete`, `complete-note`, `complete-error`, `next`, `course-done`, `to-course`, `exam`, `take-exam`, `course-exam`, `exam-news`, `question-place`, `question`, `option`, `answers`, `answer`, `exam-error`, `previous-question`, `next-question`, `send-answers`, `exam-steps`, `exam-about`, `exam-step`, `exam-note`, `exam-result`, `exam-score`, `missed`, `review`, `exam-wait`, `try-again`, `my-certificates`, `company-progress`, `company-ways`, `company-way`, `company-note`, `company-people`, `person-button`, `company-detail`, `company-hint`, `show-others`, `more-people`, `more-error`, `person-courses`, `person-articles`, `done-courses`, `done-articles`, `subject-button`, `subject-people`, `accomplishment`, `certificates`, `certificate-item`, `certificate-state`, `share-certificate`, `certificate-button`, `see-certificate`, `certificate`, `certificate-brand`, `certificate-logo`, `certificate-academy`, `certificate-name`, `certificate-title`, `certificate-about`, `certificate-code`, `certificate-note`, `certificate-news`, `name-changed`, `correct-name`, `certificate-error`, `annulled`, `share`, `share-switch`, `share-hint`, `share-error`, `certificate-link`, `copy-link`, `share-linkedin`, `profile`, `profile-datum`, `copy-datum`, `share-news`, `link`, `inline-image`, `inline-image-label`, `state`, `skeleton`, `error`, `tasu` |

Every status label also exposes `status-new | status-open | status-waiting-customer | status-on-hold | status-solved | status-closed`. The views inside the launcher have their own shadow roots, so their parts are styled through the view tags.

## Events

All bubble and are `composed`. Details carry ids only.

| Event | Fired by | `detail` |
|---|---|---|
| `tasuke:ticket-created` | `tasuke-new-ticket` | `{ ticketId, number }` |
| `tasuke:ticket-selected` | `tasuke-my-tickets` (a request), `tasuke-new-ticket` («Ver la consulta») | `{ ticketId }` |
| `tasuke:new-ticket-requested` | `tasuke-my-tickets` | `{}` |
| `tasuke:all-tickets-requested` | `tasuke-my-tickets layout="home"` | `{}` |
| `tasuke:home-requested` | `tasuke-new-ticket` («Volver al inicio») | `{}` |
| `tasuke:article-opened`, `tasuke:article-closed` | `tasuke-new-ticket` (an article opens over the form, or is left), `tasuke-academy` (an article opens, or is left, whoever does it) | `{ articleId }` |
| `tasuke:reply-sent` | `tasuke-ticket-thread` | `{ ticketId, followUp }` |
| `tasuke:reply-opened` / `tasuke:reply-closed` | `tasuke-ticket-thread` (`case` reply view) | `{ ticketId }` |

Methods: `TasukeLauncher.show()` / `hide()`, `TasukeMyTickets.reload()`, `TasukeNewTicket.focus()`, `TasukeTicketThread.closeReply()` (leaves the reply view, draft kept).

## Accessibility contract

- Target WCAG 2.2 AA. Every action, row, input and icon button has a 2.75rem target.
- Focus is a 3 px accent outline at 2 px offset (inputs at 0; in the header the outline takes the header ink). Focus moves on view change: to the header title, the back button, the first form field, the sent heading or the reply box. On close it returns to the pill. In the academy it moves to the title of what the customer opens and, on the way back, to the very row or button they had pressed (in a course, to the row of the article they leave, since they go on from one to the next); «Marcar como leído» goes once pressed, and the focus stays with «Completado el {date}.» In an exam it goes to the title of each question and of «Revisa tus respuestas», whichever way they get there; to the first question without an answer when it cannot be sent; to the heading of the result once it is corrected; and to the first question on trying again. «Compartir» of the list opens the certificate with the focus on «Compártelo», in view. «Actualizar el certificado» goes once done, and so does the card of the public link when making it private leaves nothing to decide: the focus goes to what says so. In the company's progress the focus stays on the row that was pressed, and opening the first one by itself moves nothing; «Ver los otros {count}» goes on to the first thing it brought; a row that went when the list was read again leaves the focus on the title. «Ver más personas» goes with the last page, and the focus goes on to the first person it brought. «Reintentar» goes once pressed: in a list, an article, a certificate or an exam that could not be read the focus goes to the title, which stays; in the detail of a row of the company's progress, to the row; in the home, and in an article whose title is not known yet, to the title once it is read, or to «Reintentar» again. A change the page makes moves it only when it was inside.
- The panel is a modal `<dialog>`, so the page behind is inert. Escape, close or a click outside closes it. The views stay mounted while it is closed, so drafts and a request in flight survive.
- Message headings are `h4` under the history's `h3` (the case title is the `h2`). In `chat` the author heading is visually hidden.
- Live regions: loading, the sent view, reply notices, how much a search of the academy found, its «Gracias por tu respuesta.», «Completado el {date}.», that a course was finished, what became of an exam that was not corrected, that a certificate was updated, made public or made private, and what was copied of it are `role="status"`; errors are `role="alert"`. The question of an exam on screen is a `fieldset` named by its place and its title, which says its place too when it takes the focus; how many were left without an answer is an alert over the buttons.
- Every input is 16 px. The pill's count is `aria-hidden`; the accessible name says it in words.
- The seal, icons, Tasu, the Tasuke mark and a nameless logo are decorative and hidden. Words carry every state, the waiting status included.
- Under `prefers-reduced-motion: reduce`, every transition and animation is off, the skeleton included.
- Contrast: muted text is 6.6:1 on white. The default edge is 3.5:1. The API measures the product's resolved pairs on every read and save, in both themes: ink on surface, ink on accent, accent on surface, header ink on header, ink on the status tint, ink on the customer's tinted cards (4.5:1) and edge on surface (3:1). A pair below its threshold is a warning the panel shows beside the colour, never a refusal (ADR-0119): a brand may keep colours below it. `themes.spec.ts` checks the defaults and `test/layout.spec.ts` the rendered text.
- Reflow at 320 px and at 200 % text, in both variants, and at the 150 % the customer may choose (ADR-0175).
- «A−» and «A+» say what they do by name, and the size is a `role="status"`. At an end the button is `aria-disabled`, never `disabled`, so the focus stays on it.

## Do's and Don'ts

### Do:

- **Do** write every colour, font, radius and space in `src/theme/theme.ts`, as a public `--tasuke-*` with a product and a default fallback, or a private `--_*` mixed from them.
- **Do** derive every radius from the base: card `min(r × 1.6, r + 6px)`, control `min(r × 1.2, r + 2px)`.
- **Do** head every request with the case card and its status block.
- **Do** keep the tint for WAITING_CUSTOMER, always with its words and the clock.
- **Do** keep the mark in the header only.
- **Do** gate Tasu on `tasuOn`, the seal on `sealOn` and the Tasuke mark on `brandOn`.
- **Do** check every value of the appearance before it reaches a style sheet.
- **Do** expose a `::part` for anything a host may reasonably restyle, and list it here and in the README.
- **Do** verify every view in both variants and both themes, at 380 px, at 390 and 320 px full screen, and at 200 % text.

### Don't:

- **Don't** load a font from a CDN, or name the bundled face with a family the page may use.
- **Don't** put a mark, avatar or person beside a message, in `case` or in `chat`.
- **Don't** add agent names, presence, typing indicators, read receipts or response-time promises.
- **Don't** tint any status but WAITING_CUSTOMER, or tell statuses apart by colour alone.
- **Don't** raise more than what leads a view, or cast a float shadow inside the panel.
- **Don't** use vermilion for anything but the seal, or the seal anywhere but a solved case card.
- **Don't** put Tasu anywhere but empty and error states.
- **Don't** write the product's appearance into public `--tasuke-*` names: the host must always win.
- **Don't** write a hex or colour function outside the theme file. The colour test fails.
