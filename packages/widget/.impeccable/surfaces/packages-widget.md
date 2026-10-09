---
version: 1
slug: "packages-widget"
primary_target: "packages/widget"
related_targets: []
---

# Surface brief — Tasuke Desk customer widget (packages/widget)

## Scope and mode
- Customer-facing Lit Web Components in Shadow DOM, embedded in other products (slice 8d). Mode:
  **Operate**. Build path: code-led (no image generation available).
- Format: standalone elements (`<tasuke-new-ticket>`, `<tasuke-my-tickets>`, `<tasuke-ticket-thread>`)
  plus an optional `<tasuke-launcher>` that composes them in a floating panel (full screen on phones).
- Identity: hybrid by layers. Neutral structure that inherits the host through CSS custom properties
  (`--tasuke-accent`, `--tasuke-font`, `--tasuke-font-heading`, `--tasuke-radius`, `--tasuke-ink`,
  `--tasuke-surface`; Tasuke defaults as `var()` fallbacks) and `::part`; an optional Tasuke brand layer
  (hanko seal on a solved ticket, Tasu only in empty and error states) the host turns off with
  `brand="off"`.

## Audience, job and constraints
- Customers of a client company, inside the host product, usually mid-task when something fails. Job:
  open a consultation, see their consultations and where each stands, read Support's answers, reply.
- What the customer sees (API truth): number, own subject, opened date, a FIXED label per status
  category (Recibido, En curso, Esperamos tu respuesta, En pausa, Resuelto, Cerrado; C14 decided
  2026-10-09, ADR pending), only PUBLIC messages authored "Tú" or "Soporte" (one voice, never agent
  names), topic chosen with cascading selects (after ADR-0042). No attachments in 8d.
- Never: agent names or avatars, presence, typing indicators, response-time promises, ratings, internal
  content, custom status names.
- Constraints: WCAG 2.2 AA, keyboard complete, reflow 320 px, i18n es (default) / en, no global CSS
  leakage, DOM events (`tasuke:ticket-created`) for hosts, token from the host (ADR-0023).

## Direction contract
THESIS: Support as correspondence: a consultation is an exchange of letters between the customer and one
voice, Support. Refuses the chat-bubble messenger (Intercom/Zendesk default) and its fake liveness.
OWN-WORLD: host font and accent over ink-on-white; full-width letter blocks headed «Tú» / «Soporte» with
a quiet date in tabular figures at the header's right; Support letters carry a thin accent rule; status
as small outlined labels; one stamp in the whole system, the vermilion hanko seal, only in the ticket
header when solved (brand layer).
STORY: the customer sees every consultation and its state at a glance, opens one, reads Support's letters
in order, replies in place, and recognises "done" by the seal.
FIRST VIEWPORT: launcher panel 380 px (phone full screen): title bar «Soporte» + close; «Mis consultas»
with «Nueva consulta» as the primary action; a compact spine list: number in a fixed tabular column,
subject, status label, date. Opening one collapses the list to a «‹ Mis consultas» back link; ticket
header (number, status, subject, opened date, seal when solved), letters, reply box with «Enviar
respuesta» at the bottom.
FORM: correspondence (grounded list position 3, assigned), user edit 2026-10-09: no postmark dates; the
seal appears only in the ticket header, the list keeps a plain «Resuelto» label. Seed 653699bf. Raises:
fixed tabular number column (status changes in place without reflow); spine list unfolds to the thread
and recedes while it is open.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved
- With an orange host accent the «Esperamos tu respuesta» tint nears the button colour: use a neutral
  tint for status labels and keep the accent for actions.
- ADR for C14 (label per category) and the customer topics endpoint come after ADR-0042 lands.
