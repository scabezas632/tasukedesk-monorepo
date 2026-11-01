# Message body format: the open gaps of ADR-0087

Objective: close the gaps left open by `odd/tasks/message-body-format.md` (L15). Branch `feat/ticketing-message-body-format-gaps` from
`origin/main` 86301994. Delivery: work-unit commits, no push or PR without the user's OK. Runner: Vitest (`pnpm --filter <pkg> test`), Playwright.

## Specs

- S1 (undo). Gap from L15: «the undo answer has no `attachmentIds` (inline files of an undone reply come back as words)». After an undo the
  draft gets back the reply's files as pending attachments and its inline images and file references stay images and files.
- S2 (alt). Gap from L15: «image alt is the file name and not editable». The agent can edit the alt of an inline image in the editor.
- S3 (reason). Gap from L15: «the reply and note composers do not show the reason of `INVALID_MESSAGE_MARKDOWN`». A refused reply or note shows
  the reason text (`tickets.editor.reasons.*`), not only the generic error.
- S4 (widget). ADR-0087 §8: «**Widget:** en la primera entrega muestra las respuestas `MARKDOWN` del agente como el texto plano derivado del
  punto 7, con sus adjuntos listados; el render enriquecido en el widget queda para la Fase 8d.» The widget lists the files of each message and
  renders `MARKDOWN` replies of agents as the subset (safe nodes only, no `unsafeHTML`), inline images included. Customer-written rich text
  (§ out of scope, «Formato enriquecido en lo que escribe el **cliente** desde el widget (Fase 8d)») stays out.
- S5 (browser flows). Gap from L15: «Playwright flows not run». Run the panel's and the widget's Playwright suites and fix what this work broke.
- Not doable here (reported, not tasks): «Atlas contract spec not run» (needs `ATLAS_SEARCH_MONGODB_URI`); «client rendering check (Gmail,
  Outlook, Apple Mail) pending as the ADR says» (manual, in real clients).

## Tasks

- [x] T0 (S1, S4) contracts: optional `attachments` on `ReplyCancelled`; optional `bodyFormat` and `markdown` on the customer view's messages;
  OpenAPI and SDK regenerated. Route: inline (parent owns the shared contract file).
- [x] T1 (S1, S3) undo returns the files pending again + reason in composers. Route: delegated writer P (parallel with W, disjoint surfaces). RED/GREEN per rule (L5).
- [x] T2 (S2) editable image alt. Route: inline. RED: `RichTextEditor.spec.ts` «lets the agent rewrite the alternative text…» (no `imageAlt` tool), then 17/17.
- [x] T3 (S4) widget: files listed, MARKDOWN rendered. Route: delegated writer W; parent added the CORS route (L6). RED/GREEN per rule (L6).
- [ ] T4 (S5) Playwright panel + widget. Route: per-action worker after T1–T3.
- [x] T5 ADR-0087 `Implementación` (Parcial: mail clients only), §8 note, ADR-0044 §2 note, release notes.

## Log

- L1 (2026-10-31, user): «Arregla los pendiente» — the pending list given before: widget rich render (8d), mail client verification, undo
  answer without attachmentIds, image alt not editable, composers do not show the reason, Playwright and Atlas specs not run.
- L2: map by a read-only explorer. Cancelling a reply leaves its files LINKED to the cancelled message (no unlink); `AttachmentPicker.seed()`
  re-adopts uploaded files; `bodyReasonKey` and `tickets.editor.reasons.*` exist but the ticket-detail `Notice` carries only the code; the widget
  lists no files today and the customer download needs bearer + `product-key`, so inline images go through the SDK to a blob URL; admin
  Playwright boots its own stack from built outputs (`test/global-setup.ts`).
- L3: T0 done: contract fields optional (the precedent of `attachments` on the customer view), `body` of the customer view stays plain text for
  clients that do not render markdown. Generated with `pnpm turbo run generate`.
- L4: T2 done inline: an «Texto alternativo» tool (enabled only with an image selected) opens a form like the link's; an empty alt is refused (`tickets.editor.imageAltRequired`); the node keeps its id.
- L5: P returned. `Attachment.unlinkFrom(messageId)` (LINKED to that message → PENDING), port `unlink` conditional in Mongo, contract test both
  adapters; `CancelReplyDelivery` unlinks only after the cancel won, in the same unit of work; answer always carries `attachments`. Panel: restore
  seeds the picker, waits a tick, keeps images/files; `changeErrorKey` shows `tickets.editor.reasons.*`. Checks: api unit/mongo 148, e2e 18,
  admin 4544, typechecks green. Left open: the cancelled message keeps its `attachmentIds`; common-reply undo leaves its files linked.
- L6: W returned. Customer view sends `bodyFormat` (and `markdown` for MARKDOWN); widget `message-body.ts` draws the AST with Lit, lists files,
  downloads through the SDK to blob URLs. W found the download route had no CORS (ADR-0044 §2 list; ADR-0049 §4 says the widget downloads with
  the customer token): parent added it to `CUSTOMER_ROUTES` (RED in `customer-cors.e2e-spec.ts` preflight table, then green) and fixed
  `tickets.e2e-spec.ts` exact view (`bodyFormat: 'PLAIN'`). Widget: 150 unit tests green; Playwright real-API case needs `corepack` on PATH.
- L7: independent verifier: S1–S4 PASS, no blockers (S5 not in its scope). Its advisory 1 is change-caused (an undone reply keeps its
  `attachmentIds`, so after a resend the agent thread showed the files under both replies): parent fixed `GetTicket.filesOf` to take a file only
  under the message it is linked to; RED in `attachments.e2e-spec.ts` (undo case extended), then attachments/tickets/ticket-replies e2e 38 and
  get-ticket 92 green. Advisories kept: widget image map keyed by id across the thread (out of domain: `ATTACHMENT_NOT_LISTED`); given-back files
  keep the upload's 24 h purge clock.
