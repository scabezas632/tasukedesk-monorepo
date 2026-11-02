# Dark theme of the panel and the widget (ADR-0097)

Objective: implement `docs/adr/0097-tema-oscuro-del-panel-y-del-widget.md` (accepted 2026-11-02), the source of truth.
Worktree: `tasukedesk-monorepo-worktrees/dark-theme`. Test runner: Vitest; Playwright for the browser suites.

Problem: the panel and the widget only have a light theme. Agents cannot choose a dark one, and a host website cannot
ask for a dark widget without building and testing its own palette.

Scope: the panel and the widget. Out of scope: e-mails, the survey page, Slack, a server-side preference.

Delivery: `ask-on-risk`, chain strategy `feature-branch-chain` (user's choice, 2026-11-02). Forecast: about 800 authored changed
lines, so it exceeds the 400-line budget. Integration branch `feat/dark-theme`, created from `main`; its tracker PR stays draft
and no-merge. Slices, each a PR on the previous one: S1 = T1 on `feat/widget-dark-theme` (`8c2ccca7`..`d1a68fa7` plus this
document); S2 = T2 on `feat/admin-dark-tokens`; S3 = T3 on `feat/admin-theme-preference`. The panel reaches users only with S3,
so it is published complete, as the ADR asks. Nothing is pushed until the user asks.

## Tasks

- [x] T1 — Widget theme (ADR §9-§16). Route: delegated (writer trigger: 2+ non-trivial files). Branch `feat/widget-dark-theme`.
  Acceptance: `theme="light|dark|auto"` on every element, reflected; light when absent or unknown; `--tasuke-*` win in
  every theme; new `--tasuke-accent-ink`; danger and seal per theme; launcher passes `theme` down; README documented;
  dark palette meets 4.5:1 for text and 3:1 for graphics; tests cover themes, precedence and launcher propagation.
  Checks: widget test, typecheck, lint, Playwright styling spec.
- [ ] T2 — Panel dark tokens (ADR §7, §8, §17). Route: to decide after T1.
  Acceptance: dark block under `:root[data-theme='dark']`, no way to turn it on yet; contrast and layer tests cover both
  themes; a colour token without a dark value fails a test; chevron and logo adapted; `DESIGN.md` updated; `/_design`
  shows both.
- [ ] T3 — Panel preference (ADR §3-§6). Route: to decide after T2.
  Acceptance: System, Light and Dark beside logout and on the login page; `localStorage`; System when storage is refused;
  applied before first paint; follows the system live; i18n in es and en; ADR `Implementación` set to `Completa`.

## Progress

- T1 done in `8c2ccca7` (`feat/widget-dark-theme`), route delegated. Observed: widget test 163 passed; typecheck and lint clean;
  `turbo run test:e2e --filter=@tasuke/widget` 41 passed, 6 skipped (the on-request screenshots); styling spec also passed on
  Firefox. WebKit not run: this machine lacks its system dependencies.
- Dark palette: ink `#e8eaf4`, surface `#12172b`, accent `#a5b4fc`, accent ink `#12172b`, danger `#fda29b`, seal `#f0705f`.
  Absent `theme` leaves `color-scheme` to the page (ADR §11), only declared themes set it.
- `packages/widget/DESIGN.md` documents the themes; the ADR `Implementación` reads `Parcial` (`d1a68fa7`).
- S1 review: tier medium, consent granted, one reliability lens, approved with no findings. Reviewed range `51273eb8..d1a68fa7`,
  so `d1a68fa7` is the next review boundary.

Next step: T2.
