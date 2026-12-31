---
name: commit-and-pr
description: Commit message format (Conventional Commits, in English) and pull request description for the Tasuke Desk repository, including branch naming and the steps to prepare a commit or open a PR with gh. Use this skill whenever you are about to commit, write or review a commit message, create a branch, open or update a pull request, or summarize changes for review — even if the user just says "commit this", "push", "open the PR" or "commitea".
---

# Commits and pull requests

All commit messages, branch names and PR text are written in **English**, even when the
conversation is in Spanish. The repository history is read by the whole team and by
tooling (changelog, commitlint), so consistency matters more than personal style.

## Branch names

`<type>/<scope>-<short-kebab-description>`, e.g. `feat/escalations-redirect`,
`fix/ticketing-delayed-reply-race`. Include the issue key if one exists:
`feat/TCK-42-escalations-redirect`.

## Commit message format

[Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <subject>

<body>

<footer>
```

**Types:** `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `build`, `ci`, `perf`, `style`, `revert`.

**Scopes** (use the bounded context or package):
`ticketing`, `escalations`, `products`, `contacts`, `identity`, `audit`, `canned-responses`, `automations`,
`analytics`, `knowledge`, `bulletins`, `privacy`, `scheduling`, `shared`, `slack`, `email`, `linear`, `messaging`,
`sdk`, `widget`, `admin`, `contracts`, `infra`, `docs`, `deps`.

**Subject:** imperative mood ("add", not "added"/"adds"), lowercase start, no trailing
period, max 72 characters including type and scope.

**Body (required unless the change is trivial):** wrap at 72 columns. Explain **why**
and what changes in behavior, not a line-by-line list of the diff. Mention invariants
touched (see `tasuke-domain/references/invariants.md`).

**Footer:** `Refs: TCK-42`, `Closes: #123`, and `BREAKING CHANGE: <description>` when an
API, event contract or persisted schema changes incompatibly (also add `!` after the
scope: `feat(sdk)!: ...`).

### Examples

```
feat(escalations): allow specialist teams to redirect an escalation

A team that receives a misrouted escalation can now redirect it to
another team of the same product without involving the help desk.
The escalation keeps its id and history; the level clock restarts (same level)
while total elapsed time is preserved. Redirects beyond the product
limit (default 2) are refused.

Refs: TCK-42
```

```
fix(ticketing): prevent double delivery when undo races with send

Cancel and send now claim the message with the same conditional
update on deliveryStatus, so exactly one of them wins.

Closes: #87
```

```
test(slack): add fixtures for reply-to-customer modal submission
```

Bad: `fixed stuff`, `WIP`, `feat: cambios en derivaciones`, `Update ticket.ts`.

## Commit granularity

- One logical change per commit; tests go in the same commit as the code they cover.
- Do not mix refactors with behavior changes; commit the refactor first.
- Never commit secrets, `.env` files, generated coverage or build output.

## Preparing a commit — steps

1. `git status` and `git diff` (and `git diff --staged`) to understand the change.
2. Run `pnpm lint` and the affected tests; do not commit red tests.
3. Split into logical commits if the diff mixes concerns (`git add -p`).
4. Write the message following the format above.
5. Show the user the proposed message(s) before committing unless they asked you to
   commit directly.

## Pull requests

**Title:** same format as a commit subject, describing the whole PR:
`feat(escalations): support redirecting escalations between teams`.

**Body:** use `.github/pull_request_template.md`. Fill every section; write "N/A" with a
reason rather than deleting a section. The PR is the record a reviewer (human or Claude)
reads first, so it must make the change understandable without reading the code.

### Steps to open a PR

1. Make sure the branch is up to date with `main` and all checks pass locally.
2. Gather context: `git log --oneline main..HEAD` and `git diff --stat main...HEAD`.
3. Draft the body from the template, in English:
   - **Summary**: 1–3 sentences, user-visible effect first.
   - **Why**: the problem or requirement, link docs/ADR/issue.
   - **Changes**: grouped by layer or context, not by file.
   - **Domain impact**: invariants added/changed, new events, state machine changes.
   - **Tests**: what was added at each level and how to run them.
   - **Data and rollout**: migrations, indexes, config (product settings, Slack scopes,
     env vars), feature flags, backward compatibility.
   - **Security and privacy**: authorization changes, personal data exposure to
     integrations, audit entries.
   - **Screenshots / payloads**: for Slack, admin or widget changes.
4. Save it to a temp file and run:
   `gh pr create --title "<title>" --body-file <file> --base main` (add `--draft` if work
   is in progress).
5. Share the PR URL with the user.

Keep PRs small: if the body needs more than one "Changes" group per bounded context,
consider splitting the PR.
