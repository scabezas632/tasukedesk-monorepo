import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Attachment, ScanStatus } from '../../domain/attachment.js';
import { COMMON_REPLY_REQUESTED, MAX_COMMON_REPLY_TICKETS } from '../../domain/common-reply.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentTooLargeError,
  CommonReplyGroupNotFoundError,
  CommonReplyNotAllowedError,
  CommonReplyTicketsRefusedError,
  InvalidMessageDataError,
  InvalidMessageMarkdownError,
  TicketNotFoundError,
  TooManyAttachmentsError,
} from '../../domain/ticketing.errors.js';
import { SEND_COMMON_REPLY_TASK, commonReplyTaskKeyOf } from '../common-reply-task.js';
import type { SendCommonReplyCommand } from '../send-common-reply.js';
import { ADA, ada, agent, CommonReplyWorld, customer, ESCALATION, GRACE, grace, PRODUCT, SECRET_BODY, specialist, stranger, T0 } from './common-reply.world.js';

/** A pending PNG of `agentId` on `ticketId`, its bytes in the store: an image a browser draws inline (ADR-0049 §4). */
async function uploadImage(world: CommonReplyWorld, ticketId: string, agentId: string = ADA): Promise<string> {
  const id = world.ids.next();
  const stored = await world.store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [new Uint8Array(512).fill(3)], { contentType: 'image/png' });
  const made = Attachment.upload(
    { id, ticketId, agentId, filename: 'screen.png', type: 'png', size: stored.size, sha256: stored.sha256, scanStatus: ScanStatus.CLEAN, uploadedAt: world.clock.now() },
    world.limits,
  );
  await world.attachments.add(expectOk(made));
  return id;
}

