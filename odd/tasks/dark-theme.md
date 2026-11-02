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
- [x] T2 — Panel dark tokens (ADR §7, §8, §17). Route: delegated (writer trigger: 2+ non-trivial files). Branch `feat/admin-dark-tokens`.
  Acceptance: dark block under `:root[data-theme='dark']`, no way to turn it on yet; contrast and layer tests cover both
  themes; a colour token without a dark value fails a test; chevron and logo adapted; `DESIGN.md` updated; `/_design`
  shows both.
- [x] T3 — Panel preference (ADR §3-§6). Route: delegated (writer trigger: 2+ non-trivial files). Branch `feat/admin-theme-preference`.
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

- T2 done in `5bd521f4` (`feat/admin-dark-tokens`), route delegated. RED: 80 of 157 design specs failed before the dark block. Observed: admin test
  4668 passed; typecheck and lint clean; `turbo run test:e2e --filter=admin` 179 passed, 27 skipped (the on-request screenshots). The colour guard still
  fails on a planted literal in a component.
- Dark layers: rail `#0c1130`, ground `#12172b`, sunken `#171d36`, surface `#1c2340`, pane `#222a4b`, pop `#293257`, selected `#2c3768`. Tightest: control
  edge on selected 3.63:1, note edge on its card 4.02:1; every text pair read is above 5.3:1.
- New in T2: `--color-surface-pane` and `--color-surface-pop` (aliases of the white surface in light), set as `--color-surface` by ten layers; `BrandLockup`;
  the `base.css` text field and dark placeholder rules. Nothing in production sets `data-theme`; `/_design` previews it and restores what it found.
- Pending for T3: the ADR `Implementación` still reads `Parcial`, as the panel is not reachable yet. A native unchecked checkbox keeps the browser's dark grey.

- S2 review: tier medium, consent granted, one reliability lens, approved with no blocker. Reviewed range `d1a68fa7..573f1ef5`, so `573f1ef5` is the next
  review boundary. Accepted follow-ups, reopened as part of T2: contrast helpers read an unresolved colour as black; the `base.css` text field rule reaches button types
  and disabled fields in light; the dark logo test does not prove the image loads.
- S2 authored 879 changed lines (about 400 are not tests): the tokens, the layers and the both-theme specs do not split cohesively, so its PR carries a `size:exception` recommendation.

- S2 follow-ups closed in `5624e878` on `feat/admin-dark-tokens`.
- T3 done in `9147f651`, route delegated. Observed: admin typecheck and lint clean; test 4731 passed; `turbo run test:e2e --filter=admin` 213 passed, 27 skipped.
  An earlier commit attempt was stopped by the harness for low memory, so the four checks ran one at a time before the commit.
- New in T3 beyond the brief: `plugins/00.refused-storage.client.ts`, because `nuxt-auth-utils` reads `localStorage` unguarded and refused storage reached the 500 page.
  Accepted gap: an open tab takes a change from another tab only on reload or on leaving `/_design`. `docs/17-notas-de-version.md` has no unreleased section, so it is untouched.
- S3 authored about 1100 changed lines with the follow-ups (T3 is 328 outside tests): its PR also carries a `size:exception` recommendation.
- Not seen in dark: three Tasu poses, open menu specimens, and the setup, invitation and organization screens. The panel's browser tests run on Chromium only.

- S3 review: tier medium, consent granted, one reliability lens, approved with no blocker. Reviewed range `573f1ef5..022f4c55`. Three suggestions accepted and fixed in `463e5856`: the catalog now
  follows the system until the first pick; resuming keeps a choice whose write failed; the no-selector browser test waits for the page's final state, then switches the system.
  Observed: admin typecheck and lint clean; test 4739 passed; `turbo run test:e2e --filter=admin` 214 passed, 27 skipped.
  Accepted gap: while a choice is unsaved, a change from another tab is not picked up on leaving `/_design` until a later choice is saved or the page reloads.

- `463e5856` assessed against `022f4c55`: tier medium, 196 lines, `under_budget`, so no review is due and it stays pending in the slice.

- Delivery changed by the user on 2026-11-02: all of it goes directly to `main`, so the chain and its PRs are dropped.

Next step: none in this feature. Still unseen in dark: three Tasu poses, open menu specimens, and the setup, invitation and organization screens.
