import { describe, expect, it } from 'vitest';
import type { ParsedEmail } from '../ports/inbound-email-parser.js';
import { cleanEmailSubject, ignoreReasonOf, numbersInReferences, organizationalDomain, plusNumbersOf, routeOf, senderAuthenticated, truncatedBody } from '../inbound-rules.js';

const parsed = (overrides: Partial<ParsedEmail> = {}): ParsedEmail => ({
  messageId: 'a@example.org', inReplyTo: [], references: [], from: { address: 'jane@example.org', name: 'Jane' }, to: [], cc: [], subject: 'Hola', autoSubmitted: null, precedence: null,
  deliveryReport: false, authenticationResults: [], text: 'Hi', html: null, quoteStart: null, attachments: [], ...overrides,
});

describe('the filter of automatic mail (ADR-0024 §1, ADR-0048 §2, §5)', () => {
  it.each<[string, Partial<ParsedEmail>, boolean, string | undefined]>([
    ['a human message', {}, false, undefined],
    ['Auto-Submitted: no', { autoSubmitted: 'no' }, false, undefined],
    ['Auto-Submitted: auto-replied', { autoSubmitted: 'auto-replied' }, false, 'AUTO_SUBMITTED'],
    ['Auto-Submitted: AUTO-GENERATED', { autoSubmitted: 'AUTO-GENERATED' }, false, 'AUTO_SUBMITTED'],
    ['Precedence: bulk', { precedence: 'bulk' }, false, 'PRECEDENCE_BULK'],
    ['Precedence: List', { precedence: 'List' }, false, 'PRECEDENCE_BULK'],
    ['Precedence: junk', { precedence: 'junk' }, false, 'PRECEDENCE_BULK'],
    ['Precedence: first-class', { precedence: 'first-class' }, false, undefined],
    ['a delivery status notification', { deliveryReport: true }, false, 'DELIVERY_STATUS'],
    ['Gmail\'s spam verdict', {}, true, 'SPAM_VERDICT'],
  ])('%s → %s', (_, overrides, spam, reason) => {
    expect(ignoreReasonOf(parsed(overrides), { spam })).toBe(reason);
  });
});

describe('the authentication of the sender (ADR-0048 §4: SPF or DKIM aligned with From, by mx.google.com)', () => {
  it.each<[string, string[], string, boolean]>([
    ['DKIM of the From domain', ['mx.google.com; dkim=pass header.i=@example.org header.s=s1 header.b=x; spf=fail'], 'jane@example.org', true],
    ['DKIM of a subdomain (relaxed alignment)', ['mx.google.com; dkim=pass header.d=mail.example.org'], 'jane@example.org', true],
    ['SPF of the From domain', ['mx.google.com;\r\n       spf=pass (google.com: domain of jane@example.org designates 1.2.3.4) smtp.mailfrom=jane@example.org'], 'jane@example.org', true],
    ['SPF of a bounce domain of the same organization', ['mx.google.com; spf=pass smtp.mailfrom=bounces@em.example.org'], 'jane@example.org', true],
    ['SPF that passes for another domain', ['mx.google.com; spf=pass smtp.mailfrom=bounce@sendgrid.example.net'], 'jane@example.org', false],
    ['DKIM of another domain', ['mx.google.com; dkim=pass header.d=sendgrid.example.net'], 'jane@example.org', false],
    ['nothing that passed', ['mx.google.com; dkim=fail header.d=example.org; spf=softfail smtp.mailfrom=example.org'], 'jane@example.org', false],
    ['a pass written by somebody else than Google', ['evil.example; dkim=pass header.d=example.org', 'mx.google.com; dkim=none'], 'jane@example.org', false],
    ['Google\'s verdict below a forged one', ['mx.google.com; dkim=pass header.d=example.org', 'mx.google.com; dkim=fail header.d=example.org'], 'jane@example.org', true],
    ['no header', [], 'jane@example.org', false],
    ['a co.uk domain aligned with its own organization only', ['mx.google.com; dkim=pass header.d=other.co.uk'], 'jane@shop.co.uk', false],
  ])('%s', (_, headers, from, expected) => {
    expect(senderAuthenticated(headers, from)).toBe(expected);
  });

  it('reads the organizational domain of a name (relaxed alignment, without a public suffix list)', () => {
    expect(organizationalDomain('mail.example.org')).toBe('example.org');
    expect(organizationalDomain('shop.co.uk')).toBe('shop.co.uk');
    expect(organizationalDomain('a.b.empresa.com.ar')).toBe('empresa.com.ar');
    expect(organizationalDomain('Example.ORG')).toBe('example.org');
  });
});

