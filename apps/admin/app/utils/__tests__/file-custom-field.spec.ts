import { describe, expect, it } from 'vitest';
import type { Attachment } from '@tasuke/sdk';
import { categoryOfContentType, conversationFiles, fieldFilesAsAttachments, fileCountText, knownAttachments, pickableFiles } from '../file-custom-field';
import { aField } from './custom-field-fixtures';

const file = (id: string, overrides: Partial<Attachment> = {}): Attachment => ({ id, filename: `${id}.pdf`, contentType: 'application/pdf', size: 100, scanStatus: 'CLEAN', expiredAt: null, ...overrides });
const message = (author: 'CONTACT' | 'AGENT', visibility: 'PUBLIC' | 'INTERNAL', attachments: Attachment[], writtenByAgentId?: string) => ({ visibility, author: { type: author }, attachments, ...(writtenByAgentId === undefined ? {} : { writtenByAgentId }) });

describe('the category of a file by its content type (ADR-0143 §2, as a hint)', () => {
  it.each([
    ['image/png', 'IMAGE'],
    ['image/heic', 'IMAGE'],
    ['application/pdf', 'PDF'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'DOCUMENT'],
    ['text/plain', 'DOCUMENT'],
    ['text/csv', 'SPREADSHEET'],
    ['application/vnd.ms-excel', 'SPREADSHEET'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'SPREADSHEET'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PRESENTATION'],
    ['video/mp4', 'VIDEO'],
    ['message/rfc822', 'OTHER'],
    ['application/zip', 'OTHER'],
  ])('%s is %s', (contentType, category) => expect(categoryOfContentType(contentType)).toBe(category));
});

describe('the files an agent can pick for a FILE field (ADR-0143 §8)', () => {
  it('lists only the files of PUBLIC messages the customer wrote, never derived, expired, blocked or already in a field', () => {
    const files = conversationFiles([
      message('CONTACT', 'PUBLIC', [file('a'), file('b', { derived: true }), file('c', { filename: null, expiredAt: '2026-01-01T00:00:00.000Z' }), file('d', { customFieldId: 'f1' }), file('e', { scanStatus: 'INFECTED' }), file('f', { copying: true })]),
      message('CONTACT', 'INTERNAL', [file('g')]),
      message('AGENT', 'PUBLIC', [file('h')]),
    ]);
    expect(files.map((item) => item.id)).toEqual(['a']);
  });

  it('skips the PUBLIC messages an agent wrote for the customer (§8: never an agent\'s own upload)', () => {
    const files = conversationFiles([message('CONTACT', 'PUBLIC', [file('a')], 'agent-1'), message('CONTACT', 'PUBLIC', [file('b')])]);
    expect(files.map((item) => item.id)).toEqual(['b']);
  });

  it('keeps those that fit the categories of the field, any when it accepts every type, and drops those already chosen', () => {
    const files = [file('a'), file('b', { contentType: 'image/png' })];
    expect(pickableFiles(files, aField({ type: 'FILE', accepts: ['IMAGE'] }), new Set()).map((item) => item.id)).toEqual(['b']);
    expect(pickableFiles(files, aField({ type: 'FILE', accepts: [] }), new Set()).map((item) => item.id)).toEqual(['a', 'b']);
    expect(pickableFiles(files, aField({ type: 'FILE' }), new Set(['a'])).map((item) => item.id)).toEqual(['b']);
  });
});

describe('the files of a field as attachments', () => {
  it('takes the row of the agent view when it has it and builds one from the field otherwise, an expired one with no name', () => {
    const known = knownAttachments({ messages: [{ attachments: [file('a', { scanStatus: 'NOT_SCANNED' })] }], fieldAttachments: [file('b')] });
    expect([...known.keys()]).toEqual(['a', 'b']);
    const listed = fieldFilesAsAttachments(
      [
        { id: 'a', filename: 'a.pdf', size: 100, contentType: 'application/pdf', expired: false },
        { id: 'z', filename: 'z.png', size: 5, contentType: 'image/png', expired: false, copying: true },
        { id: 'y', filename: null, size: 7, contentType: 'image/png', expired: true },
      ],
      known,
    );
    expect(listed[0]).toMatchObject({ id: 'a', scanStatus: 'NOT_SCANNED' });
    expect(listed[1]).toMatchObject({ id: 'z', filename: 'z.png', copying: true, expiredAt: null });
    expect(listed[2]?.filename).toBeNull();
    expect(listed[2]?.expiredAt).not.toBeNull();
  });
});

describe('the count of files in words', () => {
  it('says one file in the singular', () => {
    const t = (key: string, params?: Record<string, string>) => `${key}:${params?.count ?? ''}`;
    expect(fileCountText(1, t)).toBe('tickets.customFields.filesOne:');
    expect(fileCountText(3, t)).toBe('tickets.customFields.filesMany:3');
  });
});
