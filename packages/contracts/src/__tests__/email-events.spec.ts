import { describe, expect, it } from 'vitest';
import { emailEventSchemas } from '../index.js';

const MAILBOX = '00000000-0000-7000-8000-0000000000aa';
const PRODUCT = '00000000-0000-7000-8000-0000000000bb';

const valid = {
  'email.mailbox-registered': { mailboxId: MAILBOX, productId: PRODUCT },
  'email.mailbox-updated': { mailboxId: MAILBOX, productId: PRODUCT, fields: ['aliases'] },
  'email.mailbox-connected': { mailboxId: MAILBOX, productId: PRODUCT },
  'email.mailbox-disconnected': { mailboxId: MAILBOX, productId: PRODUCT, reason: 'REVOKED' },
} as const;

describe('emailEventSchemas (outbox payload contracts, ADR-0021, ADR-0048)', () => {
  it('declares exactly the events the e-mail channel records', () => {
    expect(Object.keys(emailEventSchemas).sort()).toEqual(Object.keys(valid).sort());
  });

  it.each(Object.entries(valid))('accepts a well-formed %s', (type, payload) => {
    expect(emailEventSchemas[type as keyof typeof emailEventSchemas].safeParse(payload).success).toBe(true);
  });

  it('accepts the default mailbox, which has no product', () => {
    expect(emailEventSchemas['email.mailbox-registered'].safeParse({ mailboxId: MAILBOX, productId: null }).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): the address of the mailbox or its token refuse the event instead of reaching the audit trail.
  it.each(Object.entries(valid))('refuses a %s that carries an address', (type, payload) => {
    expect(emailEventSchemas[type as keyof typeof emailEventSchemas].safeParse({ ...payload, address: 'soporte@acme.example.com' }).success).toBe(false);
  });

  it.each([
    ['a field that is not one', 'email.mailbox-updated', { mailboxId: MAILBOX, productId: PRODUCT, fields: ['refreshToken'] }],
    ['no field', 'email.mailbox-updated', { mailboxId: MAILBOX, productId: PRODUCT, fields: [] }],
    ['a reason that is not one', 'email.mailbox-disconnected', { mailboxId: MAILBOX, productId: PRODUCT, reason: 'invalid_grant' }],
  ])('refuses %s', (_, type, payload) => {
    expect(emailEventSchemas[type as keyof typeof emailEventSchemas].safeParse(payload).success).toBe(false);
  });
});