describe('the product of an e-mail (ADR-0048 §3, P8)', () => {
  const mailboxes = [
    { mailboxId: 'm-ibu', productId: 'p-ibu', addresses: ['soporte@ibu.example.com', 'ayuda@ibu.example.com'] },
    { mailboxId: 'm-alf', productId: 'p-alf', addresses: ['soporte@alf.example.com'] },
    { mailboxId: 'm-def', productId: null, addresses: ['contacto@acme.example.com'] },
  ];

  it.each<[string, string[], string, string | null]>([
    ['the mailbox of one product named', ['Soporte+IBU-1@ibu.example.com'], 'm-def', 'p-ibu'],
    ['an alias of it', ['ayuda@ibu.example.com', 'jane@example.org'], 'm-alf', 'p-ibu'],
    ['a product mailbox and the default one', ['soporte@ibu.example.com', 'contacto@acme.example.com'], 'm-ibu', 'p-ibu'],
    ['mailboxes of two products: ambiguous, triage', ['soporte@ibu.example.com', 'soporte@alf.example.com'], 'm-ibu', null],
    ['no mailbox named (Bcc, a forward): the mailbox it arrived in', ['list@example.org'], 'm-alf', 'p-alf'],
    ['only the default mailbox: triage', ['contacto@acme.example.com'], 'm-ibu', null],
  ])('%s', (_, recipients, arrivedIn, productId) => {
    expect(routeOf(recipients, mailboxes, arrivedIn)).toBe(productId);
  });
});

describe('where the ticket number travels (ADR-0048 §4, §8)', () => {
  it('reads it from our Message-IDs at a mailbox domain, never from another domain', () => {
    expect(numbersInReferences(['IBU-1042.0199aa@acme.example.com', 'CAF00@mail.gmail.com', 'ALF-7.x@evil.example.net', 'tri-5.abc@acme.example.com'], ['acme.example.com'])).toEqual(['IBU-1042', 'TRI-5']);
  });

  it('reads it from a subaddress of a mailbox the e-mail was sent to', () => {
    expect(plusNumbersOf(['soporte+IBU-1042@acme.example.com', 'soporte+nonsense@acme.example.com', 'jane+ALF-1@example.org'], ['soporte@acme.example.com'])).toEqual(['IBU-1042']);
  });
});

describe('the content of an inbound e-mail (ADR-0048 §6)', () => {
  it.each([
    ['Re: Mi pedido', 'Mi pedido'],
    ['RE: Fwd: FW: Mi pedido', 'Mi pedido'],
    ['Rv: Enc: Res: AW: Mi pedido', 'Mi pedido'],
    ['[IBU-1042] Re: Mi pedido', 'Mi pedido'],
    ['Re:', null],
    ['   ', null],
  ])('cleans the subject %j', (raw, expected) => {
    expect(cleanEmailSubject(raw)).toBe(expected);
  });

  it('keeps a body under 20,000 characters as it is', () => {
    expect(truncatedBody('Hello')).toEqual({ body: 'Hello', truncated: false });
  });

  it('cuts a longer one at 20,000 characters, never in the middle of a character, with a mark, and hands the whole text over', () => {
    const long = `${'a'.repeat(19_999)}😀${'b'.repeat(100)}`;
    const cut = truncatedBody(long);
    expect(cut.truncated).toBe(true);
    expect(cut.body.length).toBeLessThanOrEqual(20_000);
    expect(cut.body).toContain('[…]');
    expect(cut.body).not.toMatch(/\uD83D$/);
  });
});
