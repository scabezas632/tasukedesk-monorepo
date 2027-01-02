import { css } from 'lit';

/**
 * The dark defaults (ADR-0097), shared by `theme="dark"` and by `theme="auto"` on a dark system. Only the `--_default-*` names change, so the
 * host's `--tasuke-*` still win; `--_danger`, `--_seal`, the shadow and `--_lead` are private. Contrast of every pair: `__tests__/themes.spec.ts`.
 * It must not declare `--_edge`: the launcher reuses that name for its own spacing, and this selector would beat it. A product whose appearance asks for a
 * dark or auto theme reuses it for an element without a `theme` attribute (`appearance-sheet.ts`). It also swaps which header logo shows (ADR-0107 point 21).
 */
export const darkDefaults = css`
  --_default-accent: #a5b4fc;
  --_default-accent-ink: #12172b;
  --_default-ink: #e8eaf4;
  --_default-surface: #12172b;
  --_danger: #fda29b;
  --_seal: #f0705f;
  --_shadow-ink: #000000;
  --_lead: color-mix(in srgb, #000000 45%, var(--_surface));
  --_on-lead: var(--_ink);
  --_logo-light: none;
  --_logo-dark: block;
  color-scheme: dark;
`;
const dark = darkDefaults;

/**
 * The only place where the widget writes colours, fonts and radii. The `theme` attribute picks the defaults (`light` when absent or unknown, `dark`, or `auto`, which
 * follows the system), with CSS alone. The host themes it through ten public custom properties, which win in every theme;
 * the colours, the edge, the radius and the fonts have a Tasuke default as their `var()` fallback (PRODUCT.md palette, ADR-0107 point 1):
 *
 * - `--tasuke-accent`: the colour of things that can be pressed (actions, links, focus). Never used for status.
 * - `--tasuke-accent-ink`: the text on the accent: white in light, dark ink in dark. A host that sets its accent sets this too when the pair needs it.
 * - `--tasuke-font` / `--tasuke-font-heading`: interface and title faces. Unset, the widget writes in the bundled Plus Jakarta Sans, registered as
 *   'Tasuke Sans' (`brand-font.ts`; it replaces the Borrowed Voice Rule). With `font="host"` (or a product that asks for it), the element's sheet unsets
 *   `--_brand-font`: a `var()` with nothing to resolve is invalid when computed, and `font-family` then inherits the page's font through the shadow boundary.
 *   The heading face falls back to `--tasuke-font`, then to the same default.
 * - `--tasuke-radius`: the corner radius every other one derives from (ADR-0107 point 7): cards and the panel take 16 and controls 12 on the Tasuke 10, and a
 *   square host (0) stays square.
 * - `--tasuke-ink` / `--tasuke-surface`: text and background. Every other neutral is mixed from these two.
 * - `--tasuke-edge`: the edge of fields, selects and status labels. A host that changes ink or surface keeps it at 3:1 against the surface.
 * - `--tasuke-header-bg` / `--tasuke-header-ink`: the fill and the text of the panel header (ADR-0107 points 2 and 15), the accent and its ink by default. A plain
 *   header is `--tasuke-header-bg: var(--tasuke-surface)` with the ink as `--tasuke-header-ink`.
 *
 * Between the host's value and the default sits the product's appearance (ADR-0107 points 19 and 22): `appearance-sheet.ts` writes it as private
 * `--_product-*` names on `:host`, so a public property set anywhere by the host still wins.
 *
 * The private `--_*` names are internal and may change; hosts style through the public ones and `::part`.
 */
