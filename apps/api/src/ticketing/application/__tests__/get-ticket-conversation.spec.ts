import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { GetTicket } from '../get-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import type { EmailDetails, StoredMessageSnapshot } from '../../domain/message.js';
import type { MessageVisibility } from '../../domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import type { AgentTicketView, AttachmentView, GetTicketQuery, TicketRead, TicketView } from '../get-ticket.js';
import { GetTicketConversation } from '../get-ticket-conversation.js';
import type { TicketConversationLimits } from '../get-ticket-conversation.js';
import type { TicketTexts } from '../ports/ticket-texts.reader.js';
import { redactionWith } from '../ticket-text.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const EMAIL = 'jane.canary@acme.example.com';
const MARK = '[mark]';
const LIMITS: TicketConversationLimits = { messages: 3, textLength: 40, attachmentNames: 2, attachmentNameLength: 12, files: 3 };

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: false };

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const at = (n: number): Date => new Date(Date.UTC(2026, 10, 25, 10, n));

const aMessage = (n: number, overrides: Partial<StoredMessageSnapshot> = {}): Message =>
  Message.fromSnapshot({ id: idOf(n), version: 0, ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body: `message ${n}`, createdAt: at(n), reply: null, attachmentIds: [], ...overrides });

const reply = (status: 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED'): StoredMessageSnapshot['reply'] =>
  ({ status, sendAt: at(0), sentAt: status === 'SENT' ? at(0) : null, failureReason: null, attempts: 0, signature: null }) as unknown as StoredMessageSnapshot['reply'];

const file = (filename: string | null): AttachmentView => ({ id: filename ?? 'gone', filename, expiredAt: filename === null ? at(0) : null, contentType: 'application/pdf', size: 1, scanStatus: 'CLEAN' });

/** The panel's agent view of the ticket over these messages, as `GetTicket` answers it (only the parts this use case reads matter). */
function viewOf(messages: readonly Message[], files: Record<string, AttachmentView[]> = {}): AgentTicketView {
  return {
    viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT, ownerTeamId: idOf(900), assigneeId: null, statusId: idOf(901), statusCategory: 'OPEN', workflowVersion: 1, priority: 'NORMAL',
    topicId: null, source: 'EMAIL', contact: { contactId: CONTACT, displayName: 'Jane', companyId: null }, createdAt: at(0), lastMessageAt: at(0), messageCount: messages.length, subject: null,
    originalSubject: null, excerpt: '', discard: null, satisfactionSurveySuppressed: false, tagIds: [], bulletinId: null, groupId: null, aliasLabel: null,
    messages: messages.map((message) => {
      const { id, visibility, author, body, bodyFormat, createdAt, reply: delivery, email } = message.toSnapshot();
      return {
        id, visibility, author, body, bodyFormat, createdAt, attachments: files[id] ?? [],
        email: email === undefined ? null : { senderAuthenticated: true, quoteStart: email.quoteStart, truncated: false, rejectedAttachments: [], signatureStart: email.signatureStart ?? null, inlineImages: [] },
        reply: delivery === null ? null : { status: delivery.status, sendAt: delivery.sendAt, sentAt: delivery.sentAt, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null, commonReplyId: null },
      };
    }),
  };
}

class FakeTickets {
  readonly asked: GetTicketQuery[] = [];
  constructor(
    private readonly answer: Result<TicketView, TicketNotFoundError>,
    private readonly thread: readonly Message[],
  ) {}
  readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> {
    this.asked.push(query);
    return Promise.resolve(this.answer.isErr() ? Err(this.answer.unwrapErr()) : Ok({ view: this.answer.unwrap(), thread: this.thread }));
  }
}

const texts: TicketTexts = {
  redactionOf: () => Promise.resolve(redactionWith([EMAIL], MARK)),
  redactionOfTickets: () => Promise.resolve(redactionWith([EMAIL], MARK)),
};

function useCase(messages: readonly Message[], options: { files?: Record<string, AttachmentView[]>; answer?: Result<TicketView, TicketNotFoundError> } = {}) {
  const tickets = new FakeTickets(options.answer ?? Ok(viewOf(messages, options.files)), messages);
  // No store of messages: the texts come from the stored messages of the same read as the timeline and its count, so they can never drift apart.
  const conversation = new GetTicketConversation({ tickets, texts, limits: LIMITS });
  return { tickets, conversation };
}

const both = (): Promise<readonly MessageVisibility[]> => Promise.resolve(['PUBLIC', 'INTERNAL']);

/**
 * ADR-0104 §5: the timeline `get_ticket_conversation` reads, on the ticketing side: the panel's own read of the ticket decides whether the agent may see it,
 * then the caller says which visibilities pass its two keys, and the use case keeps only those (never the adapter), the delivered replies only (golden rule 4).
 */
describe('GetTicketConversation', () => {
  it('answers the messages of the kinds that passed, oldest first, each with its visibility, author kind and instant', async () => {
    const { conversation } = useCase([
      aMessage(1),
      aMessage(2, { visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: 'a note' }),
      aMessage(3, { visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: idOf(77) }, body: 'a rule note' }),
    ]);

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));

    expect(view).toMatchObject({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', earlierMessages: 0 });
    expect(view.messages.map(({ visibility, authorType, at: when, text }) => ({ visibility, authorType, at: when, text }))).toEqual([
      { visibility: 'PUBLIC', authorType: 'CONTACT', at: at(1), text: 'message 1' },
      { visibility: 'INTERNAL', authorType: 'AGENT', at: at(2), text: 'a note' },
      { visibility: 'INTERNAL', authorType: 'AUTOMATION', at: at(3), text: 'a rule note' },
    ]);
  });

  it('asks which visibilities pass only after the panel let the agent read the ticket, for the ticket\'s product', async () => {
    const asked: string[] = [];
    const { tickets, conversation } = useCase([aMessage(1)]);

    await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: (productId) => (asked.push(productId), both()) });

    expect(tickets.asked).toEqual([{ actor: agent, ticketId: TICKET }]);
    expect(asked).toEqual([PRODUCT]);
  });

  it('keeps only the public messages when only the conversation passed, and only the notes when only they did', async () => {
    const thread = [aMessage(1), aMessage(2, { visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: 'a note' })];

    const publicOnly = expectOk(await useCase(thread).conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: () => Promise.resolve(['PUBLIC']) }));
    const notesOnly = expectOk(await useCase(thread).conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: () => Promise.resolve(['INTERNAL']) }));

    expect(publicOnly.messages.map((message) => message.text)).toEqual(['message 1']);
    expect(notesOnly.messages.map((message) => message.text)).toEqual(['a note']);
  });

  it('answers of the agents\' replies only those delivered: one in the undo window, being sent, failed or cancelled is not part of the conversation', async () => {
    const agentReply = (n: number, status: Parameters<typeof reply>[0]) => aMessage(n, { author: { type: 'AGENT', id: AGENT }, body: `reply ${status}`, reply: reply(status) });
    const { conversation } = useCase([agentReply(1, 'SCHEDULED'), agentReply(2, 'SENDING'), agentReply(3, 'SENT'), agentReply(4, 'FAILED'), agentReply(5, 'CANCELLED')]);

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));

    expect(view.messages.map((message) => [message.authorType, message.text])).toEqual([['AGENT', 'reply SENT']]);
  });

  it('answers an imported message by its kind alone, never the name it had at the other help desk', async () => {
    const { conversation } = useCase([aMessage(1, { author: { type: 'IMPORTED', displayName: 'Zendesk Agent Canary' } })]);

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));

    expect(view.messages[0]?.authorType).toBe('IMPORTED');
    expect(JSON.stringify(view)).not.toContain('Zendesk Agent Canary');
  });

  it('answers the most recent messages up to the cap, and how many earlier ones of the kinds included are left out, never counting a kind that did not pass', async () => {
    const thread = [1, 2, 3, 4, 5].map((n) => aMessage(n));
    const notes = [6, 7].map((n) => aMessage(n, { visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: `note ${n}`, createdAt: at(n - 6) }));
    const { conversation } = useCase([...notes, ...thread]);

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: () => Promise.resolve(['PUBLIC']) }));

    expect(view.messages.map((message) => message.text)).toEqual(['message 3', 'message 4', 'message 5']);
    expect(view.earlierMessages).toBe(2);
  });

  it('passes every text through the protections: the quote and the signature cut, the e-mail replaced, then the cap', async () => {
    const { conversation } = useCase([
      aMessage(1, {
        body: `Write to ${EMAIL} please\n\n-- \nJane\n+56 9 1234`,
        email: { messageId: 'x@y', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: `Write to ${EMAIL} please`.length + 2, inlineImages: [] },
      }),
      aMessage(2, { visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: `Called ${EMAIL} about a refund that took far too long to arrive` }),
    ]);

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));

    expect(view.messages.map(({ text, truncated }) => ({ text, truncated }))).toEqual([
      { text: `Write to ${MARK} please`, truncated: false },
      { text: `Called ${MARK} about a refund that took f`, truncated: true },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/jane\.canary|\+56 9/u);
  });

  it('names at most the cap of files per message, each cut, plain and redacted, and says how many more; an expired file has no name and is not counted', async () => {
    const { conversation } = useCase([aMessage(1)], {
      files: { [idOf(1)]: [file(`${EMAIL}.pdf`), file('a\u0000b\nc.pdf'), file('third.pdf'), file('fourth.pdf'), file(null)] },
    });

    const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));

    expect(view.messages[0]).toMatchObject({ attachmentNames: [`${MARK}.pdf`, 'a b c.pdf'], moreAttachments: 2 });
    const long = expectOk(await useCase([aMessage(1)], { files: { [idOf(1)]: [file('a-very-long-file-name.pdf')] } }).conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both }));
    expect(long.messages[0]?.attachmentNames).toEqual(['a-very-long…']);
  });

  it('lists the files of each message with id, name, type and size only when the caller says the attachments pass, up to the cap and with the same name protections', async () => {
    const files = { [idOf(1)]: [file(`${EMAIL}.pdf`), file('a\u0000b\nc.pdf'), file('a-very-long-file-name.pdf'), file('fourth.pdf'), file(null)] };
    const asked: string[] = [];
    const { conversation } = useCase([aMessage(1), aMessage(2)], { files });

    const on = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both, filesFor: (productId) => (asked.push(productId), Promise.resolve(true)) }));

    expect(asked).toEqual([PRODUCT]);
    expect(on.messages[0]?.files).toEqual([
      { id: `${EMAIL}.pdf`, name: `${MARK}.pdf`, type: 'application/pdf', size: 1 },
      { id: 'a\u0000b\nc.pdf', name: 'a b c.pdf', type: 'application/pdf', size: 1 },
      { id: 'a-very-long-file-name.pdf', name: 'a-very-long…', type: 'application/pdf', size: 1 },
    ]);
    expect(on.messages[1]?.files).toEqual([]);
    expect(on.messages[0]).toMatchObject({ attachmentNames: [`${MARK}.pdf`, 'a b c.pdf'], moreAttachments: 2 });
  });

  it('adds no files at all when the caller does not say so, or says no: the answer is the one of before ADR-0157', async () => {
    const files = { [idOf(1)]: [file('error.log')] };
    for (const filesFor of [undefined, () => Promise.resolve(false)]) {
      const { conversation } = useCase([aMessage(1)], { files });
      const view = expectOk(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: both, ...(filesFor === undefined ? {} : { filesFor }) }));
      expect(view.messages[0]).not.toHaveProperty('files');
      expect(view.messages[0]).toMatchObject({ attachmentNames: ['error.log'], moreAttachments: 0 });
    }
  });

  it('answers not found, the same as for a ticket nobody has, when no visibility passed: what failed is never told', async () => {
    const { conversation } = useCase([aMessage(1)]);

    expectErr(await conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor: () => Promise.resolve([]) }), TicketNotFoundError);
  });

  it('answers not found, without asking about visibilities, when the panel does not let the actor read the ticket, or to anyone but an agent', async () => {
    const asked: string[] = [];
    const visibilitiesFor = (productId: string) => (asked.push(productId), both());

    expectErr(await useCase([], { answer: Err(new TicketNotFoundError()) }).conversation.execute({ actor: agent, ticketId: TICKET, visibilitiesFor }), TicketNotFoundError);
    expectErr(await useCase([aMessage(1)]).conversation.execute({ actor: customer, ticketId: TICKET, visibilitiesFor }), TicketNotFoundError);
    expect(asked).toEqual([]);
  });
});

