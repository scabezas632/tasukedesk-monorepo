import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Message } from '../../domain/message.js';
import { openingOriginOf } from '../system-notice-guards.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const FIRST = '00000000-0000-7000-8000-0000000000d8';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-15T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const details = (messageId: string, senderAuthenticated: boolean) => ({ messageId, senderAuthenticated, quoteStart: null, truncated: false, rejectedAttachments: [] });

describe('the e-mail a notice checks (ADR-0053 §4.7) with an agent\'s e-mail stored as a delivered reply (ADR-0150 §2)', () => {
  it('stays the e-mail that opened the ticket: a SENT reply of an agent is not taken for it, but its Message-ID is part of the thread', async () => {
    const messages = new InMemoryMessageRepository();
    const opening = expectOk(Message.openingMessage({ id: FIRST, ticketId: TICKET, contactId: JANE, body: 'Help', email: details('opening@mail.example.org', false) }, ctx()));
    const reply = expectOk(Message.agentEmailReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Done', email: details('agent@mail.example.org', true), senderName: 'Ada', deliveredCc: [] }, ctx()));
    expectOk(await messages.saveReceived(opening));
    expectOk(await messages.saveReceived(reply));

    const origin = await openingOriginOf({ messages, conversations: new InMemoryEmailConversationRepository() }, TICKET);

    expect(origin.email?.messageId).toBe('opening@mail.example.org');
    expect(origin.senderAuthenticated).toBe(false);
    expect([...origin.thread].sort()).toEqual(['agent@mail.example.org', 'opening@mail.example.org']);
  });
});
