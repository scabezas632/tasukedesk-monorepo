---
version: 1
slug: "apps-admin"
primary_target: "apps/admin"
related_targets: []
---

# Surface brief — Tasuke Desk admin panel (apps/admin)

## Scope and mode
- The complete agent workspace (ADR-0037): inbox and ticket work first, then product configuration and
  platform administration. Mode: **Operate**. Build path: code-led (no image generation available).

## Audience, job and constraints
- Help desk agents and supervisors working the inbox all day; product admins configuring one product;
  platform admins managing agents, API keys and companies. Slack is optional, never required.
- Success: an agent identifies what needs them at a glance (priority, waiting time, subject or excerpt),
  reads a conversation where public and internal content cannot be confused, and moves the ticket
  without leaving the screen.
- Constraints: WCAG 2.2 AA, keyboard complete, reflow at 320 px; inbox and detail designed for phones,
  heavy configuration usable on phones and optimized for desktop; i18n es (default) / en; the panel
  imports only `@tasuke/sdk`; the UI hides what the API forbids, the API decides.
- Anti-goals: Zendesk/Jira clone, generic SaaS template (sidebar + KPI cards + gradients), excess
  personality, any medical iconography (triage is a grammar, not a hospital costume).

## Direction contract
THESIS: The inbox reads like a triage desk: every ticket wears its priority and waiting time as a band
at its leading edge, so urgency is scanned before anything is read. It refuses the category default of a
grey list with pastel status pills where priority is one more column.

OWN-WORLD: Navy rail `#1E3A8A` as the committed shell on a cool tinted ground with white work surfaces and
graphite ink `#111827`. A four-step triage scale reserved for priority only: URG red `#D92D20` (white
text), ALTA coral `#FF7D61`, NORM amber `#FBBF24`, BAJA blue `#3B82F6` (graphite text); never a button,
status or ornament. Action color is navy. Internal notes: a neutral warm-grey surface with a hatched edge
and an explicit "does not reach the customer" label. Blocked states: hatch plus text. Public Sans for the
interface; Barlow Condensed caps with tabular figures for band codes and times.

STORY: The agent sees which tickets need them, opens one, reads public and internal messages without
doubt, and assigns, reprioritizes, transitions, notes or discards it in place; the next ticket is one
key or swipe away.

FIRST VIEWPORT: Desktop: a ~208 px navy rail (product switcher; Inbox, Assigned to me, Unassigned,
Discarded with counts; Product and Platform sections by role). The work area splits into the inbox table
(filter bar: status category, assignee, priority, topic, sort; exact number search) and a ~460 px
detail pane. Each row: a 64 px triage band (code + wait), number, subject or excerpt on two lines,
contact · company, topic, status, assignee. The detail header carries the band as its left edge;
transitions are buttons from the ticket's workflow version. Phone: the list full screen, then the detail
full screen with back and swipe to next.

FORM: Mesa de triage (emergency triage categorisation: wristband, referral slip, waiting board),
grounded candidate 5 of 7 on the ordered list; seed key `ecdf1777`.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict,
DESIGN.md, and every shipping raster carrying its provenance

## Signature interaction and motion grammar
- The triage band: the only saturated color in a row; it never animates for attention; a priority change
  repaints it in place with a 150 ms color transition (none under reduced motion).
- Next ticket: `j` / `k` and swipe on phones move through the filtered queue; the next detail is
  prefetched so the move is instant.
- Motion: short (120–180 ms) opacity/translate transitions for panes and toasts only; no decorative
  motion; everything respects `prefers-reduced-motion`.

## Raises carried from the direction round
- Nothing disappears, it cancels (from the ticket wallet): a discarded ticket stays visible with a stamp
  and its restore deadline; a superseded workflow version stays readable, marked as replaced.
- The next case is one gesture away (from the vertical feed): see Signature interaction.
- Registered comparison (from the botanical folio): two workflow versions render on the same grid and
  order, so only the change moves.
- The bright color is always pressable (from the warm consumer app): action color only on actionable
  controls; the triage scale is never a button.
- Conflict renders without color (from the exposure record): blocked transitions, 409 publish
  conflicts and other refusals carry a hatch pattern and text, never color alone.

## Adaptations from the direction contract
Where the shipped panel differs from FIRST VIEWPORT above, and why. Each one is a decision, not an omission.
- **No counts in the rail.** The contract lists Inbox, Assigned to me, Unassigned and Discarded "with counts".
  The API has no count endpoint and the rail does not invent one (`AppRail.vue`); counting the loaded page would
  show a wrong number as soon as there is a second page. Revisit when the API exposes counts.
- **Status and topic live under number and contact, not in their own columns.** The contract names a column per
  field. With the ~460 px detail pane open, the inbox table is narrow, and two more columns would squeeze the
  subject/excerpt (the text the agent reads to decide) into one truncated line. So the status sits under the
  ticket number and the topic under the contact, and the status category is added only when its name differs
  from the status name. Status and topic are still shown on every row, just not as sortable columns.
- **Default inbox order is priority, then the longest time since last activity.** It is a stand-in for the
  SLA ordering the triage thesis implies (`sort=triage`: the time it orders by is the last activity, which a message moves, so a page is not a snapshot and the panel shows a ticket once by its id). It is replaced by SLA ordering when SLA exists (Phase 4).

## Unresolved decisions
- Dark theme: not in 8c (scene: office daylight, long desktop sessions; revisit with user demand).
- Analytics surfaces (Phase 4) and in-panel notifications (Phase 2) will extend this world, not replace it.
