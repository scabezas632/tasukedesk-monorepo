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
- Replacement world (2026-10-08): "Mesa de triage" shipped clean but read as a generic tool with its
  personality confined to the priority band; the user's brand board (`docs/brand/brand-concept-board.png`)
  asks for a warm, friendly, subtly Japanese product. The old look is evidence, not authority.

## Audience, job and constraints
- Help desk agents and supervisors working the inbox all day; product admins configuring one product;
  platform admins managing agents, API keys and companies. Slack is optional, never required.
- Success: an agent sees what needs them at a glance — priority, waiting time, subject and the ticket's
  STATUS on every row without opening it — reads a conversation where public and internal content cannot
  be confused, and moves the ticket without leaving the screen.
- Must stay: the priority mark at each row's leading edge, inbox density (one-line rows; configurable
  density is a later backlog item), inbox + detail side by side on desktop.
- Brand (pinned by the user): torii logo (`docs/brand/logo-*.png`, `app-icon.png`), the tanuki mascot
  Tasu (`docs/brand/tasu-*.png`), palette indigo #1E3A8A, blue #3B82F6, coral #FF7D61, amber #FBBF24,
  gray #E5E7EB, slate #111827, heavy rounded type, "Help, without the hassle", subtle Japanese
  inspiration (たすけ, "help").
- Tasu appears only at key moments: login (hello), empty inbox (inbox zero), no results / not found
  (searching), errors such as an unreachable API (fixing), first use of a product (at work), session
  ended (resting); the avatar for small notices. Never in working rows.
- Anti-goals: childish; souvenir Japanese (Fuji, sakura, torii as decoration everywhere); another
  generic SaaS (Zendesk/Intercom template); overloaded colour and illustration competing with the
  ticket. The user asked for a middle point: a serious tool with warmth, Japanese touches that are felt,
  not costumed.
- Constraints: WCAG 2.2 AA, keyboard complete, reflow at 320 px; inbox and detail designed for phones;
  configuration usable on phones, optimized for desktop; i18n es (default) / en; the panel imports only
  `@tasuke/sdk`; the UI hides what the API forbids, the API decides; colours only as tokens (lint).

## Direction contract
THESIS: The panel is the team's working planner: a faint graph-paper page where every ticket carries
its priority as a strip of washi tape at its leading edge and its status as a small hanko seal, so
urgency and state are read before anything is opened; closing work is stamping it. It refuses both the
grey list with pastel status pills and the cold control-room board.

OWN-WORLD: Indigo #1E3A8A rail and action colour on white work surfaces; the inbox list sits on faint
20 px graph paper (#EEF0F5 lines on #FBFBFD). Priority lives only in flat washi tape (no texture,
slightly translucent, zig-zag cut ends): URG solid coral #FF7D61 with white text, ALTA light coral, NORM
light amber, BAJA light blue; the tape form is reserved for priority, so the brand coral elsewhere never
takes tape form. Status is a round hanko seal (kanji 新 進 待 止 済 plus the word): new blue, in progress
indigo, waiting amber-brown, on hold grey, solved vermilion #D9483B (the hanko red, used for nothing
else). Internal notes: a pale amber card pinned by an amber tape strip, labelled "no sale al cliente".
Type: M PLUS Rounded 1c heavy for titles, ticket numbers and tape codes; Zen Kaku Gothic New for the
interface; Klee One only for the planner date line and the kanji in seals.

STORY: The agent opens the day's planner, scans tapes and seals, opens a ticket, reads public messages
and pinned internal notes without doubt, moves it (a transition re-stamps its seal), and goes to the
next with j/k or a swipe. An empty inbox is Tasu celebrating.

FIRST VIEWPORT: Desktop: a ~200 px indigo rail (torii mark, product switcher, Inbox, Assigned to me,
Unassigned, Discarded; Product, Directory and Platform sections by role; current item with a coral
inset edge). The work area: page head "Bandeja" in rounded heavy with the planner date line; filter bar
and sort; a dense table of 44 px one-line rows on graph paper: washi tape (code + wait) · subject +
number · contact · company · status seal · assignee. A ~420 px detail pane: number in rounded heavy,
a large hanko of the current status top-right, subject, facts, transitions as buttons, public messages,
pinned internal notes. Phone: list full screen, then detail full screen with back and swipe to next.

FORM: Agenda y sellos hanko (Japanese work planner, hanko seals and washi tape), the model's pick and
first of 7 grounded candidates (the roll assigned candidate 7, Ekiben); seed key `a0dd598a`.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict,
DESIGN.md, and every shipping raster carrying its provenance

## Signature interaction and motion grammar
- The hanko: a transition re-stamps the row's and the header's seal (a 160 ms press: scale 1.08 → 1 with
  a slight rotation settle); none under reduced motion. Solving a ticket stamps 済 in vermilion.
- Next ticket: `j` / `k` and swipe on phones move through the filtered queue; the next detail is
  prefetched so the move is instant.
- Motion otherwise: short (120–180 ms) opacity/translate for panes and toasts only.

## Raises carried from the direction round
- Colour quarantined in containers (lexicon): brand colour lives in the rail, tapes, seals and Tasu
  moments; the work ground stays neutral.
- One fixed ramp for priority (star atlas): four tape intensities on one scale, never four unrelated hues.
- Type carries hierarchy (metro tiles): no extra boxes or borders; rounded heavy titles do the work.
- Next item one gesture away (vertical feed): see Signature interaction.
- Kept from the previous world: discarded tickets stay visible with their stamp and restore deadline;
  workflow versions compared on the same grid; refusals and conflicts carry pattern + text, never colour
  alone; the action colour only on actionable controls.

## Adaptations from the direction contract
- **No counts in the rail.** The API has no count endpoint; the rail does not invent one. Revisit when the
  API exposes counts.
- **Default inbox order is priority, then the longest time since last activity** (`sort=triage`), a
  stand-in for SLA ordering (Phase 4); pages are not a snapshot and the panel shows a ticket once by id.

## Unresolved decisions
- Dark theme: not now (office daylight, long desktop sessions).
- Configurable density: later backlog item (the default is the dense one-line row).
- Analytics (Phase 4) and in-panel notifications (Phase 2) extend this world.