/**
 * R1 of the slice 3 review: the cut of the quote and the signature takes its positions from the stored message itself, the same source as every other
 * integration's text (`TicketTexts.messageText`), never from what the panel's view chose to show of it.
 */
describe('GetTicketConversation over the panel\'s own read', () => {
  const TEAM = '00000000-0000-7000-8000-0000000000d1';
  const STATUS = '00000000-0000-7000-8000-0000000000d2';
  const signed = 'Sigue sin funcionar\n\n-- \nJane Canary\n+56 9 1234 5678';
  const emailOf = (cuts: { quoteStart?: number | null; signatureStart?: number | null }): EmailDetails =>
    ({ messageId: 'x@y', senderAuthenticated: true, quoteStart: cuts.quoteStart ?? null, truncated: false, rejectedAttachments: [], signatureStart: cuts.signatureStart ?? null, inlineImages: [] });
  const productAgent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };

  async function overGetTicket(thread: readonly Message[]) {
    const contexts = new DefaultDomainContextFactory(new FakeClock(at(0)), new FakeIdGenerator());
    const tickets = new InMemoryTicketRepository();
    const messages = new InMemoryMessageRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('BIL', 7)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', priority: 'NORMAL', topicId: null,
          contactId: CONTACT, contact: { displayName: 'Jane', email: EMAIL, companyId: null }, firstMessageId: idOf(500), firstMessageBody: 'hello', subject: 'Help',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    for (const message of thread) expectOk(await messages.save(Message.fromSnapshot({ ...message.toSnapshot(), ticketId: opened.id })));
    const conversation = new GetTicketConversation({ tickets: new GetTicket(tickets, messages, statuses, new TicketAccessPolicy()), texts, limits: { ...LIMITS, textLength: 500 } });
    return { conversation, ticketId: opened.id };
  }

  it('cuts a customer e-mail at its stored signature and quote: the phone in the signature and the quoted history never leave', async () => {
    const body = `${signed}\n\nEl lun ${EMAIL} escribió:\n> +56 9 8765 4321`;
    const { conversation, ticketId } = await overGetTicket([aMessage(1, { body, email: emailOf({ signatureStart: signed.indexOf('-- '), quoteStart: signed.length + 2 }) })]);

    const view = expectOk(await conversation.execute({ actor: productAgent, ticketId, visibilitiesFor: both }));

    expect(view.messages.map((message) => message.text)).toEqual(['Sigue sin funcionar']);
    expect(JSON.stringify(view)).not.toMatch(/\+56|Jane Canary|jane\.canary/u);
  });

  it('cuts by the stored positions even where the panel\'s view shows no e-mail details (a message not written by the customer)', async () => {
    const reply = aMessage(1, { author: { type: 'AGENT', id: AGENT }, body: signed, email: emailOf({ signatureStart: signed.indexOf('-- ') }) });
    const { conversation, ticketId } = await overGetTicket([reply]);

    const view = expectOk(await conversation.execute({ actor: productAgent, ticketId, visibilitiesFor: both }));

    expect(view.messages.map((message) => message.text)).toEqual(['Sigue sin funcionar']);
  });

  it('cuts the whole text when a stored position cannot be trusted, never less', async () => {
    const { conversation, ticketId } = await overGetTicket([aMessage(1, { body: signed, email: emailOf({ signatureStart: -3 }) })]);

    const view = expectOk(await conversation.execute({ actor: productAgent, ticketId, visibilitiesFor: both }));

    expect(view.messages.map((message) => message.text)).toEqual(['']);
  });
});
