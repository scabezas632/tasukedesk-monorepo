import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { EmailAlreadyReceivedError } from '../../../domain/ticketing.errors.js';
import { Message } from '../../../domain/message.js';
import type { MessageRepository } from '../../../domain/message.repository.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

export interface MessageRepositoryWorld {
  readonly repository: MessageRepository;
  reset(): Promise<void>;
  outboxRows(): Promise<number>;
}

export const TICKET = '00000000-0000-7000-8000-0000000000a1';
export const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const CONTACT = '00000000-0000-7000-8000-0000000000cc';
export const AGENT = '00000000-0000-7000-8000-0000000000e1';

/** The suite both the in-memory and the Mongo message repository must pass (tdd-workflow, contract tests). */
export function messageRepositoryContract(make: () => Promise<MessageRepositoryWorld>): void {
  let world: MessageRepositoryWorld;
  let clock: FakeClock;
  let ctx: () => DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const customer = (body: string, ticketId = TICKET): Message => expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: CONTACT, body }, ctx()));
  const note = (body: string, ticketId = TICKET): Message => expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: AGENT, body }, ctx()));
  const reply = (body: string, ticketId = TICKET): Message =>
    expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: AGENT, body, signature: 'Ada · Acme', senderName: 'Ada · Acme', sendAt: new Date(clock.now().getTime() + 10_000) }, ctx()));
  /** Saves `message`, then each change in turn, each one on the version the store answered; answers the last state it read back. */
  const savedThrough = async (message: Message, ...changes: Array<(m: Message) => void>): Promise<Message> => {
    expectOk(await world.repository.save(message));
    let current = (await world.repository.findById(message.id)).unwrap();
    for (const change of changes) {
      change(current);
      expectOk(await world.repository.save(current));
      current = (await world.repository.findById(message.id)).unwrap();
    }
    return current;
  };

  describe('MessageRepository contract', () => {
    it('persists and reloads every field, the body included, with the version', async () => {
      const message = customer('Hola,\n\n  necesito ayuda 😀');
      expectOk(await world.repository.save(message));
      const [reloaded] = await world.repository.findByTicket(TICKET);
      expect(reloaded?.toSnapshot()).toEqual({ ...message.toSnapshot(), version: 1 });
    });

    it('persists and reloads the agent who signed a requester message of an internal request (ADR-0110 §5)', async () => {
      const signed = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'Es la oficina de Santiago', writtenByAgentId: AGENT }, ctx()));
      const plain = customer('Sin firma');
      for (const message of [signed, plain]) expectOk(await world.repository.save(message));
      const reloaded = await world.repository.findByTicket(TICKET);
      expect(reloaded.map((m) => [m.id, m.writtenByAgentId])).toEqual([
        [signed.id, AGENT],
        [plain.id, undefined],
      ]);
      expect(reloaded[0]?.toSnapshot()).toEqual({ ...signed.toSnapshot(), version: 1 });
    });

    it('persists and reloads the files of a note and of a reply, in their order (ADR-0049)', async () => {
      const files = ['00000000-0000-7000-8000-0000000000f2', '00000000-0000-7000-8000-0000000000f1'];
      const withFiles = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: '', attachmentIds: files }, ctx()));
      const replyWithFile = expectOk(
        Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'See attached', signature: null, senderName: 'Ada', sendAt: clock.now(), attachmentIds: [files[1] as string] }, ctx()),
      );
      for (const message of [withFiles, replyWithFile]) expectOk(await world.repository.save(message));
      expect((await world.repository.findById(withFiles.id)).unwrap().toSnapshot()).toEqual({ ...withFiles.toSnapshot(), version: 1 });
      expect((await world.repository.findById(replyWithFile.id)).unwrap().attachmentIds).toEqual([files[1]]);
    });

    it('persists and reloads the format of the body of a note and of a reply (ADR-0087 §1)', async () => {
      const markdownNote = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: '**ojo** con esto', bodyFormat: 'MARKDOWN' }, ctx()));
      const markdownReply = expectOk(
        Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: '## Hola', bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ada', sendAt: clock.now() }, ctx()),
      );
      const plain = customer('**tal cual**');
      for (const message of [markdownNote, markdownReply, plain]) expectOk(await world.repository.save(message));
      expect((await world.repository.findById(markdownNote.id)).unwrap().toSnapshot()).toEqual({ ...markdownNote.toSnapshot(), version: 1 });
      expect((await world.repository.findById(markdownReply.id)).unwrap().bodyFormat).toBe('MARKDOWN');
      expect((await world.repository.findById(plain.id)).unwrap().bodyFormat).toBe('PLAIN');
    });

    // ADR-0078 §2, §4, §7: what a new pass of the import compares (the source comment) and what threads a customer's answer (the notifications' Message-IDs).
    it('persists and reloads an imported message with its author name, its source comment and the Message-IDs sent with it', async () => {
      const imported = expectOk(
        Message.import(
          {
            ticketId: TICKET,
            visibility: 'PUBLIC',
            author: { type: 'IMPORTED', displayName: 'Ada (Zendesk)' },
            body: 'Answered there',
            createdAt: new Date('2025-03-02T09:30:00.000Z'),
            externalId: 'zendesk:901',
            knownMessageIds: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'],
          },
          ctx(),
        ),
      );
      const bare = expectOk(Message.import({ ticketId: TICKET, visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: 'A note there', createdAt: new Date('2025-03-02T10:00:00.000Z') }, ctx()));
      for (const message of [imported, bare]) expectOk(await world.repository.save(message));
      expect((await world.repository.findById(imported.id)).unwrap().toSnapshot()).toEqual({ ...imported.toSnapshot(), version: 1 });
      expect((await world.repository.findById(bare.id)).unwrap().toSnapshot()).toEqual({ ...bare.toSnapshot(), version: 1 });
      expect((await world.repository.findByTicket(TICKET)).map((message) => message.externalId)).toEqual(['zendesk:901', undefined]);
    });

    // ADR-0095 §4: a message copied into the ticket a move opened says which message of which ticket it copies; one written here says nothing.
    it('persists and reloads a copied message with the message and the ticket it was copied from', async () => {
      const source = note('Customer is on the legacy plan', OTHER_TICKET);
      const copy = expectOk(Message.copyOf(source, { ticketId: TICKET }, ctx()));
      expectOk(await world.repository.save(copy));
      const reloaded = (await world.repository.findById(copy.id)).unwrap();
      expect(reloaded.toSnapshot()).toEqual({ ...copy.toSnapshot(), version: 1 });
      expect(reloaded.copiedFrom).toEqual({ ticketId: OTHER_TICKET, messageId: source.id });
      expectOk(await world.repository.save(source));
      expect((await world.repository.findById(source.id)).unwrap().toSnapshot()).not.toHaveProperty('copiedFrom');
    });

    it('answers the messages of a ticket in the order they were written, whatever the order they were saved in', async () => {
      const first = customer('first');
      clock.advance({ seconds: 10 });
      const second = note('second');
      clock.advance({ seconds: 10 });
      const third = customer('third');
      for (const message of [third, first, second]) expectOk(await world.repository.save(message));
      expect((await world.repository.findByTicket(TICKET)).map((m) => m.toSnapshot().body)).toEqual(['first', 'second', 'third']);
    });

    it('breaks a tie of instants by id, so the order is the same on every read', async () => {
      const [a, b, c] = [customer('a'), customer('b'), customer('c')]; // all at the same instant
      for (const message of [c, a, b]) expectOk(await world.repository.save(message));
      const expected = [a, b, c].map((m) => m.id).sort();
      expect((await world.repository.findByTicket(TICKET)).map((m) => m.id)).toEqual(expected);
    });

    it('answers only the messages of that ticket, and nothing for a ticket without any or a value that is not an id', async () => {
      expectOk(await world.repository.save(customer('mine')));
      expectOk(await world.repository.save(customer('theirs', OTHER_TICKET)));
      expect((await world.repository.findByTicket(TICKET)).map((m) => m.toSnapshot().body)).toEqual(['mine']);
      expect(await world.repository.findByTicket('00000000-0000-7000-8000-0000000000ff')).toEqual([]);
      expect(await world.repository.findByTicket('not-a-uuid')).toEqual([]);
    });

    // Golden rule 2: what the customer reads is asked for as PUBLIC, and the store never hands the INTERNAL ones over for it.
    it('narrows to one visibility at the query: the customer view asks for PUBLIC and gets no internal note', async () => {
      expectOk(await world.repository.save(customer('visible')));
      clock.advance({ seconds: 1 });
      expectOk(await world.repository.save(note('internal only')));
      expect((await world.repository.findByTicket(TICKET, { visibility: 'PUBLIC' })).map((m) => m.toSnapshot().body)).toEqual(['visible']);
      expect((await world.repository.findByTicket(TICKET, { visibility: 'INTERNAL' })).map((m) => m.toSnapshot().body)).toEqual(['internal only']);
      expect(await world.repository.findByTicket(TICKET)).toHaveLength(2);
    });

    it('finds a ticket whatever the letter case of its id', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await world.repository.save(customer('x', id)));
      expect(await world.repository.findByTicket(id.toUpperCase())).toHaveLength(1);
    });

    // ADR-0035 section 5: an agent splits ONE message out of a thread, which is named by its id.
    describe('findById (one message, named by its id)', () => {
      it('finds a message of either visibility with everything it has: the author, the body and the ticket it belongs to', async () => {
        const [mine, internal] = [customer('visible'), note('internal only')];
        for (const message of [mine, internal]) expectOk(await world.repository.save(message));
        expect((await world.repository.findById(mine.id)).unwrap().toSnapshot()).toEqual({ ...mine.toSnapshot(), version: 1 });
        expect((await world.repository.findById(internal.id)).unwrap().toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, ticketId: TICKET });
      });

      it('finds it whatever the letter case of its id, and answers None for an unknown message and for a value that is not an id, without asking the store', async () => {
        const message = Message.fromSnapshot({ ...customer('x').toSnapshot(), id: '00000000-0000-7000-8000-0000000000ab' });
        expectOk(await world.repository.save(message));
        expect((await world.repository.findById(message.id.toUpperCase())).unwrap().id).toBe(message.id);
        expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.repository.findById('not-a-uuid')).isNone()).toBe(true);
      });
    });

    // A store keeps an id as the value it is, not as the text it was written in: a message whose ticket id was spelled in capitals (a
    // snapshot that was not built by a factory) is found by every spelling of that ticket, and hands the canonical one back.
    it('finds a message stored with another spelling of its ticket id, and hands the id back in canonical text', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      const message = customer('shouted', id);
      expectOk(await world.repository.save(Message.fromSnapshot({ ...message.toSnapshot(), ticketId: id.toUpperCase() })));
      for (const spelling of [id, id.toUpperCase()]) {
        const [found] = await world.repository.findByTicket(spelling);
        expect(found?.toSnapshot().ticketId, spelling).toBe(id);
      }
    });

    // ADR-0024: a ticket that ever had a public answer from an agent, in any delivery state, is not spam.
    describe('hasPublicAgentMessage (a ticket that an agent answered in public)', () => {
      const agentPublic = (ticketId = TICKET): Message => reply('We looked into it', ticketId);

      it('is true when an agent wrote a public message on the ticket, whatever came after it', async () => {
        expectOk(await world.repository.save(agentPublic()));
        expectOk(await world.repository.save(customer('thanks')));
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(true);
      });

      it('is false when there is nothing, only what the customer wrote, or only internal notes: an agent talking to the team is not an answer', async () => {
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(false);
        expectOk(await world.repository.save(customer('hello')));
        expectOk(await world.repository.save(note('internal')));
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(false);
      });

      // ADR-0078 §4: a public comment of an agent of the source help desk who matched nobody here is an answer too: the ticket was answered there.
      it('is true for a public message imported from an agent who matched nobody here, and false for an imported internal one', async () => {
        const importedBy = (visibility: string): Message =>
          expectOk(Message.import({ ticketId: TICKET, visibility, author: { type: 'IMPORTED', displayName: 'Ada (Zendesk)' }, body: 'Answered there', createdAt: new Date('2025-03-02T09:30:00.000Z') }, ctx()));
        expectOk(await world.repository.save(importedBy('INTERNAL')));
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(false);
        expectOk(await world.repository.save(importedBy('PUBLIC')));
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(true);
      });

      it('is about that ticket only, whatever the spelling of its id, and false for a value that is not an id', async () => {
        const id = '00000000-0000-7000-8000-0000000000ab';
        expectOk(await world.repository.save(agentPublic(id)));
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(false);
        expect(await world.repository.hasPublicAgentMessage(id.toUpperCase())).toBe(true);
        expect(await world.repository.hasPublicAgentMessage('not-a-uuid')).toBe(false);
      });
    });

    describe('replies to the customer (ADR-0008, ADR-0048 §9)', () => {
      it('persists and reloads a reply with its delivery, its signature and its sender name', async () => {
        const message = reply('Refunded, see you');
        expectOk(await world.repository.save(message));
        expect((await world.repository.findById(message.id)).unwrap().toSnapshot()).toEqual({ ...message.toSnapshot(), version: 1 });
      });

      it('persists the mark «Esperar respuesta del cliente» of a reply (ADR-0058 §3)', async () => {
        const marked = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'We asked the team', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), awaitCustomerReply: true }, ctx()));
        expectOk(await world.repository.save(marked));
        expect((await world.repository.findById(marked.id)).unwrap().awaitsCustomerReply).toBe(true);
        expect((await world.repository.findById(marked.id)).unwrap().toSnapshot()).toEqual({ ...marked.toSnapshot(), version: 1 });
      });

      // ADR-0141 §3, §5: the copy changes of a reply (addresses: under `pii`) and its «Incluir la conversación» mark; a reply stored before them has none.
      it('persists the copy changes and the conversation mark of a reply (ADR-0141 §3, §5), and a reply without them reads as none', async () => {
        const changed = expectOk(
          Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Adding the vendor', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), copyChange: { add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] }, includeConversation: true }, ctx()),
        );
        expectOk(await world.repository.save(changed));
        const loaded = (await world.repository.findById(changed.id)).unwrap();
        expect(loaded.copyChange).toEqual({ add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] });
        expect(loaded.includesConversation).toBe(true);
        expect(loaded.toSnapshot()).toEqual({ ...changed.toSnapshot(), version: 1 });
        const plain = reply('no copy change');
        expectOk(await world.repository.save(plain));
        const plainLoaded = (await world.repository.findById(plain.id)).unwrap();
        expect(plainLoaded.copyChange).toEqual({ add: [], remove: [] });
        expect(plainLoaded.includesConversation).toBe(false);
        expect(plainLoaded.toSnapshot()).toEqual({ ...plain.toSnapshot(), version: 1 });
      });

      it('persists the request of a reply that asks for the missing fields (ADR-0145 §8), and takes it away when its e-mail left without the link', async () => {
        const asking = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'We miss two details', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), requestMissingFields: true }, ctx()));
        expectOk(await world.repository.save(asking));
        const loaded = (await world.repository.findById(asking.id)).unwrap();
        expect(loaded.fieldRequestId).toBe(asking.fieldRequestId);
        expect(loaded.toSnapshot()).toEqual({ ...asking.toSnapshot(), version: 1 });
        expectOk(loaded.startSending());
        expectOk(loaded.markDelivered(ctx(), { withoutFieldRequest: true }));
        expectOk(await world.repository.save(loaded));
        expect((await world.repository.findById(asking.id)).unwrap().fieldRequestId).toBeUndefined();
      });

      it('persists the copy a delivered e-mail reply left with (ADR-0141 §3), an empty one included', async () => {
        for (const cc of [['boss@acme.example.com', 'vendor@supplier.example.com'], []]) {
          const scheduled = reply('sent with a copy');
          expectOk(await world.repository.save(scheduled));
          const sent = (await world.repository.findById(scheduled.id)).unwrap();
          expectOk(sent.startSending());
          expectOk(sent.markDelivered(ctx(), { cc }));
          expectOk(await world.repository.save(sent));
          const loaded = (await world.repository.findById(sent.id)).unwrap();
          expect(loaded.deliveredCopy).toEqual(cc);
          expect(loaded.toSnapshot()).toEqual({ ...sent.toSnapshot(), version: 2 });
        }
      });

      it('persists the common reply that holds a reply, and until when (ADR-0076 §5)', async () => {
        const heldBy = { commonReplyId: '00000000-0000-7000-8000-0000000000fd', until: new Date(clock.now().getTime() + 3_600_000) };
        const held = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'The outage is over', signature: null, senderName: 'Ada · Acme', sendAt: heldBy.until, heldBy }, ctx()));
        expectOk(await world.repository.save(held));
        const loaded = (await world.repository.findById(held.id)).unwrap();
        expect(loaded.heldBy).toEqual(heldBy);
        expect(loaded.toSnapshot()).toEqual({ ...held.toSnapshot(), version: 1 });
        const plain = reply('not held');
        expectOk(await world.repository.save(plain));
        expect((await world.repository.findById(plain.id)).unwrap().heldBy).toBeUndefined();
      });

      it('keeps every move of the delivery, each on the version it was loaded with', async () => {
        const sent = await savedThrough(
          reply('x'),
          (m) => expectOk(m.startSending()),
          (m) => expectOk(m.markDelivered(ctx())),
          (m) => expect(m.takeDeliveryEffects(ctx())).toBe(true),
        );
        expect(sent.toSnapshot()).toMatchObject({ version: 4, reply: { status: 'SENT', sentAt: clock.now(), failureReason: null, effectsAppliedAt: clock.now() } });
        expect(sent.takeDeliveryEffects(ctx())).toBe(false); // once per reply, also after a reload

        const resent = await savedThrough(
          reply('y'),
          (m) => expectOk(m.startSending()),
          (m) => expectOk(m.markFailed('RECIPIENT_REJECTED', ctx())),
          (m) => expectOk(m.resend(ctx())),
        );
        expect(resent.toSnapshot()).toMatchObject({ version: 4, reply: { status: 'SCHEDULED', failureReason: null, sendNumber: 2 } }); // ADR-0061 §3: the second send
      });

      it('keeps the delay and the bounce of a SENT reply, with its code and the effects it applied (ADR-0061 §4-5)', async () => {
        const delayedAt = new Date('2026-06-01T15:00:00.000Z');
        const delayed = await savedThrough(
          reply('z'),
          (m) => expectOk(m.startSending()),
          (m) => expectOk(m.markDelivered(ctx())),
          (m) => expect(m.takeDeliveryEffects(ctx())).toBe(true),
          (m) => expect(m.noteDeliveryDelayed(delayedAt, 1)).toEqual({ applied: true }),
        );
        expect(delayed.toSnapshot()).toMatchObject({ version: 5, reply: { status: 'SENT', deliveryDelayedAt: delayedAt, bounceCode: null } });

        expect(delayed.bounce({ code: 'MAILBOX_FULL', sendNumber: 1, contactId: CONTACT }, ctx())).toEqual({ applied: true });
        expectOk(await world.repository.save(delayed));
        const bounced = (await world.repository.findById(delayed.id)).unwrap();
        expect(bounced.toSnapshot()).toMatchObject({ version: 6, reply: { status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'MAILBOX_FULL', deliveryDelayedAt: delayedAt, effectsAppliedAt: clock.now() } });
      });

      it('lets exactly one of a cancel and a send of the same scheduled reply win: they race on one conditional update', async () => {
        const message = reply('race');
        expectOk(await world.repository.save(message));
        const toCancel = (await world.repository.findById(message.id)).unwrap();
        const toSend = (await world.repository.findById(message.id)).unwrap();
        expectOk(toCancel.cancelDelivery(AGENT, ctx()));
        expectOk(toSend.startSending());

        const [cancelled, sending] = await Promise.all([world.repository.save(toCancel), world.repository.save(toSend)]);

        expect([cancelled.isOk(), sending.isOk()].filter(Boolean)).toHaveLength(1);
        const loser = cancelled.isOk() ? sending : cancelled;
        expectErr(loser, ConcurrencyError);
        const stored = (await world.repository.findById(message.id)).unwrap();
        expect(stored.deliveryStatus).toBe(cancelled.isOk() ? 'CANCELLED' : 'SENDING');
      });

      it('hands the customer only their own messages and the replies that were SENT, never a note nor a reply that has not left (golden rules 2 and 4)', async () => {
        const asked = customer('help');
        const internal = note('internal');
        const scheduled = reply('scheduled');
        const cancelled = await savedThrough(reply('cancelled'), (m) => expectOk(m.cancelDelivery(AGENT, ctx())));
        const failed = await savedThrough(
          reply('failed'),
          (m) => expectOk(m.startSending()),
          (m) => expectOk(m.markFailed('MESSAGE_REJECTED', ctx())),
        );
        const sending = await savedThrough(reply('sending'), (m) => expectOk(m.startSending()));
        const sent = await savedThrough(
          reply('sent'),
          (m) => expectOk(m.startSending()),
          (m) => expectOk(m.markDelivered(ctx())),
        );
        for (const message of [asked, internal, scheduled]) expectOk(await world.repository.save(message));
        void [cancelled, failed, sending];

        const visible = await world.repository.findCustomerVisibleByTicket(TICKET.toUpperCase());

        expect(visible.map((m) => m.id).sort()).toEqual([asked.id, sent.id].sort());
        expect(await world.repository.findCustomerVisibleByTicket('not-an-id')).toEqual([]);
      });
    });

    it('records the event of the message with it, once', async () => {
      expectOk(await world.repository.save(customer('x')));
      expect(await world.outboxRows()).toBe(1); // customer-message-added
      expectOk(await world.repository.save(note('y')));
      expect(await world.outboxRows()).toBe(2); // + internal-note-added
    });

    it('returns Err(ConcurrencyError) for a message that is saved a second time, writing no second event', async () => {
      const message = customer('once');
      expectOk(await world.repository.save(message));
      const rows = await world.outboxRows();
      expectErr(await world.repository.save(Message.fromSnapshot({ ...message.toSnapshot(), version: 0 })), ConcurrencyError); // a second creation of the same id
      expect(await world.repository.findByTicket(TICKET)).toHaveLength(1);
      expect(await world.outboxRows()).toBe(rows);
    });
  });

  describe('MessageRepository isolation between tenants (ADR-0030)', () => {
    it('never reads a message of another tenant, by id or in the thread of its ticket', async () => {
      // The shape `ReplyToCustomer` will store (see hasPublicAgentMessage above): a public message of an agent.
      const message = Message.fromSnapshot({ id: ctx().nextId(), version: 0, ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'AGENT', id: AGENT }, body: 'We looked into it', createdAt: clock.now(), reply: null, attachmentIds: [] });
      expectOk(await world.repository.save(message));
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(message.id)).isNone()).toBe(true);
        expect(await world.repository.findByTicket(TICKET)).toEqual([]);
        expect(await world.repository.hasPublicAgentMessage(TICKET)).toBe(false);
      });
      expect(await world.repository.findByTicket(TICKET)).toHaveLength(1);
    });
  });

  describe('messages received by e-mail (ADR-0048 §4, ADR-0034 §1)', () => {
    const emailed = (messageId: string, ticketId = TICKET): Message =>
      expectOk(
        Message.customerMessage(
          { ticketId, productId: PRODUCT, contactId: CONTACT, body: 'Hello\n> quoted', email: { messageId, senderAuthenticated: false, quoteStart: 6, truncated: true, rejectedAttachments: [{ filename: 'virus.exe', size: 10, reason: 'TYPE_NOT_ALLOWED' }] } },
          contextOfCurrentTenant(ctx()),
        ),
      );

    it('keeps where the signature starts and the inline images with their files (ADR-0073)', async () => {
      const LOGO = '00000000-0000-7000-8000-0000000000f2';
      const body = 'Hola\n-- \nJane\n[image: Logo]';
      const signed = expectOk(
        Message.customerMessage(
          { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body, attachmentIds: [LOGO], email: { messageId: 'signed@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: 5, inlineImages: [{ start: 14, length: 13, attachmentId: LOGO }] } },
          contextOfCurrentTenant(ctx()),
        ),
      );
      expectOk(await world.repository.saveReceived(signed));
      expect((await world.repository.findById(signed.id)).unwrap().toSnapshot().email).toMatchObject({ signatureStart: 5, inlineImages: [{ start: 14, length: 13, attachmentId: LOGO }] });
    });

    it('keeps the messages an e-mail quotes (ADR-0167), and nothing for one that quotes none', async () => {
      const body = 'Hola\nEl lun, Ana escribió:\n> uno';
      const quotedMessages = [{ start: 5, length: body.length - 5, textStart: 27, depth: 1, author: { start: 13, length: 3 }, date: null }];
      const quoting = expectOk(
        Message.customerMessage(
          { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body, email: { messageId: 'quoting@mail.example.org', senderAuthenticated: true, quoteStart: 5, truncated: false, rejectedAttachments: [], quotedMessages, forwardsQuoted: true } },
          contextOfCurrentTenant(ctx()),
        ),
      );
      const plain = emailed('plain@mail.example.org');
      for (const message of [quoting, plain]) expectOk(await world.repository.saveReceived(message));
      expect((await world.repository.findById(quoting.id)).unwrap().toSnapshot().email).toMatchObject({ quotedMessages, forwardsQuoted: true });
      const none = (await world.repository.findById(plain.id)).unwrap().toSnapshot().email;
      expect(none).not.toHaveProperty('quotedMessages');
      expect(none).not.toHaveProperty('forwardsQuoted');
    });

    it('keeps the e-mail details and finds the message by its Message-ID, the first of several in the order asked', async () => {
      const first = emailed('a@mail.example.org');
      const second = emailed('b@mail.example.org', OTHER_TICKET);
      expectOk(await world.repository.saveReceived(first));
      expectOk(await world.repository.saveReceived(second));
      expect((await world.repository.findById(first.id)).unwrap().toSnapshot().email).toEqual(first.toSnapshot().email);
      expect((await world.repository.findByEmailMessageId(['zzz@x', 'b@mail.example.org', 'a@mail.example.org'])).unwrap().id).toBe(second.id);
      expect((await world.repository.findByEmailMessageId(['A@mail.example.org'])).isNone()).toBe(true); // the id is compared exactly
      expect((await world.repository.findByEmailMessageId([])).isNone()).toBe(true);
    });

    // ADR-0078 §7: a customer who answers an old notification of the other help desk names one of the Message-IDs imported with the message.
    it('finds an imported message by any Message-ID imported with it, the first match in the order asked, exactly and in the organization only', async () => {
      const first = emailed('a@mail.example.org');
      expectOk(await world.repository.saveReceived(first));
      const imported = expectOk(
        Message.import(
          { ticketId: OTHER_TICKET, visibility: 'PUBLIC', author: { type: 'IMPORTED', displayName: 'Ada (Zendesk)' }, body: 'Answered there', createdAt: new Date('2025-03-02T09:30:00.000Z'), externalId: 'zendesk:901', knownMessageIds: ['zd-1@acme.zendesk.com', 'zd-2@acme.zendesk.com'] },
          ctx(),
        ),
      );
      expectOk(await world.repository.save(imported));
      expect((await world.repository.findByEmailMessageId(['zzz@x', 'zd-2@acme.zendesk.com'])).unwrap().id).toBe(imported.id);
      expect((await world.repository.findByEmailMessageId(['zd-1@acme.zendesk.com', 'a@mail.example.org'])).unwrap().id).toBe(imported.id);
      expect((await world.repository.findByEmailMessageId(['a@mail.example.org', 'zd-1@acme.zendesk.com'])).unwrap().id).toBe(first.id);
      expect((await world.repository.findByEmailMessageId(['<zd-1@acme.zendesk.com>', 'ZD-1@acme.zendesk.com'])).isNone()).toBe(true); // stored without brackets, compared exactly
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findByEmailMessageId(['zd-1@acme.zendesk.com'])).isNone()).toBe(true);
      });
    });

    it('refuses a second message with the same Message-ID in the organization, on any ticket, and writes nothing for it', async () => {
      expectOk(await world.repository.saveReceived(emailed('dup@mail.example.org')));
      const rows = await world.outboxRows();
      expectErr(await world.repository.saveReceived(emailed('dup@mail.example.org', OTHER_TICKET)), EmailAlreadyReceivedError);
      expect(await world.outboxRows()).toBe(rows);
      expect(await world.repository.findByTicket(OTHER_TICKET)).toEqual([]);
      await inTenant(OTHER_TENANT_ID, async () => {
        expectOk(await world.repository.saveReceived(emailed('dup@mail.example.org'))); // another organization is another mailbox
        expect((await world.repository.findByEmailMessageId(['a-missing@x'])).isNone()).toBe(true);
      });
    });
  });
}

export { describe };
