import { beforeEach, describe, expect, it } from 'vitest';
import {
  ada,
  ADA,
  BOB,
  bob,
  CUSTOMER_BODY,
  DESCRIPTION,
  internalRequestWorld,
  outsider,
  SAM,
  sam,
  TI,
  TI_CLOSED,
  TI_SOLVED,
  TI_DRAFT,
  TI_NOTE,
  TI_REPLY,
  TI_WAITING,
} from '../../../../test/support/internal-request-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { GetTicketDependencyOrigin } from '../get-ticket-dependency-origin.js';
import { ListTicketDependencies, MAX_DEPENDENCY_MESSAGES } from '../list-ticket-dependencies.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { Message } from '../../domain/message.js';
import { freezeTicket, FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

describe('ListTicketDependencies (ADR-0110 §4, §5: what the origin ticket shows of the tickets it depends on)', () => {
  let w: Awaited<ReturnType<typeof internalRequestWorld>>;
  let list: ListTicketDependencies;

  beforeEach(async () => {
    w = await internalRequestWorld();
    const productNameOf = async (productId: string): Promise<string> => (await w.products.replySettingsFor(productId)).map((p) => p.productName).unwrapOr('');
    list = new ListTicketDependencies({ tickets: w.tickets, messages: w.messages, attachments: w.attachments, dependencies: w.dependencies, access: new TicketAccessPolicy(), agents: w.agents, productNameOf });
  });

  it('shows each dependency with its state, the live interlocutor and the public conversation only, to a reader of the origin with no role in the other product', async () => {
    await w.moveTo(w.dependentId, TI_WAITING, StatusCategory.WAITING_CUSTOMER);
    const { items } = expectOk(await list.execute({ actor: ada, ticketId: w.originId.toUpperCase() }));
    expect(items).toEqual([
      expect.objectContaining({
        ticketId: w.dependentId,
        number: 'TI-7',
        productId: TI,
        productName: 'TI',
        subject: 'VPN down',
        statusId: TI_WAITING,
        statusCategory: 'WAITING_CUSTOMER',
        discarded: false,
        openedBy: ADA,
        resolvedAt: null,
        interlocutor: { agentId: ADA, displayName: 'Ada Lovelace' },
        canReply: true,
        earlierMessagesOmitted: false,
      }),
    ]);
    expect(items[0]?.messages.map((m) => [m.author, m.body])).toEqual([
      [{ kind: 'REQUESTER', agentId: ADA, displayName: 'Ada Lovelace' }, DESCRIPTION],
      [{ kind: 'PRODUCT', agentId: BOB, displayName: 'Bob Builder' }, TI_REPLY],
    ]);
    // Golden rule 2: TI's internal note never reaches the other side, nor a reply that was never sent; and nothing of the origin's customer.
    const written = JSON.stringify(items);
    for (const secret of [TI_NOTE, TI_DRAFT, CUSTOMER_BODY, 'Jane']) expect(written, secret).not.toContain(secret);
  });

  it('leaves out the copies of the origin the request took (ADR-0125 §1): that conversation is already in the origin, so only what is written in the request shows', async () => {
    const [question] = await w.messages.findByTicket(w.originId);
    const copy = expectOk(Message.copyOf(question as Message, { ticketId: w.dependentId }, w.contexts.create({ actor: ada })));
    expectOk(await w.messages.save(copy));
    const [item] = expectOk(await list.execute({ actor: ada, ticketId: w.originId })).items;
    expect(item?.messages.map((m) => m.body)).toEqual([DESCRIPTION, TI_REPLY]);
    expect(item?.earlierMessagesOmitted).toBe(false);
    expect(JSON.stringify(item)).not.toContain(CUSTOMER_BODY);
  });

  // ADR-0191 §5: a request keeps what the customer said too, so it says nothing while the data of either ticket are frozen.
  it.each(['originId', 'dependentId'] as const)('says nothing of the conversation while the data of the %s are frozen, except to the privacy officer', async (frozen) => {
    await freezeTicket(w.tickets, w[frozen]);
    const [item] = expectOk(await list.execute({ actor: ada, ticketId: w.originId })).items;
    expect(item).toMatchObject({ number: 'TI-7', subject: null, messages: [], earlierMessagesOmitted: false, frozenAt: FROZEN_AT, contentWithheld: true });
    const [read] = expectOk(await list.execute({ actor: officer(ada), ticketId: w.originId })).items;
    expect(read).toMatchObject({ subject: 'VPN down', frozenAt: FROZEN_AT });
    expect(read?.messages.map((m) => m.body)).toEqual([DESCRIPTION, TI_REPLY]);
    expect(read).not.toHaveProperty('contentWithheld');
  });

  it('lists the files of the public conversation as its requester reads them: none of a note, an unsent reply, a derived file or one held by the scanner', async () => {
    const shown = await w.fileOn(w.dependentId, (ids) => w.tiReply(`See the screenshot ![screen](attachment:${ids[0] ?? ''})`, ids, true, 'MARKDOWN'), { filename: 'vpn-error.png' });
    const noted = await w.fileOn(w.dependentId, (ids) => w.tiNote('Canary note with a file', ids), { filename: 'canary-note.png' });
    const unsent = await w.fileOn(w.dependentId, (ids) => w.tiReply('Canary unsent reply', ids, false), { filename: 'canary-unsent.png' });
    const derived = await w.fileOn(w.dependentId, (ids) => w.tiReply('With the original', ids), { filename: 'canary-original.html', derived: true });
    const held = await w.fileOn(w.dependentId, (ids) => w.tiReply('Being scanned', ids), { filename: 'canary-held.png', scanStatus: 'PENDING' });
    const [item] = expectOk(await list.execute({ actor: ada, ticketId: w.originId })).items;
    const withFiles = item?.messages.find((m) => m.id === shown.message.id);
    expect(withFiles?.attachments).toEqual([{ id: shown.attachmentId, filename: 'vpn-error.png', expiredAt: null, contentType: 'image/png', size: 8, scanStatus: 'CLEAN' }]);
    expect(item?.messages.find((m) => m.id === derived.message.id)?.attachments).toEqual([]);
    expect(item?.messages.find((m) => m.id === held.message.id)?.attachments).toEqual([]);
    expect(item?.messages.find((m) => m.body === DESCRIPTION)?.attachments).toEqual([]);
    const written = JSON.stringify(item);
    for (const hidden of [noted.attachmentId, unsent.attachmentId, derived.attachmentId, held.attachmentId, 'canary-']) expect(written, hidden).not.toContain(hidden);
  });

  it.each([
    ['the opener while the origin is unassigned', ada, null, true],
    ['a supervisor who reads the origin, while the opener is the interlocutor', sam, null, false],
    ['the assignee of the origin', sam, SAM, true],
    ['the opener once the origin is assigned to somebody else', ada, SAM, false],
  ])('computes the interlocutor live: %s → canReply %s', async (_, actor, assignee, canReply) => {
    if (assignee !== null) await w.assignOrigin(assignee);
    const [item] = expectOk(await list.execute({ actor, ticketId: w.originId })).items;
    expect(item?.interlocutor.agentId).toBe(assignee ?? ADA);
    expect(item?.canReply).toBe(canReply);
  });

  it.each([
    ['an agent of the other product who does not read the origin', bob],
    ['an agent with no role', outsider],
  ])('answers "not found" to %s', async (_, actor) => {
    expectErr(await list.execute({ actor, ticketId: w.originId }), TicketNotFoundError);
  });

  it('answers "not found" for a value that is not an id, and an empty list for a ticket without dependencies', async () => {
    expectErr(await list.execute({ actor: ada, ticketId: 'not-an-id' }), TicketNotFoundError);
    expect(expectOk(await list.execute({ actor: bob, ticketId: w.dependentId })).items).toEqual([]); // TI's ticket depends on nothing
  });

  it('shows a resolved dependency with the status it is in', async () => {
    await w.moveTo(w.dependentId, TI_CLOSED, StatusCategory.CLOSED);
    const [item] = expectOk(await list.execute({ actor: ada, ticketId: w.originId })).items;
    expect([item?.statusId, item?.statusCategory]).toEqual([TI_CLOSED, 'CLOSED']);
  });

  it('keeps only the latest messages of a long conversation and says older ones were left out', async () => {
    const ctx = w.contexts.create({ actor: ada });
    for (let n = 0; n < MAX_DEPENDENCY_MESSAGES; n += 1) {
      w.clock.advance({ seconds: 1 });
      expectOk(await w.messages.save(expectOk(Message.customerMessage({ ticketId: w.dependentId, productId: TI, contactId: '00000000-0000-7000-8000-0000000000ca', body: `Message ${n}`, writtenByAgentId: ADA }, ctx))));
    }
    const [item] = expectOk(await list.execute({ actor: ada, ticketId: w.originId })).items;
    expect(item?.messages).toHaveLength(MAX_DEPENDENCY_MESSAGES);
    expect(item?.earlierMessagesOmitted).toBe(true);
    expect(item?.messages.at(-1)?.body).toBe(`Message ${MAX_DEPENDENCY_MESSAGES - 1}`);
    expect(item?.messages.map((m) => m.body)).not.toContain(DESCRIPTION);
  });
});

describe('GetTicketDependencyOrigin (ADR-0110 §4: the dependent ticket says it was born from another one)', () => {
  let w: Awaited<ReturnType<typeof internalRequestWorld>>;
  let origin: GetTicketDependencyOrigin;

  beforeEach(async () => {
    w = await internalRequestWorld();
    const productNameOf = async (productId: string): Promise<string> => (await w.products.replySettingsFor(productId)).map((p) => p.productName).unwrapOr('');
    origin = new GetTicketDependencyOrigin({ tickets: w.tickets, dependencies: w.dependencies, access: new TicketAccessPolicy(), agents: w.agents, productNameOf });
  });

  it('tells TI the number and product of the origin and the interlocutor, and nothing of the origin ticket it does not read', async () => {
    const found = expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId }));
    expect(found).toEqual({ origin: { number: 'IMP-214', productId: '00000000-0000-7000-8000-0000000000aa', productName: 'Implementaciones', ended: null, interlocutor: { agentId: ADA, displayName: 'Ada Lovelace' }, ticket: null } });
    expect(JSON.stringify(found)).not.toContain(w.originId);
  });

  it('adds the origin ticket for whoever also reads it', async () => {
    const both = { ...bob, memberships: [...(bob.type === 'AGENT' ? bob.memberships : []), { productId: '00000000-0000-7000-8000-0000000000aa', role: 'SUPERVISOR' as const }] };
    const found = expectOk(await origin.execute({ actor: both, ticketId: w.dependentId }));
    expect(found.origin?.ticket).toEqual({ ticketId: w.originId, subject: 'Canary subject of the customer', statusId: '00000000-0000-7000-8000-0000000000c1', statusCategory: 'NEW', discarded: false });
  });

  // ADR-0191 §5
  it('does not say the subject of an origin whose data are frozen, except to the privacy officer', async () => {
    const both: ActorRef = { ...bob, memberships: [...(bob.type === 'AGENT' ? bob.memberships : []), { productId: '00000000-0000-7000-8000-0000000000aa', role: 'SUPERVISOR' as const }] } as ActorRef;
    await freezeTicket(w.tickets, w.originId);
    const readBy = async (actor: ActorRef) => expectOk(await origin.execute({ actor, ticketId: w.dependentId })).origin?.ticket;
    expect(await readBy(both)).toMatchObject({ ticketId: w.originId, subject: null, frozenAt: FROZEN_AT, contentWithheld: true });
    expect(await readBy(officer(both))).toMatchObject({ subject: 'Canary subject of the customer', frozenAt: FROZEN_AT });
  });

  it('answers no origin for a ticket no internal request opened, and "not found" to whoever does not read the ticket', async () => {
    expect(expectOk(await origin.execute({ actor: ada, ticketId: w.originId }))).toEqual({ origin: null });
    expectErr(await origin.execute({ actor: ada, ticketId: w.dependentId }), TicketNotFoundError); // Ada has no role in TI
    expectErr(await origin.execute({ actor: outsider, ticketId: w.dependentId }), TicketNotFoundError);
  });

  describe('how the origin ticket ended (ADR-0154 §2)', () => {
    it('says nothing ended while the origin ticket is open, to a reader of the dependent ticket only', async () => {
      expect(expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId })).origin?.ended).toBeNull();
      await w.moveTo(w.originId, TI_SOLVED, StatusCategory.OPEN); // an open category is not an end
      expect(expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId })).origin?.ended).toBeNull();
    });

    it.each([
      ['SOLVED', StatusCategory.SOLVED],
      ['CLOSED', StatusCategory.CLOSED],
    ] as const)('says it ended %s, since it entered that status, to a reader who cannot read the origin ticket, with nothing else of it', async (state, category) => {
      await w.moveTo(w.originId, TI_SOLVED, category);
      const at = (await w.tickets.findById(w.originId)).unwrap().toSnapshot().statusChangedAt; // the instant it entered the status
      const found = expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId }));
      expect(found.origin?.ended).toEqual({ state, at });
      expect(found.origin?.ticket).toBeNull();
      expect(JSON.stringify(found)).not.toContain(w.originId);
    });

    it('says it was discarded, since its discard, and goes back to nothing when the origin ticket is open again', async () => {
      w.clock.advance({ minutes: 5 });
      const originTicket = (await w.tickets.findById(w.originId)).unwrap();
      expectOk(originTicket.discard('SPAM', w.contexts.create({ actor: ada })));
      expectOk(await w.tickets.save(originTicket));
      expect(expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId })).origin?.ended).toEqual({ state: 'DISCARDED', at: w.clock.now() });
      const restored = (await w.tickets.findById(w.originId)).unwrap();
      expectOk(await w.tickets.save(Ticket.fromSnapshot({ ...restored.toSnapshot(), state: { type: 'PRODUCT', statusId: '00000000-0000-7000-8000-0000000000c1', statusCategory: 'NEW', workflowVersion: 1 } })));
      expect(expectOk(await origin.execute({ actor: bob, ticketId: w.dependentId })).origin?.ended).toBeNull();
    });
  });
});