export const theme = css`
  :host {
    --_default-accent: #1e3a8a;
    --_default-accent-ink: #ffffff;
    --_default-ink: #111827;
    --_default-surface: #ffffff;
    --_shadow-ink: var(--_ink);
    /* What leads a page of the portal of the academy, and its foot (ADR-0176 §3): darker than the page in both themes. */
    --_lead: var(--_ink);
    --_on-lead: var(--_surface);

    /* ADR-0107 points 19 and 22: the host's --tasuke-*, then the product's appearance (--_product-*, appearance-sheet.ts), then the Tasuke default. */
    --_accent: var(--tasuke-accent, var(--_product-accent, var(--_default-accent)));
    --_accent-ink: var(--tasuke-accent-ink, var(--_product-accent-ink, var(--_default-accent-ink)));
    --_ink: var(--tasuke-ink, var(--_product-ink, var(--_default-ink)));
    --_surface: var(--tasuke-surface, var(--_product-surface, var(--_default-surface)));
    /* ADR-0107 point 1: the host's --tasuke-font, then the bundled face (unset by font="host", so the page's font is inherited). */
    --_brand-font: 'Tasuke Sans', system-ui, sans-serif;
    --_font: var(--tasuke-font, var(--_brand-font));
    --_font-heading: var(--tasuke-font-heading, var(--_font));
    --_radius: var(--tasuke-radius, var(--_product-radius, 10px));
    --_radius-sm: min(var(--_radius), 6px);
    --_radius-card: min(var(--_radius) * 1.6, var(--_radius) + 6px);
    --_radius-control: min(var(--_radius) * 1.2, var(--_radius) + 2px);
    --_header-bg: var(--tasuke-header-bg, var(--_product-header-bg, var(--_accent)));
    --_header-ink: var(--tasuke-header-ink, var(--_product-header-ink, var(--_accent-ink)));
    /* Which of the product's two header logos shows; the dark defaults swap them. */
    --_logo-light: block;
    --_logo-dark: none;

    --_muted: color-mix(in srgb, var(--_ink) 70%, var(--_surface));
    --_line: color-mix(in srgb, var(--_ink) 13%, var(--_surface));
    /* The edge of fields, selects and status labels (WCAG 1.4.11: 3:1 against the surface). 51% ink is the least share at 3.4:1 on the Tasuke pair: 3.5:1. */
    --_edge: var(--tasuke-edge, var(--_product-edge, color-mix(in srgb, var(--_ink) 51%, var(--_surface))));
    --_sunken: color-mix(in srgb, var(--_ink) 4%, var(--_surface));
    /* The ground of the panel, under its cards: mixed from ink and surface like every neutral, never a grey of its own. */
    --_ground: color-mix(in srgb, var(--_ink) 5%, var(--_surface));
    --_card: var(--_surface);
    /* ADR-0107 point 3: the one status that asks something of the customer sits on the accent, 10% into the surface. */
    --_status-tint: color-mix(in srgb, var(--_accent) 10%, var(--_surface));
    /* The customer's own message cards in the history: the accent 30% into the surface, so they stand apart from the ground; muted text on them is mixed over the tint. */
    --_customer-tint: color-mix(in srgb, var(--_accent) 30%, var(--_surface));
    --_customer-muted: color-mix(in srgb, var(--_ink) 70%, var(--_customer-tint));
    --_header-hover: color-mix(in srgb, var(--_header-ink) 16%, var(--_header-bg));
    --_hover: color-mix(in srgb, var(--_ink) 6%, var(--_surface));
    /* The lines of a loading skeleton: clearly apart from the ground (5% ink) and from a card (the surface). */
    --_bone: color-mix(in srgb, var(--_ink) 12%, var(--_surface));
    --_accent-hover: color-mix(in srgb, var(--_accent) 82%, var(--_ink));
    --_danger: #b42318;
    /* The brand layer's one stamp (apps/admin DESIGN.md "seal-solved"): a vermilion per theme, not themed by the host. */
    --_seal: #bf3a2d;
    /* What lies on the picture of a video, which may be of any colour (ADR-0179 §6): the same two in every theme, not themed by the host. */
    --_film: #0b0d14;
    --_on-film: #ffffff;
    --_shadow: 0 16px 40px color-mix(in srgb, var(--_shadow-ink) 20%, transparent), 0 2px 8px color-mix(in srgb, var(--_shadow-ink) 10%, transparent);
    /* Behind a question that asks for an answer: dims the panel and the page (ADR-0195 §2). */
    --_scrim: color-mix(in srgb, var(--_shadow-ink) 50%, transparent);
    /* ADR-0107 point 7: two levels of depth inside the panel. A raised card (the home card, the case card) casts a soft shadow; a flat one has only its edge. */
    --_elevation-raised: 0 1px 2px color-mix(in srgb, var(--_shadow-ink) 6%, transparent), 0 8px 24px color-mix(in srgb, var(--_shadow-ink) 10%, transparent);
    --_elevation-flat: 0 0 0 1px var(--_line);

    /* ADR-0175 §2: how many times its size the customer reads the text at; scaled-text.ts multiplies every font size by it. */
    --_text: 1;
    --_tap: 2.75rem;
    --_space-1: 0.25rem;
    --_space-2: 0.5rem;
    --_space-3: 0.75rem;
    --_space-4: 1rem;
    --_space-5: 1.5rem;
    --_ease: cubic-bezier(0.16, 1, 0.3, 1);

    display: block;
    color: var(--_ink);
    font-family: var(--_font);
    font-size: 0.9375rem;
    line-height: 1.5;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
    accent-color: var(--_accent);
    caret-color: var(--_accent);
  }
  /* With no theme asked for, the colour scheme stays the page's, as before ADR-0097: a host that dressed the widget dark keeps its native controls. */
  :host([theme='light']),
  :host([theme='auto']) {
    color-scheme: light;
  }
  :host([theme='dark']) {
    ${dark}
  }
  @media (prefers-color-scheme: dark) {
    :host([theme='auto']) {
      ${dark}
    }
  }
  :host([hidden]) {
    display: none;
  }
  * {
    box-sizing: border-box;
  }
  ::selection {
    background: color-mix(in srgb, var(--_accent) 22%, var(--_surface));
    color: var(--_ink);
  }
  :focus-visible {
    outline: 3px solid var(--_accent);
    outline-offset: 2px;
  }
  h1,
  h2,
  h3 {
    margin: 0;
    font-family: var(--_font-heading);
    font-weight: 800;
    line-height: 1.25;
    text-wrap: balance;
  }
  p {
    margin: 0;
  }
  button,
  input,
  textarea {
    font: inherit;
    color: inherit;
  }
  .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-4);
    border: 1px solid transparent;
    border-radius: var(--_radius-control);
    background: var(--_accent);
    color: var(--_accent-ink);
    font-weight: 700;
    cursor: pointer;
    transition: background-color 150ms var(--_ease);
  }
  .action:hover {
    background: var(--_accent-hover);
  }
  .action[aria-disabled='true'] {
    cursor: progress;
    opacity: 0.72;
  }
  /* The second action beside a primary one: outlined in the edge, never the accent (the accent is the one thing to press). */
  .secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-4);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
    color: var(--_ink);
    font-weight: 700;
    cursor: pointer;
    transition: background-color 150ms var(--_ease);
  }
  .secondary:hover {
    background: var(--_hover);
  }
  .quiet {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-1);
    min-height: var(--_tap);
    padding: 0 var(--_space-2);
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    color: var(--_accent);
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }
  .quiet:hover {
    text-decoration-thickness: 2px;
  }
  .field {
    display: grid;
    gap: var(--_space-1);
  }
  .field label {
    font-weight: 700;
    font-size: 0.875rem;
  }
  .field .optional,
  .hint {
    color: var(--_muted);
    font-size: 0.8125rem;
    font-weight: 400;
  }
  .field input,
  .field textarea {
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_surface);
    line-height: 1.5;
  }
  .field textarea {
    resize: vertical;
    min-height: 6.5rem;
  }
  .field input:focus-visible,
  .field textarea:focus-visible {
    outline-offset: 0;
    border-color: var(--_accent);
  }
  .field [aria-invalid='true'] {
    border-color: var(--_danger);
  }
  .field-error {
    color: var(--_danger);
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .state {
    display: grid;
    justify-items: center;
    gap: var(--_space-2);
    padding: var(--_space-5) var(--_space-4);
    text-align: center;
  }
  .state-error .action {
    margin-top: var(--_space-2);
  }
  /* ADR-0107 point 7: a card of the panel, raised (the home card, the case card) or flat. */
  .card {
    border-radius: var(--_radius-card);
    background: var(--_card);
    box-shadow: var(--_elevation-flat);
  }
  .card.raised {
    box-shadow: var(--_elevation-raised);
  }
  /*
   * ADR-0107 point 9: loading draws the shape of the view in neutral blocks that breathe; under prefers-reduced-motion they hold still, fully drawn (the rule at
   * the end stops the animation, never the blocks). Cards and rows are drawn as the cards they stand for, on the ground; lines are --_bone, visible on both.
   */
  .skeleton {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    padding: var(--_space-4);
  }
  .skeleton span {
    display: block;
    border-radius: var(--_radius-card);
    background: var(--_bone);
  }
  .skeleton > * {
    animation: skeleton-breathe 1.6s var(--_ease) infinite alternate;
  }
  .skeleton .bone-card,
  .skeleton .bone-row {
    background: var(--_card);
    box-shadow: var(--_elevation-flat);
  }
  .skeleton .bone-card {
    height: 7.5rem;
  }
  /* A request of one line: its padding and edge, the subject, then the status label. */
  .skeleton .bone-row {
    height: 4.625rem;
  }
  .skeleton .bone-line {
    width: 45%;
    height: 1rem;
    border-radius: var(--_radius-sm);
  }
  /* The home's outline sits where the home does (my-tickets .home and .home-card): the same padding and gaps, its card raised over the launcher's header. */
  [data-shape='home'] .skeleton {
    gap: var(--_space-4);
    padding: 0 var(--_space-4) var(--_space-4);
  }
  .skeleton .bone-card.raised {
    height: auto;
    padding: var(--_space-4);
    box-shadow: var(--_elevation-raised);
  }
  .skeleton .bone-tap {
    height: var(--_tap);
    border-radius: var(--_radius-control);
  }
  .skeleton .bone-recent {
    display: grid;
    gap: var(--_space-2);
    background: none;
    border-radius: 0;
  }
  /* The title of the recent requests: 0.875rem at the headings' line height. */
  .skeleton .bone-recent > .bone-line {
    width: 55%;
    height: calc(0.875rem * 1.25);
  }
  @keyframes skeleton-breathe {
    to {
      opacity: 0.55;
    }
  }
  .state-title {
    font-weight: 700;
    max-width: 32ch;
  }
  .state-text {
    color: var(--_muted);
    max-width: 36ch;
  }
  .tasu {
    width: 6rem;
    height: auto;
  }
  /*
   * ADR-0043: the status label. Neutral: the accent is for actions; a closed request also differs by its dashed edge, not by colour alone. A long label wraps
   * (reflow at 320 px and at 200% text, WCAG 1.4.10 and 1.4.4).
   */
  .status {
    display: inline-flex;
    align-items: center;
    min-height: 1.375rem;
    padding: 0.125rem var(--_space-2);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-sm);
    background: var(--_sunken);
    color: var(--_ink);
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  /*
   * ADR-0107 point 3: the one status that asks something of the customer sits on a tint of the accent, with a clock and its words, never colour alone. Ink on the
   * tint is a validated pair (ADR-0107 point 20); the accent draws its edge.
   */
  .status[data-category='WAITING_CUSTOMER'] {
    gap: var(--_space-1);
    border-color: var(--_accent);
    background: var(--_status-tint);
    color: var(--_ink);
  }
  .status .clock {
    flex: none;
    width: 0.875rem;
    height: 0.875rem;
    color: var(--_accent);
  }
  .status[data-category='CLOSED'] {
    border-style: dashed;
    background: transparent;
    color: var(--_muted);
  }
  /* The hanko of a solved request: a tilted vermilion ring with the kanji in Klee One (registered as 'Tasuke Seal'). */
  .seal {
    display: grid;
    place-items: center;
    flex: none;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 50%;
    box-shadow: inset 0 0 0 2.5px var(--_seal), inset 0 0 0 4px var(--_surface), inset 0 0 0 5px var(--_seal);
    color: var(--_seal);
    font-family: 'Tasuke Seal', 'Klee One', serif;
    font-size: 1.625rem;
    font-weight: 600;
    line-height: 1;
    transform: rotate(-7deg);
    user-select: none;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      transition: none !important;
      animation: none !important;
    }
  }
`;

