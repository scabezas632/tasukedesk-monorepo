import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err } from '../../../shared/kernel/result.js';
import { AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { EXPIRE_ATTACHMENTS_TASK } from '../attachment-expiry.js';
import { IMPORTED_UPLOADER, ImportFiles, importedBodyOf } from '../import-files.js';
import type { KeptImportFile } from '../import-files.js';
import { ImportAttachmentUnavailableError } from '../ports/import-attachment.source.js';
import type { ImportedCommentRecord } from '../ports/ticket-import.source.js';
import { NO_TEXT } from '../receive-email.js';

const comment = (override: Partial<ImportedCommentRecord> = {}): ImportedCommentRecord => ({
  sourceId: '1',
  public: true,
  author: { kind: 'END_USER', email: 'jane@acme.example.com', name: 'Jane Doe' },
  body: '',
  createdAt: new Date('2025-03-01T10:00:00.000Z'),
  notificationMessageIds: [],
  attachments: [{ sourceId: '77', fileName: 'invoice.pdf', contentType: 'application/pdf', size: 8 }],
  ...override,
});

const kept: KeptImportFile = { sourceId: '77', id: '00000000-0000-7000-8000-0000000000f1', filename: 'invoice.pdf', type: 'pdf', size: 8, sha256: 'a'.repeat(64), scanStatus: ScanStatus.NOT_SCANNED };

// ADR-0049 §7, ADR-0106 §3: a comment with files and no text reads as an empty PLAIN body while a file goes with its message, whether stored now or carried
// from an earlier import; only a message left with no file at all says it has no text.
describe('importedBodyOf', () => {
  it.each([
    ['a file stored now', '', [kept], 0],
    ['a file the message carries already (a re-sync)', '', [], 1],
    ['every file refused and none carried', NO_TEXT, [], 0],
  ] as const)('gives an empty comment with %s the body %j', (_, body, files, carried) => {
    expect(importedBodyOf(comment(), files, carried)).toEqual({ body, bodyFormat: 'PLAIN' });
  });

  it('keeps the text of a comment that has some, whatever files go with it', () => {
    expect(importedBodyOf(comment({ body: 'See the invoice' }), [], 0)).toEqual({ body: 'See the invoice', bodyFormat: 'PLAIN' });
  });
});

describe('ImportFiles.link (ADR-0078 §8, ADR-0109 §1)', () => {
  const TICKET = '00000000-0000-7000-8000-0000000000a1';
  const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
  const NOW = new Date('2026-11-10T12:00:00.000Z');

  it('links each stored file to its message at once, recording its id at the source namespaced by the help desk it came from', async () => {
    const ids = new FakeIdGenerator();
    const attachments = new InMemoryAttachmentRepository();
    const scheduler = new InMemoryScheduler(ids);
    const files = { attachments, store: new InMemoryAttachmentStore(), scanner: { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) }, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, scheduler };
    const importFiles = new ImportFiles(files, { open: () => Promise.resolve(Err(new ImportAttachmentUnavailableError())) }, new InMemoryUnitOfWork());
    const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });

    await importFiles.link(TICKET, 'ZENDESK', [{ messageId: MESSAGE, uploaderId: IMPORTED_UPLOADER, files: [kept] }], ctx);

    expect(attachments.snapshots()).toEqual([expect.objectContaining({ id: kept.id, ticketId: TICKET, messageId: MESSAGE, state: 'LINKED', uploadedAt: NOW, externalId: 'zendesk:77' })]);
    expect(scheduler.pending().map((task) => task.type)).toEqual([EXPIRE_ATTACHMENTS_TASK]);
  });
});
