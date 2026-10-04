## Summary
<!-- 1–3 sentences. What changes for users/agents? -->

## Why
<!-- Problem or requirement. Link issue, docs/ section or ADR. -->

## Changes
<!-- Grouped by bounded context or layer, not by file. -->
-

## Domain impact
<!-- Invariants added/changed (docs: invariants.md), new/changed domain events,
     state machine or workflow changes. Write "None" if not applicable. -->
-

## Tests
<!-- What was added per level (domain, use case, contract, adapter, e2e, UI)
     and how to run them. -->
-

## Data and rollout
<!-- Migrations, indexes, new config (product settings, Slack scopes, env vars),
     feature flags, backward compatibility of APIs/events. -->
-

## Security and privacy
<!-- Authorization changes, personal data sent to integrations (Slack, Linear, email),
     audit entries. -->
-

## Screenshots / payloads
<!-- Slack messages/modals, admin or widget screens, example payloads. -->

## Checklist
- [ ] Tests written first and passing (`pnpm test`)
- [ ] Lint passes (`pnpm lint`)
- [ ] Code, comments and commits in English
- [ ] Every touched invariant has a test
- [ ] SDK regenerated if the API changed
- [ ] `docs/` updated if behavior changed; ADR added if a decision changed
- [ ] No customer email/phone exposed to Slack, Linear or internal notifications
