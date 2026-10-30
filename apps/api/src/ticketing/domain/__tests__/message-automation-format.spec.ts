import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { MessageBodyFormat } from '../../../shared/kernel/message-body.js';
import { InvalidMessageMarkdownError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000f9';
const FILE = '00000000-0000-7000-8000-0000000000f1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE }, correlationId: 'corr-1' });
const note = (body: string, bodyFormat?: MessageBodyFormat) => Message.automationNote({ ticketId: TICKET, productId: PRODUCT, ruleId: RULE, body, ...(bodyFormat === undefined ? {} : { bodyFormat }) }, ctx());

/** ADR-0085 §3, ADR-0087 §6: a rule's note is internal; made from a quick reply it is markdown of the subset, written in the rule it is plain text. */
describe('the format of an automation note', () => {
  it('keeps the markdown of a quick reply, as an internal note authored by the rule', () => {
    expect(expectOk(note('**Revisar** la factura', 'MARKDOWN')).toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: RULE }, body: '**Revisar** la factura', bodyFormat: 'MARKDOWN' });
  });

  it('is plain text by default: the text of a rule is read as it is written', () => {
    expect(expectOk(note('**no** <b>')).toSnapshot()).toMatchObject({ body: '**no** <b>', bodyFormat: 'PLAIN' });
  });

  it.each([
    ['markdown outside the subset', 'Hola <b>Ana</b>', 'HTML_NOT_ALLOWED'],
    ['a reference to a file, since a rule\'s note carries none', `Mirá la [guía](attachment:${FILE})`, 'ATTACHMENT_NOT_LISTED'],
  ])('refuses %s', (_, body, reason) => {
    expect(expectErr(note(body, 'MARKDOWN'), InvalidMessageMarkdownError).reason).toBe(reason);
  });
});
