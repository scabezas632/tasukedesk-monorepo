# Signature files: retention and store copy (ADR-0087 follow-up)

Objective: close the gap ADR-0087's `Implementación` field names: the signature's own files have no retention and `attachments copy-store` does not copy them.
Branch: `feat/products-signature-files-retention` (worktree `../tasukedesk-monorepo-worktrees/adr-0087`, from `origin/main` `90c17cb6`). Delivery: work-unit commits; push only on the user's request. Test runner: Vitest.

## Specs

- **S1 (retention, user's decision 2026-10-30).** The user chose «Detached: purge after the deadline (Recommended)», whose text was: «An image in use is kept. One detached from the signature is deleted once the organization's «Conservar los adjuntos» period passes, counted from when it was detached (the same task and audit as ADR-0072 §7–§9). After that, old replies in the panel show its alt text; e-mails already sent are unaffected. Bytes are not duplicated.»
- **S2 (store copy, ADR-0072 §4).** «Copia verificada. Un comando de la imagen, `attachments copy-store` … copia del anterior al vigente … compara el SHA-256 … Es idempotente … y reanudable». The signature's files (`product_signature_attachments`) are copied, verified and counted by `copy-store` and `--verify` like the ticket attachments and the quick replies' files; a purged one is skipped.
- **S3 (docs).** ADR-0087's `Implementación` loses the gap it names when S1 and S2 are done; ADR-0072, the release notes and `docs/14-operacion/06-cambiar-el-almacen-de-adjuntos.md` say what changed.

Assumptions (not user requirements):
- A1: the retention days come from the organization's setting (ADR-0072 §5, `AttachmentRetentionReader`); its start mode (§6: from the ticket solved or from the upload) does not apply to a product's file: the start is always the detachment.
- A2: without a retention document the purge only reports, as ADR-0072 §10 says for every attachment.
- A3: a purged signature file keeps its row, without bytes, name or hash (ADR-0072 §8), so its id still resolves and a reply shows its alt label.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1 | delegated (writer R) | done | `ec9cd911` |
| T2 | S2 | delegated (writer C) | done | `7eac11ba` |
| T3 | S3 | delegated (writer H2) | done | (this docs commit) |

## Log

- L1 (2026-10-30, user's request verbatim): «dale, hazlo» — answering the parent's recommendation «Te recomiendo empezar por la retención y la copia de los archivos de la firma: es lo único que puede perder datos, porque si se cambia de almacén esas imágenes quedan sin contenido.»
- L2: asked about the retention rule; the user's answer is S1 verbatim.
- L3: route. Two independent units with disjoint surfaces (the purge in products and the retention task; the copy command in ticketing infrastructure), each over 100 lines with its own exploration: two writers launched together; the parent owns git and commits. S1 deletes stored bytes (high-risk item 1): one independent verifier after both land.
- L4: R (T1): task `products.expire-signature-attachments`, one per organization, scheduled on a detach and when the retention is saved, then daily; claim `EXPIRING`, policy re-read, bytes deleted, `EXPIRED` row without name nor hash, event `products.signature-attachments-expired` (ids and counts), 404 for a purged file; metric `tasuke_signature_attachments_expired_total`. C (T2): the copy walker reads `product_signature_attachments` in the same `_id` order and checkpoint, skips claimed and purged rows, withdraws a copy the purge claimed meanwhile. H2 (T3): ADR-0087 `Implementación` keeps only the widget's Phase 8d and the mail-client check; ADR-0072 notes in §4 and §7; operations guide, logs, metrics, release notes, two code comments.
- L5: verifier (read-only clone): no blocker; S1, S2 and item 1 PASS (boundary, tenants, two runs, policy changed between claim and delete, crash then rerun, attach/detach during a claim, batches; copy withdrawn during a purge; ticket attachments' expiry identical to the baseline). Advisories: files detached before the deploy wait for the next detach or retention save (no such files in production: the signature's files are new in this unreleased version); the count the admin confirms (ADR-0072 §10) leaves the signature's files out.
- L6: open questions for the user: include the signature's files in the retention preview and confirmed count; answer 410 `ATTACHMENT_EXPIRED` instead of 404 for a purged one; keep the separate metric.
- L7 (2026-10-30, user's answers verbatim): «1 subelo a main», «2 dale con las 3», «3 dale». Pushed `d6195742` to origin/main (fast-forward). The hook now type-checks every package and runs the API's end-to-end suite, one package at a time (`b1480651`, about 14 minutes a commit); the site's scripts use a Node wrapper so its type check runs on Windows.
- L8: writer P. P1: the retention preview's `count`/`bytes` are the total of everything the next runs would delete, the detached signature files included (through the port `SignatureFileExpiryPreview`, the purge's own cutoff), with an optional `signatureFiles` split the panel explains; `confirmedCount` records the total. P2: `AttachmentExpiredError` moved to the kernel (re-exported by ticketing, unchanged), a purged signature file answers 410 `ATTACHMENT_EXPIRED` to an agent of the product, an unknown or another product's file stays 404; delivery and panel keep the alt label. RED observed for both; ticketing suites and ticket attachments' e2e unchanged. The separate metric stays (no change).
