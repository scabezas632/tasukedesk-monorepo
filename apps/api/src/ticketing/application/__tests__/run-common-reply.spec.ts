import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { CommonReply } from '../../domain/common-reply.js';
import { Ticket } from '../../domain/ticket.js';
import {
  AttachmentNotAvailableError,
  MailboxReadOnlyError,
  ReplyNotAllowedError,
  ReplySettingsUnavailableError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../../domain/ticketing.errors.js';
import { DELIVER_REPLY_TASK, deliveryKeyOf } from '../reply-delivery-task.js';
import type { ReplyToCustomer, ReplyToCustomerError } from '../reply-to-customer.js';
import { COMMON_REPLY_HOLD_MS, NOT_PROCESSED, RunCommonReply } from '../run-common-reply.js';
import { ada, ADA, CLOSED, CommonReplyWorld, SECRET_BODY, T0, PRODUCT } from './common-reply.world.js';

const at = (ms: number): Date => new Date(T0.getTime() + ms);

/** A pending PNG of the author on `ticketId`, its bytes in the store: an image a browser draws inline (ADR-0049 §4). */
async function uploadImage(world: CommonReplyWorld, ticketId: string): Promise<string> {
  const id = world.ids.next();
  const stored = await world.store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [new Uint8Array(512).fill(3)], { contentType: 'image/png' });
  const made = Attachment.upload(
    { id, ticketId, agentId: ADA, filename: 'screen.png', type: 'png', size: stored.size, sha256: stored.sha256, scanStatus: ScanStatus.CLEAN, uploadedAt: world.clock.now() },
    world.limits,
  );
  await world.attachments.add(expectOk(made));
  return id;
}

