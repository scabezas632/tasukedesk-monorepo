import { describe, expect, it } from 'vitest';
import { ScanStatus } from '../../domain/attachment.js';
import { importedBodyOf } from '../import-files.js';
import type { KeptImportFile } from '../import-files.js';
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