/**
 * The tints of the incidents of the service (ADR-0173 §4), for the elements that show them: a function, so a bundle that never shows one (the academy) does not carry
 * them. Each is mixed from a hue, the surface and the ink, so it follows the theme and a product's own ink and surface; the light values are those of the approved
 * design. Ink and the muted mix on each tint read at 4.5:1 or more (`__tests__/themes.spec.ts`).
 */
export const serviceColors = () => css`
  :host {
    --_warn: #c2621a;
    --_warn-tint: color-mix(in srgb, #f1860c 14%, var(--_surface));
    --_warn-line: color-mix(in srgb, var(--_warn) 92%, var(--_ink));
    --_warn-icon: color-mix(in srgb, var(--_warn) 80%, var(--_ink));
    --_warn-muted: color-mix(in srgb, var(--_ink) 75%, var(--_warn-tint));
    --_calm: #228a4c;
    --_calm-tint: color-mix(in srgb, #199b41 10%, var(--_surface));
    --_calm-line: color-mix(in srgb, var(--_calm) 92%, var(--_ink));
    --_calm-icon: color-mix(in srgb, var(--_calm) 80%, var(--_ink));
    --_calm-muted: color-mix(in srgb, var(--_ink) 75%, var(--_calm-tint));
  }
`;

/** What the customer finished in a portal (ADR-0186): a green that is read on the surface, and the surface on it. A function too, for the academy alone. */
export const doneColor = () => css`
  :host {
    --_done: color-mix(in srgb, #228a4c 80%, var(--_ink));
  }
`;

/** The grounds of a warning and of a tip in an article of a portal (ADR-0186), and the icon of the warning; that of the tip is `--_done`. A function too, for the academy alone. */
export const calloutColors = () => css`
  :host {
    --_warning-tint: color-mix(in srgb, #ffb400 26%, var(--_surface));
    --_warning-icon: color-mix(in srgb, #c2621a 65%, var(--_ink));
    --_tip-tint: color-mix(in srgb, #199b41 13%, var(--_surface));
  }
`;
