import { describe, expect, it } from 'vitest';
import { completeMailboxConnectionRequestSchema, messageEmailSchema, mailboxSchema, registerMailboxRequestSchema, updateMailboxRequestSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('mailbox contracts (ADR-0048 §2-3)', () => {
  it('registers a product mailbox or the default one, and nothing else', () => {
    expect(registerMailboxRequestSchema.safeParse({ address: 'soporte@acme.example.com', productId: PRODUCT }).success).toBe(true);
    expect(registerMailboxRequestSchema.safeParse({ address: 'contacto@acme.example.com', productId: null, aliases: ['a@acme.example.com'], plusAddressing: false }).success).toBe(true);
    expect(registerMailboxRequestSchema.safeParse({ address: 'soporte@acme.example.com' }).success).toBe(false); // the product must be said, even when it is none
    expect(registerMailboxRequestSchema.safeParse({ address: 'soporte@acme.example.com', productId: PRODUCT, refreshToken: 'x' }).success).toBe(false);
    expect(registerMailboxRequestSchema.safeParse({ address: 'soporte@acme.example.com', productId: PRODUCT, aliases: Array.from({ length: 11 }, () => 'a@b.cl') }).success).toBe(false);
  });

  it('replaces the aliases and the subaddress option together', () => {
    expect(updateMailboxRequestSchema.safeParse({ aliases: [], plusAddressing: true }).success).toBe(true);
    expect(updateMailboxRequestSchema.safeParse({ plusAddressing: true }).success).toBe(false);
  });

  it('completes a connection with the state and the code only', () => {
    expect(completeMailboxConnectionRequestSchema.safeParse({ state: 's', code: 'c' }).success).toBe(true);
    expect(completeMailboxConnectionRequestSchema.safeParse({ state: 's', code: 'c', mailboxId: PRODUCT }).success).toBe(false);
  });

  it('never declares the token of a mailbox in what it answers', () => {
    expect(Object.keys(mailboxSchema.shape)).not.toContain('refreshToken');
  });
});

describe('the e-mail details of a message (ADR-0048 §4, §6)', () => {
  it('says whether the sender was verified, where the quote starts, whether it was cut and which files were refused, with a closed set of reasons', () => {
    const details = { senderAuthenticated: false, quoteStart: 12, truncated: true, rejectedAttachments: [{ filename: 'setup.exe', size: 10, reason: 'TYPE_NOT_ALLOWED' }], signatureStart: null, inlineImages: [] };
    expect(messageEmailSchema.safeParse(details).success).toBe(true);
    expect(messageEmailSchema.safeParse({ ...details, rejectedAttachments: [{ filename: 'x', size: 1, reason: 'VIRUS' }] }).success).toBe(false);
    expect(messageEmailSchema.safeParse({ ...details, quoteStart: -1 }).success).toBe(false);
  });

  it('says where the signature starts and which attachment each inline image marker stands for (ADR-0073)', () => {
    const details = { senderAuthenticated: true, quoteStart: 40, truncated: false, rejectedAttachments: [], signatureStart: 20, inlineImages: [{ start: 25, length: 13, attachmentId: '00000000-0000-7000-8000-0000000000f2' }] };
    expect(messageEmailSchema.safeParse(details).success).toBe(true);
    expect(messageEmailSchema.safeParse({ ...details, signatureStart: null, inlineImages: [] }).success).toBe(true);
    expect(messageEmailSchema.safeParse({ ...details, signatureStart: -1 }).success).toBe(false);
    expect(messageEmailSchema.safeParse({ ...details, inlineImages: [{ start: 25, length: 0, attachmentId: '00000000-0000-7000-8000-0000000000f2' }] }).success).toBe(false);
    expect(messageEmailSchema.safeParse({ ...details, inlineImages: [{ start: 25, length: 13, attachmentId: 'logo.png' }] }).success).toBe(false);
  });
});