/** ADR-0076 §3-4: sending a common reply checks the group, the tickets and the files, then records it and schedules its fan-out; it sends nothing itself. */
describe('SendCommonReply', () => {
  let world: CommonReplyWorld;
  let origin: string;
  let second: string;
  let third: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    [origin, second, third] = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(origin, second, third);
  });

  const related = (overrides: Partial<SendCommonReplyCommand> = {}): SendCommonReplyCommand => ({
    actor: ada,
    group: { kind: 'RELATED', ticketId: origin },
    ticketIds: [origin, second, third],
    body: SECRET_BODY,
    bodyFormat: 'MARKDOWN',
    ...overrides,
  });
  const send = (overrides: Partial<SendCommonReplyCommand> = {}) => world.send().execute(related(overrides));
  const writesNothing = (): void => {
    expect(world.replies.outbox).toEqual([]);
    expect(world.scheduler.tasks).toEqual([]);
  };

  it('records the request and schedules its fan-out in one unit of work, with ids only in the event and the task (golden rule 7)', async () => {
    const { commonReplyId } = expectOk(await send({ correlationId: 'corr-1' }));
    expect(world.replies.snapshotOf(commonReplyId)).toMatchObject({
      status: 'PREPARING',
      authorId: ada.type === 'AGENT' ? ada.agentId : '',
      body: SECRET_BODY,
      productId: PRODUCT,
      group: { kind: 'RELATED', ticketId: origin },
      sourceTicketId: origin,
      tickets: [origin, second, third].map((ticketId) => ({ ticketId, result: { status: 'PENDING' } })),
    });
    expect(world.scheduler.tasks.map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
      [SEND_COMMON_REPLY_TASK, { commonReplyId }, T0, commonReplyTaskKeyOf(commonReplyId)],
    ]);
    expect(world.replies.outbox.map((event) => [event.type, event.payload, event.correlationId])).toEqual([[COMMON_REPLY_REQUESTED, { commonReplyId, productId: PRODUCT, ticketCount: 3 }, 'corr-1']]);
    expect(JSON.stringify([world.replies.outbox, world.scheduler.tasks])).not.toContain('4242');
    expect(world.messages.outbox).toEqual([]); // nothing reaches a customer here (golden rule 1)
  });

  it('takes a subset of the group, a SOLVED ticket when chosen, and ids in any letter case', async () => {
    const solved = await world.ticket('SOLVED');
    await world.relate(origin, solved);
    const { commonReplyId } = expectOk(await send({ ticketIds: [second.toUpperCase(), solved] }));
    expect(world.replies.snapshotOf(commonReplyId)?.tickets.map((ticket) => ticket.ticketId)).toEqual([second, solved]);
  });

  describe('who sends (golden rule 1)', () => {
    it.each([
      ['a specialist who sees the ticket', specialist, CommonReplyNotAllowedError],
      ['an agent of another product', stranger, TicketNotFoundError],
      ['a customer', customer, CommonReplyNotAllowedError],
    ] as const)('refuses %s, writing nothing', async (_, actor, error) => {
      expectErr(await send({ actor }), error as typeof CommonReplyNotAllowedError);
      writesNothing();
    });

    it('lets another agent of the help desk send it', async () => {
      expect((await send({ actor: grace })).isOk()).toBe(true);
    });

    it('answers not found for a ticket that does not exist', async () => {
      expectErr(await send({ group: { kind: 'RELATED', ticketId: '00000000-0000-7000-8000-0000000000ff' } }), TicketNotFoundError);
    });
  });

  describe('which tickets (ADR-0076 §3)', () => {
    it('refuses a ticket outside the direct relations (no transitive closure), writing nothing', async () => {
      const ofSecond = await world.ticket();
      await world.relate(second, ofSecond);
      expect(expectErr(await send({ ticketIds: [origin, ofSecond] }), CommonReplyTicketsRefusedError).reason).toBe('NOT_IN_GROUP');
      writesNothing();
    });

    it('refuses a ticket that was unrelated since the panel listed it', async () => {
      const relation = (await world.relations.find(origin, third)).unwrap();
      await world.relations.remove(relation);
      expect(expectErr(await send(), CommonReplyTicketsRefusedError).reason).toBe('NOT_IN_GROUP');
    });

    it.each(['CLOSED', 'DISCARDED', 'TRIAGE'] as const)('refuses as a whole a chosen ticket that can never take a reply: %s', async (place) => {
      const never = await world.ticket(place);
      await world.relate(origin, never);
      const reason = expectErr(await send({ ticketIds: [origin, never] }), CommonReplyTicketsRefusedError).reason;
      expect(reason).toBe(place === 'TRIAGE' ? 'NOT_IN_GROUP' : place); // a ticket in triage has no help desk, so it is never one of the group's
      writesNothing();
    });

    it('refuses the same ticket twice, an id that is not one, and more than the cap', async () => {
      expect(expectErr(await send({ ticketIds: [origin, origin.toUpperCase()] }), CommonReplyTicketsRefusedError).reason).toBe('DUPLICATE');
      expect(expectErr(await send({ ticketIds: ['IBU-1042'] }), CommonReplyTicketsRefusedError).reason).toBe('NOT_IN_GROUP');
      expect(expectErr(await send({ ticketIds: [] }), CommonReplyTicketsRefusedError).reason).toBe('EMPTY');
      const many = [];
      for (let n = 0; n < MAX_COMMON_REPLY_TICKETS; n += 1) many.push(await world.ticket());
      await world.relate(origin, ...many);
      expect(expectErr(await send({ ticketIds: [origin, ...many] }), CommonReplyTicketsRefusedError).reason).toBe('TOO_MANY');
      expect((await send({ ticketIds: [origin, ...many.slice(1)] })).isOk()).toBe(true);
    });
  });

  describe('the group of an escalation', () => {
    beforeEach(() => {
      world.escalationGroups.groups.set(ESCALATION, { originTicketId: origin, ticketIds: [origin, second] });
    });

    it('sends to the tickets the escalation links now, the files on its origin ticket', async () => {
      const file = await world.upload(origin);
      const { commonReplyId } = expectOk(await send({ group: { kind: 'ESCALATION', escalationId: ESCALATION.toUpperCase() }, ticketIds: [origin, second], attachmentIds: [file] }));
      expect(world.replies.snapshotOf(commonReplyId)).toMatchObject({ group: { kind: 'ESCALATION', escalationId: ESCALATION }, sourceTicketId: origin, attachmentIds: [file] });
    });

    it('refuses a ticket related with the origin but not linked to the escalation', async () => {
      expect(expectErr(await send({ group: { kind: 'ESCALATION', escalationId: ESCALATION }, ticketIds: [third] }), CommonReplyTicketsRefusedError).reason).toBe('NOT_IN_GROUP');
    });

    it('answers not found for an unknown escalation and to whoever does not see its origin ticket, and refuses a specialist', async () => {
      expectErr(await send({ group: { kind: 'ESCALATION', escalationId: '00000000-0000-7000-8000-0000000000fe' } }), CommonReplyGroupNotFoundError);
      expectErr(await send({ group: { kind: 'ESCALATION', escalationId: 'not-an-id' } }), CommonReplyGroupNotFoundError);
      expectErr(await send({ actor: stranger, group: { kind: 'ESCALATION', escalationId: ESCALATION }, ticketIds: [origin] }), CommonReplyGroupNotFoundError);
      expectErr(await send({ actor: specialist, group: { kind: 'ESCALATION', escalationId: ESCALATION }, ticketIds: [origin] }), CommonReplyNotAllowedError);
    });
  });

  describe('the tickets of a product linked to a bulletin (ADR-0173 §5)', () => {
    const [BULLETIN, ANOTHER] = ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2'];
    let first: string;
    let solved: string;
    const group = (ticketId: string, bulletinId = BULLETIN) => ({ group: { kind: 'BULLETIN' as const, bulletinId, ticketId } });

    beforeEach(async () => {
      [first, solved] = [await world.ticket('OPEN', 'A', { bulletinId: BULLETIN }), await world.ticket('SOLVED', 'A', { bulletinId: BULLETIN })];
    });

    it('sends to the chosen ones, related or not, the files on the ticket it names', async () => {
      const file = await world.upload(first);
      const { commonReplyId } = expectOk(await send({ ...group(first.toUpperCase(), BULLETIN.toUpperCase()), ticketIds: [solved, first], attachmentIds: [file] }));
      expect(world.replies.snapshotOf(commonReplyId)).toMatchObject({
        group: { kind: 'BULLETIN', bulletinId: BULLETIN, ticketId: first },
        productId: PRODUCT,
        sourceTicketId: first,
        attachmentIds: [file],
        tickets: [{ ticketId: solved }, { ticketId: first }],
      });
    });

    it.each([
      ['linked to none', 'A', {}],
      ['linked to another one', 'A', { bulletinId: ANOTHER }],
      ['of another product, which answers its own', 'B', { bulletinId: BULLETIN }],
    ] as const)('refuses as a whole a ticket %s, writing nothing', async (_, product, override) => {
      const outside = await world.ticket('OPEN', product, override);
      expect(expectErr(await send({ ...group(first), ticketIds: [first, outside] }), CommonReplyTicketsRefusedError).reason).toBe('NOT_IN_GROUP');
      writesNothing();
    });

    it('refuses as a whole a linked ticket that is frozen (ADR-0191 §5)', async () => {
      const frozen = await world.ticket('OPEN', 'A', { bulletinId: BULLETIN, frozenAt: new Date(0) });
      expect(expectErr(await send({ ...group(first), ticketIds: [first, frozen] }), CommonReplyTicketsRefusedError).reason).toBe('FROZEN');
      writesNothing();
    });

    it.each(['CLOSED', 'DISCARDED'] as const)('refuses as a whole a linked ticket that can never take a reply: %s', async (place) => {
      const never = await world.ticket(place, 'A', { bulletinId: BULLETIN });
      expect(expectErr(await send({ ...group(first), ticketIds: [first, never] }), CommonReplyTicketsRefusedError).reason).toBe(place);
      writesNothing();
    });

    it.each([
      ['a specialist who sees the ticket', specialist, CommonReplyNotAllowedError],
      ['an agent of another product, who has linked tickets too', stranger, TicketNotFoundError],
      ['a customer', customer, CommonReplyNotAllowedError],
    ] as const)('refuses %s (golden rule 1), writing nothing', async (_, actor, error) => {
      await world.ticket('OPEN', 'B', { bulletinId: BULLETIN });
      expectErr(await send({ ...group(first), ticketIds: [first], actor }), error as typeof CommonReplyNotAllowedError);
      writesNothing();
    });

    it('answers that there is no such group for a ticket that is not linked to that bulletin, or an id that is not one', async () => {
      expectErr(await send({ ...group(first, ANOTHER), ticketIds: [first] }), CommonReplyGroupNotFoundError);
      expectErr(await send({ ...group(first, 'not-an-id'), ticketIds: [first] }), CommonReplyGroupNotFoundError);
      expectErr(await send({ ...group(origin), ticketIds: [origin] }), CommonReplyGroupNotFoundError);
    });
  });

  describe('the text and the files (golden rule 2, ADR-0049 §2)', () => {
    it('refuses no text and no file', async () => {
      expect(expectErr(await send({ body: '   ' }), InvalidMessageDataError).field).toBe('body');
    });

    it('takes files alone: pending uploads of the author on the origin ticket', async () => {
      const files = [await world.upload(origin), await world.upload(origin)];
      const { commonReplyId } = expectOk(await send({ body: '', attachmentIds: files }));
      const tickets = world.replies.snapshotOf(commonReplyId)?.tickets ?? [];
      expect(tickets.every((ticket) => ticket.attachmentIds.length === 2)).toBe(true);
    });

    it.each([
      ['another agent', async (w: CommonReplyWorld, ticket: string) => w.upload(ticket, { agentId: GRACE })],
      ['another ticket of the group', async (w: CommonReplyWorld, _: string, other: string) => w.upload(other)],
      ['a file the scanner holds back', async (w: CommonReplyWorld, ticket: string) => w.upload(ticket, { scanStatus: ScanStatus.PENDING })],
    ])('refuses a file of %s as not available', async (_, upload) => {
      const file = await upload(world, origin, second);
      expectErr(await send({ attachmentIds: [file] }), AttachmentNotAvailableError);
      writesNothing();
    });

    it('refuses a file that is not there, more files than a reply carries, and more bytes than it carries', async () => {
      expectErr(await send({ attachmentIds: ['00000000-0000-7000-8000-0000000000fd'] }), AttachmentNotFoundError);
      expectErr(await send({ attachmentIds: ['not-an-id'] }), AttachmentNotFoundError);
      const eleven = [];
      for (let n = 0; n < world.limits.maxFilesPerMessage + 1; n += 1) eleven.push(await world.upload(origin));
      expectErr(await send({ attachmentIds: eleven }), TooManyAttachmentsError);
      const big = [await world.upload(origin, { size: world.limits.maxOutboundMessageBytes }), await world.upload(origin, { size: 1 })];
      expectErr(await send({ attachmentIds: big }), AttachmentTooLargeError);
    });

    describe('the images of the signature count toward the total, by the rule of ReplyToCustomer (ADR-0049 §2, ADR-0087 §7)', () => {
      const LOGO = '00000000-0000-7000-8000-00000000f001';
      const UNUSED = '00000000-0000-7000-8000-00000000f002';
      const FILE_BYTES = 1024;
      const signedWith = (logoBytes: number): void => {
        world.settings.set(PRODUCT, 'Acme Billing', { signature: `{{agent.displayName}} ![Acme](attachment:${LOGO})`, signatureFiles: [{ id: LOGO, size: logoBytes }, { id: UNUSED, size: world.limits.maxOutboundMessageBytes }] });
      };
      const fileLeaving = (room: number): Promise<string> => world.upload(origin, { size: world.limits.maxOutboundMessageBytes - room });

      it('refuses at the request a reply whose files fit only without the images, with nothing written', async () => {
        signedWith(FILE_BYTES + 1);
        expectErr(await send({ attachmentIds: [await fileLeaving(FILE_BYTES)] }), AttachmentTooLargeError);
        writesNothing();
      });

      it('takes a reply that fits exactly, counting only the images the signature shows', async () => {
        signedWith(FILE_BYTES);
        expectOk(await send({ attachmentIds: [await fileLeaving(FILE_BYTES)] }));
      });

      it('never counts them for a PLAIN reply, which leaves without them', async () => {
        signedWith(FILE_BYTES + 1);
        expectOk(await send({ bodyFormat: 'PLAIN', attachmentIds: [await fileLeaving(FILE_BYTES)] }));
      });

      it('never refuses a reply without files for its signature: nothing the agent can fix', async () => {
        signedWith(world.limits.maxOutboundMessageBytes + 1);
        expectOk(await send());
      });
    });
  });

  /** ADR-0087 §1-§3: what the agent writes is markdown of the subset, checked now, before anything is written, never first when a ticket's reply is. */
  describe('the markdown of the text', () => {
    it('records a MARKDOWN body that shows an image and names a file of its own', async () => {
      const [image, file] = [await uploadImage(world, origin), await world.upload(origin)];
      const body = `**Fixed.** ![the new screen](attachment:${image})\n\nSee [the report](attachment:${file}).`;
      const { commonReplyId } = expectOk(await send({ body, attachmentIds: [image, file] }));
      expect(world.replies.snapshotOf(commonReplyId)).toMatchObject({ body, bodyFormat: 'MARKDOWN', attachmentIds: [image, file] });
    });

    it.each([
      ['outside the subset', (): string => '<b>bold</b>', 'HTML_NOT_ALLOWED'],
      ['with a remote image', (): string => '![x](https://evil.example/x.png)', 'IMAGE_SOURCE_NOT_ALLOWED'],
      ['with a reference to a file it does not carry', (): string => `[report](attachment:${second})`, 'ATTACHMENT_NOT_LISTED'],
    ] as const)('refuses a body %s with its reason, writing nothing', async (_, body, reason) => {
      expect(expectErr(await send({ body: body() }), InvalidMessageMarkdownError).reason).toBe(reason);
      writesNothing();
    });

    it('refuses an inline image of a file a browser does not draw (a PDF), writing nothing', async () => {
      const file = await world.upload(origin);
      expect(expectErr(await send({ body: `![report](attachment:${file})`, attachmentIds: [file] }), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_INLINE_IMAGE');
      writesNothing();
    });

    it('takes up to 25,000 characters of markdown, and refuses more', async () => {
      expect((await send({ body: 'a'.repeat(25_000) })).isOk()).toBe(true);
      expect(expectErr(await send({ body: 'a'.repeat(25_001) }), InvalidMessageDataError).field).toBe('body');
    });
  });

  it('takes no copy recipient: a reply goes to each ticket alone (golden rule 7)', async () => {
    const command = { ...related(), cc: ['all@acme.example.com'] } as SendCommonReplyCommand;
    const { commonReplyId } = expectOk(await world.send().execute(command));
    expect(JSON.stringify(world.replies.snapshotOf(commonReplyId))).not.toContain('all@acme');
  });

  it('is sent by an agent, never by a service or the system', async () => {
    expectErr(await send({ actor: agent(GRACE, [], []) }), TicketNotFoundError);
  });
});