/** ADR-0076 §4-5 and the decision of 2026-10-21: one reply per ticket through ReplyToCustomer, all held, then released together at one instant. */
describe('RunCommonReply (the fan-out of a common reply)', () => {
  let world: CommonReplyWorld;
  let tickets: string[];
  let file: string;
  let commonReplyId: string;

  beforeEach(async () => {
    world = new CommonReplyWorld();
    tickets = [await world.ticket(), await world.ticket(), await world.ticket()];
    await world.relate(tickets[0] as string, ...tickets.slice(1));
    file = await world.upload(tickets[0] as string);
    ({ commonReplyId } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN', attachmentIds: [file] })));
    world.scheduler.tasks.length = 0;
  });

  const record = () => world.replies.snapshotOf(commonReplyId);

  it('leaves out, saying why, a ticket whose reply no longer fits because the signature grew after the request', async () => {
    const LOGO = '00000000-0000-7000-8000-00000000f001';
    // Two files at the total, each within the limit of one file: a copy checks that limit first, and would skip for another reason.
    const files = [await world.upload(tickets[0] as string, { size: world.limits.maxFileBytes }), await world.upload(tickets[0] as string, { size: world.limits.maxOutboundMessageBytes - world.limits.maxFileBytes })];
    const { commonReplyId: id } = expectOk(await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: SECRET_BODY, bodyFormat: 'MARKDOWN', attachmentIds: files }));
    world.settings.set(PRODUCT, 'Acme Billing', { signature: `![Acme](attachment:${LOGO})`, signatureFiles: [{ id: LOGO, size: 1024 }] });

    await world.run().execute({ tenantId: TEST_TENANT_ID, commonReplyId: id, closing: false });

    expect(world.replies.snapshotOf(id)?.tickets.map((ticket) => ticket.result)).toEqual(tickets.map(() => ({ status: 'SKIPPED', code: 'ATTACHMENT_TOO_LARGE' })));
  });
  const run = (runner: RunCommonReply = world.run(), closing = false) => runner.execute({ tenantId: TEST_TENANT_ID, commonReplyId, closing });
  const repliesOf = async (ticketId: string) => (await world.messages.findByTicket(ticketId)).filter((message) => message.deliveryStatus !== undefined);
  const deliveries = () => world.scheduler.pending().filter((task) => task.type === DELIVER_REPLY_TASK);
  /** ReplyToCustomer that lets a second pass on the clock per reply (preparing takes time) and can look at the world while it works. */
  const slow = (during?: (index: number) => void | Promise<void>): Pick<ReplyToCustomer, 'execute'> => {
    const inner = world.replyToCustomer();
    let index = 0;
    return {
      execute: async (command) => {
        await during?.(index);
        index += 1;
        world.clock.advance({ seconds: 1 });
        return inner.execute(command);
      },
    };
  };

  it('writes one reply per ticket through ReplyToCustomer, as the author, each to its own ticket, with the text and the common reply as correlation', async () => {
    await run();
    for (const ticketId of tickets) {
      const [reply, ...more] = await repliesOf(ticketId);
      expect(more).toEqual([]);
      expect(reply?.toSnapshot()).toMatchObject({ ticketId, visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: SECRET_BODY });
    }
    expect(world.messages.outbox.filter((event) => event.type === 'ticketing.reply-scheduled').map((event) => [event.payload['ticketId'], event.correlationId])).toEqual(
      tickets.map((ticketId) => [ticketId, commonReplyId]),
    );
  });

  it('signs every reply as one written on its ticket: its own ticket number (ADR-0048 §8)', async () => {
    await run();
    const numbers = await Promise.all(tickets.map(async (ticketId) => (await world.tickets.findById(ticketId)).unwrap().number));
    const signatures = await Promise.all(tickets.map(async (ticketId) => (await repliesOf(ticketId))[0]?.toSnapshot().reply?.signature));
    expect(signatures).toEqual(numbers.map((number) => `Ada Lovelace\nSoporte Acme · Acme Billing · ${number}`));
  });

  it('holds every reply until all are written, then releases them to leave together at the end of preparation plus the product window', async () => {
    const seen: Date[][] = [];
    await run(world.run(slow(() => void seen.push(deliveries().map((task) => task.runAt)))));
    // while preparing, the replies written so far are due only at their hold: none can leave before the others
    expect(seen).toEqual([[], [at(COMMON_REPLY_HOLD_MS)], [at(COMMON_REPLY_HOLD_MS), at(1000 + COMMON_REPLY_HOLD_MS)]]);
    const sendAt = at(3000 + 10_000); // three replies took a second each, then the 10 s window of the product
    expect(record()).toMatchObject({ status: 'RELEASED', sendAt, releasedAt: at(3000) });
    expect(deliveries().map((task) => task.runAt)).toEqual([sendAt, sendAt, sendAt]);
    for (const ticketId of tickets) expect((await repliesOf(ticketId))[0]?.toSnapshot().reply).toMatchObject({ status: 'SCHEDULED', sendAt });
    expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'PREPARED', 'PREPARED']);
  });

  it('copies the files to each ticket as its own upload, linked to that ticket reply, and keeps the bytes', async () => {
    await run();
    for (const [index, ticketId] of tickets.entries()) {
      const copyId = record()?.tickets[index]?.attachmentIds[0] as string;
      const [reply] = await repliesOf(ticketId);
      expect(reply?.attachmentIds).toEqual([copyId]);
      const copy = (await world.attachments.findById(copyId)).unwrap().toSnapshot();
      expect(copy).toMatchObject({ ticketId, uploadedBy: ADA, state: AttachmentState.LINKED, messageId: reply?.id, filename: 'status-report.pdf' });
      expect(world.store.has({ tenantId: TEST_TENANT_ID, attachmentId: copyId })).toBe(true);
    }
    expect((await world.attachments.findById(file)).unwrap().toSnapshot().state).toBe(AttachmentState.PENDING); // the upload itself is cleaned up after a day
    expect(world.scheduler.pending().some((task) => task.type === 'ticketing.purge-pending-attachments')).toBe(true);
  });

  it('skips, with the code of the refusal, a ticket that can no longer take a reply, and goes on with the others', async () => {
    const closed = (await world.tickets.findById(tickets[1] as string)).unwrap();
    expectOk(await world.tickets.save(Ticket.fromSnapshot({ ...closed.toSnapshot(), state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: StatusCategory.CLOSED, workflowVersion: 1 } })));
    await run();
    expect(record()?.tickets.map((ticket) => ticket.result)).toEqual([
      { status: 'PREPARED', messageId: expect.any(String) },
      { status: 'SKIPPED', code: 'TICKET_NOT_MODIFIABLE' },
      { status: 'PREPARED', messageId: expect.any(String) },
    ]);
    expect(await repliesOf(tickets[1] as string)).toEqual([]);
    expect(record()?.status).toBe('RELEASED');
  });

  it.each([
    ['left the help desk', (w: CommonReplyWorld) => w.actors.actors.set(ADA, { ...ada, teamIds: [] } as typeof ada), 'TICKET_NOT_FOUND'],
    ['was deactivated', (w: CommonReplyWorld) => w.actors.actors.delete(ADA), 'REPLY_NOT_ALLOWED'],
  ])('skips every ticket when the author %s since (golden rule 9), and releases nothing', async (_, change, code) => {
    change(world);
    await run();
    expect(record()?.tickets.map((ticket) => ticket.result)).toEqual(tickets.map(() => ({ status: 'SKIPPED', code })));
    expect(world.messages.outbox).toEqual([]);
    expect(record()?.status).toBe('RELEASED');
  });

  describe('tells a refusal of the ticket from a fault (a fault is retried, never a permanent skip)', () => {
    const refusing = (error: ReplyToCustomerError): Pick<ReplyToCustomer, 'execute'> => {
      const inner = world.replyToCustomer();
      return { execute: (command) => (command.ticketId === tickets[1] ? Promise.resolve(Err(error)) : inner.execute(command)) };
    };

    it.each([
      ['the reply settings of the product are unavailable', new ReplySettingsUnavailableError()],
      ['a lost race on the reply', new ConcurrencyError('Message', 'x')],
    ])('rethrows when %s, and leaves the ticket pending for the next run', async (_, error) => {
      await expect(run(world.run(refusing(error)))).rejects.toBe(error);
      expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'PENDING', 'PENDING']);
      expect(record()?.status).toBe('PREPARING');
    });

    it.each([
      ['the ticket is gone', new TicketNotFoundError(), 'TICKET_NOT_FOUND'],
      ['the author may not reply', new ReplyNotAllowedError(), 'REPLY_NOT_ALLOWED'],
      ['the mailbox is read-only', new MailboxReadOnlyError(), 'MAILBOX_READ_ONLY'],
      ['the ticket cannot take a reply', new TicketNotModifiableError('CLOSED'), 'TICKET_NOT_MODIFIABLE'],
      ['a file is not available', new AttachmentNotAvailableError(), 'ATTACHMENT_NOT_AVAILABLE'],
    ])('skips the ticket for good when %s, and goes on with the others', async (_, error, code) => {
      await run(world.run(refusing(error)));
      expect(record()?.tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'PREPARED', messageId: expect.any(String) },
        { status: 'SKIPPED', code },
        { status: 'PREPARED', messageId: expect.any(String) },
      ]);
      expect(record()?.status).toBe('RELEASED');
    });
  });

  it('skips a ticket whose copy cannot be made (the upload is gone), without a reply', async () => {
    await world.store.delete({ tenantId: TEST_TENANT_ID, attachmentId: file });
    await run();
    expect(record()?.tickets.map((ticket) => ticket.result)).toEqual(tickets.map(() => ({ status: 'SKIPPED', code: 'ATTACHMENT_NOT_AVAILABLE' })));
    expect(world.messages.outbox).toEqual([]);
  });

  describe('runs again and converges (ADR-0076 §4: no ticket gets two replies)', () => {
    it('writes nothing more when it runs again after it finished', async () => {
      await run();
      const [events, snapshot] = [world.messages.outbox.length, record()];
      await run();
      expect(world.messages.outbox).toHaveLength(events);
      expect(record()).toEqual(snapshot);
    });

    it('rethrows a fault in the middle, and the next run passes the written tickets by and reuses the copies it made', async () => {
      let failOn: number | undefined = 1;
      const inner = world.replyToCustomer();
      const flaky: Pick<ReplyToCustomer, 'execute'> = {
        execute: (command) => (command.ticketId === tickets[failOn ?? -1] ? ((failOn = undefined), Promise.reject(new Error('mongo went away'))) : inner.execute(command)),
      };
      await expect(run(world.run(flaky))).rejects.toThrow('mongo went away');
      expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'PENDING', 'PENDING']);
      expect(record()?.status).toBe('PREPARING');
      const copies = world.attachments.snapshots().length;

      await run(world.run(flaky));
      for (const ticketId of tickets) expect(await repliesOf(ticketId)).toHaveLength(1);
      expect(world.attachments.snapshots()).toHaveLength(copies + 1); // the copy of the ticket that failed was made once; the third one now
      expect(record()?.status).toBe('RELEASED');
    });

    describe('a fault while a copy is made', () => {
      const copyOf = (index: number) => record()?.tickets[index]?.attachmentIds[0] as string;
      const keyOf = (attachmentId: string) => ({ tenantId: TEST_TENANT_ID, attachmentId });
      const purges = () => world.scheduler.pending().filter((task) => task.type === 'ticketing.purge-pending-attachments');

      it('never leaves bytes that no row names (nothing could purge them): the row and its cleanup come first', async () => {
        const add = world.attachments.add.bind(world.attachments);
        world.attachments.add = () => Promise.reject(new Error('mongo went away'));
        await expect(run()).rejects.toThrow('mongo went away');
        expect(world.store.has(keyOf(copyOf(0)))).toBe(false);

        world.attachments.add = add;
        await run();
        for (const index of tickets.keys()) expect(world.store.has(keyOf(copyOf(index)))).toBe(true);
        expect(record()?.status).toBe('RELEASED');
      });

      it('leaves a row the cleanup purges when the bytes fail, and the next run writes the bytes under the same id and converges', async () => {
        const put = world.store.put.bind(world.store);
        let failing = true;
        world.store.put = (key, content, options) => (failing ? ((failing = false), Promise.reject(new Error('the bucket went away'))) : put(key, content, options));
        await expect(run()).rejects.toThrow('the bucket went away');
        expect((await world.attachments.findById(copyOf(0))).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.PENDING, ticketId: tickets[0] });
        expect(purges()).not.toEqual([]);
        expect(world.store.has(keyOf(copyOf(0)))).toBe(false);

        await run();
        const [reply] = await repliesOf(tickets[0] as string);
        expect(reply?.attachmentIds).toEqual([copyOf(0)]);
        expect(world.store.has(keyOf(copyOf(0)))).toBe(true);
        expect(world.attachments.snapshots()).toHaveLength(1 + tickets.length); // the upload and one copy per ticket
        expect(record()?.status).toBe('RELEASED');
      });
    });

    it('rethrows a lost race on the record, for the scheduler to run it again', async () => {
      const inner = world.replyToCustomer();
      const racing: Pick<ReplyToCustomer, 'execute'> = { execute: () => Promise.resolve(Err(new ConcurrencyError('Message', 'x'))) };
      await expect(run(world.run(racing))).rejects.toBeInstanceOf(ConcurrencyError);
      await run(world.run(inner));
      expect(record()?.status).toBe('RELEASED');
    });

    it('the closing run writes no more replies: it leaves the pending tickets out and releases the ones written', async () => {
      const reply = world.replyToCustomer();
      const once: Pick<ReplyToCustomer, 'execute'> = {
        execute: (command) => (command.ticketId === tickets[0] ? reply.execute(command) : Promise.reject(new Error('still failing'))),
      };
      await expect(run(world.run(once))).rejects.toThrow('still failing');
      await run(world.run(once), true);
      expect(record()?.tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'PREPARED', messageId: expect.any(String) },
        { status: 'SKIPPED', code: NOT_PROCESSED },
        { status: 'SKIPPED', code: NOT_PROCESSED },
      ]);
      expect(record()?.status).toBe('RELEASED');
      expect(deliveries().map((task) => task.runAt)).toEqual([at(10_000)]);
    });
  });

  describe('the undo meanwhile', () => {
    it('writes nothing when the common reply was undone before it ran', async () => {
      const cancelled = (await world.replies.findById(commonReplyId)).unwrap();
      expectOk(cancelled.cancel(ADA, world.clock.now()));
      expectOk(await world.replies.save(cancelled));
      await run();
      expect(world.messages.outbox).toEqual([]);
      expect(record()?.status).toBe('CANCELLED');
    });

    it('stops at the next ticket once undone, and never releases', async () => {
      const store = world.store;
      const open = store.open.bind(store);
      let opened = 0;
      store.open = async (key) => {
        opened += 1;
        if (opened === 2) {
          const cancelled = (await world.replies.findById(commonReplyId)).unwrap();
          expectOk(cancelled.cancel(ADA, world.clock.now()));
          expectOk(await world.replies.save(cancelled));
        }
        return open(key);
      };
      await run();
      expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'CANCELLED', 'CANCELLED']);
      expect(await repliesOf(tickets[1] as string)).toEqual([]);
      expect(deliveries().map((task) => task.runAt)).toEqual([at(COMMON_REPLY_HOLD_MS)]); // still held: the undo cancels it
      expect(world.attachments.snapshots()).toHaveLength(3); // the upload and two copies: nothing is copied for the third ticket
      expect(record()?.status).toBe('CANCELLED');
    });

    it('releases the others and leaves alone a reply already withdrawn while the others were prepared', async () => {
      await run(
        world.run(
          slow(async (index) => {
            if (index !== 2) return;
            const [first] = await repliesOf(tickets[0] as string);
            if (first === undefined) throw new Error('the first reply was written');
            expectOk(first.withdrawHeld(world.contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } })));
            expectOk(await world.messages.save(first));
            await world.scheduler.cancelByKey(deliveryKeyOf(first.id)); // as the settling does
          }),
        ),
      );
      expect((await repliesOf(tickets[0] as string))[0]?.deliveryStatus).toBe('CANCELLED');
      expect(deliveries()).toHaveLength(2);
      expect(record()?.status).toBe('RELEASED');
    });
  });

  /** ADR-0087 §1-§3, §6: the record's format reaches every reply, and each reply's `attachment:` references name that ticket's own copies of the files. */
  describe('the markdown of the text', () => {
    const sendMarkdown = async (body: (image: string, file: string) => string): Promise<{ image: string; body: string }> => {
      const image = await uploadImage(world, tickets[0] as string);
      const text = body(image, file);
      ({ commonReplyId } = expectOk(
        await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body: text, bodyFormat: 'MARKDOWN', attachmentIds: [image, file] }),
      ));
      return { image, body: text };
    };

    it('writes each reply as MARKDOWN with the references rewritten to that ticket own copies of the files', async () => {
      const { image } = await sendMarkdown((img, doc) => `**Fixed.** ![the new screen](attachment:${img})\n\nSee [the report](attachment:${doc}).`);
      await run();
      for (const [index, ticketId] of tickets.entries()) {
        const [imageCopy, fileCopy] = record()?.tickets[index]?.attachmentIds as [string, string];
        const [reply, ...more] = await repliesOf(ticketId);
        expect(more).toEqual([]);
        expect(reply?.toSnapshot()).toMatchObject({
          bodyFormat: 'MARKDOWN',
          body: `**Fixed.** ![the new screen](attachment:${imageCopy})\n\nSee [the report](attachment:${fileCopy}).`,
          attachmentIds: [imageCopy, fileCopy],
        });
        expect(reply?.inlineReferences()).toEqual({ images: [imageCopy], files: [fileCopy] });
        expect(reply?.toSnapshot().body).not.toContain(image);
        expect(reply?.toSnapshot().body).not.toContain(file);
      }
      expect(record()?.tickets.map((ticket) => ticket.result.status)).toEqual(['PREPARED', 'PREPARED', 'PREPARED']);
    });

    it('writes a MARKDOWN text without files as it was written', async () => {
      const body = '# Update\n\n- one\n- *two*';
      ({ commonReplyId } = expectOk(
        await world.send().execute({ actor: ada, group: { kind: 'RELATED', ticketId: tickets[0] as string }, ticketIds: tickets, body, bodyFormat: 'MARKDOWN' }),
      ));
      await run();
      for (const ticketId of tickets) expect((await repliesOf(ticketId))[0]?.toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body, attachmentIds: [] });
    });

    it('skips, with no reply, a ticket whose copy of a referenced file cannot be made: no reply names a file it does not carry', async () => {
      await sendMarkdown((img, doc) => `![the new screen](attachment:${img}) [the report](attachment:${doc})`);
      await world.store.delete({ tenantId: TEST_TENANT_ID, attachmentId: file });
      await run();
      expect(record()?.tickets.map((ticket) => ticket.result)).toEqual(tickets.map(() => ({ status: 'SKIPPED', code: 'ATTACHMENT_NOT_AVAILABLE' })));
      expect(world.messages.outbox).toEqual([]);
    });

    it('sends a common reply stored before the format, still running, as PLAIN text exactly as it was written', async () => {
      const literal = `**not bold** [x](attachment:${file}) <b>`;
      const stored = record() as NonNullable<ReturnType<typeof record>>;
      expectOk(await world.replies.save(CommonReply.fromSnapshot({ ...stored, body: literal, bodyFormat: undefined }))); // a record with no format, as stored before
      await run();
      for (const ticketId of tickets) expect((await repliesOf(ticketId))[0]?.toSnapshot()).toMatchObject({ bodyFormat: 'PLAIN', body: literal });
    });
  });

  it('keeps the text out of the tasks and the log lines (golden rule 7)', async () => {
    await run();
    expect(JSON.stringify([world.scheduler.tasks, world.logger.lines()])).not.toContain('4242');
    expect(world.logger.infos.map((line) => line.event)).toContain('common_reply_released');
  });
});
