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

// ADR-0108 §5: a PLAIN body carries the link marks of its comment; a MARKDOWN one writes its links as links, and a body that is not the comment's text has none.
describe('importedBodyOf, the links of a comment', () => {
  const links = [{ start: 4, length: 3, hiddenStart: 7, hiddenLength: 25, href: 'https://a.example/guia' }];
  const body = 'Lee a*b [https://a.example/guia]';
  const png: KeptImportFile = { ...kept, sourceId: '88', filename: 'image.png', type: 'png' };

  it('hands the marks of a PLAIN body over with it', () => {
    expect(importedBodyOf(comment({ body, links, attachments: [] }), [])).toEqual({ body, bodyFormat: 'PLAIN', links });
  });

  it('writes a link part of a MARKDOWN body as a link of the subset, its text escaped, and hands no marks over', () => {
    const layout = [{ kind: 'TEXT' as const, text: 'Lee ' }, { kind: 'LINK' as const, text: 'a*b', href: 'https://a.example/guia' }, { kind: 'IMAGE' as const, sourceId: '88', alt: 'img' }];
    expect(importedBodyOf(comment({ body, links, layout, attachments: [] }), [png])).toEqual({ body: `Lee [a\\*b](https://a.example/guia)![img](attachment:${png.id})`, bodyFormat: 'MARKDOWN' });
  });

  it('hands the marks over when the MARKDOWN falls back to the PLAIN text', () => {
    const layout = [{ kind: 'TEXT' as const, text: 'Lee ' }, { kind: 'LINK' as const, text: 'a*b', href: 'https://a.example/guia' }, { kind: 'IMAGE' as const, sourceId: '88', alt: 'img' }];
    expect(importedBodyOf(comment({ body, links, layout, attachments: [] }), [])).toEqual({ body, bodyFormat: 'PLAIN', links });
  });
});

describe('ImportFiles.link (ADR-0078 §8, ADR-0109 §1)', () => {
  const TICKET = '00000000-0000-7000-8000-0000000000a1';
  const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
  const NOW = new Date('2026-11-10T12:00:00.000Z');

  const world = () => {
    const ids = new FakeIdGenerator();
    const attachments = new InMemoryAttachmentRepository();
    const scheduler = new InMemoryScheduler(ids);
    const files = { attachments, store: new InMemoryAttachmentStore(), scanner: { scan: () => Promise.resolve(ScanStatus.NOT_SCANNED) }, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES, scheduler };
    const importFiles = new ImportFiles(files, { open: () => Promise.resolve(Err(new ImportAttachmentUnavailableError())) }, new InMemoryUnitOfWork());
    const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });
    return { attachments, scheduler, importFiles, ctx };
  };

  it('links each stored file to its message at once, recording its id at the source namespaced by the help desk it came from', async () => {
    const { attachments, scheduler, importFiles, ctx } = world();

    await importFiles.link(TICKET, 'ZENDESK', [{ messageId: MESSAGE, uploaderId: IMPORTED_UPLOADER, files: [kept] }], ctx);

    expect(attachments.snapshots()).toEqual([expect.objectContaining({ id: kept.id, ticketId: TICKET, messageId: MESSAGE, state: 'LINKED', uploadedAt: NOW, externalId: 'zendesk:77' })]);
    expect(scheduler.pending().map((task) => task.type)).toEqual([EXPIRE_ATTACHMENTS_TASK]);
  });

  // ADR-0109 §1: a row without its id at the source would leave its message out of every `--resync --files` for good. The source never hands such a file over
  // (an id of Zendesk is a safe integer), so one reaching here is a bug of ours: refused before any row is written, which rolls the import of the ticket back.
  it('refuses a file whose id at the source cannot be one, storing no row of the message', async () => {
    const { attachments, importFiles, ctx } = world();
    const broken: KeptImportFile = { ...kept, id: '00000000-0000-7000-8000-0000000000f2', sourceId: 'not an id' };

    await expect(importFiles.link(TICKET, 'ZENDESK', [{ messageId: MESSAGE, uploaderId: IMPORTED_UPLOADER, files: [kept, broken] }], ctx)).rejects.toThrow('An imported file has no id at its source');
    expect(attachments.snapshots()).toEqual([]);
  });
});
