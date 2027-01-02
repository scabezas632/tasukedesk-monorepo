import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { actors, PRODUCT, OTHER_PRODUCT } from '../../../../test/support/email-world.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { FakeGoogle } from '../../../../test/support/fake-google-server.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ExternalTrace } from '../../../privacy/domain/external-removal.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { MailsOfTicket, TicketMailMessage, TicketMails } from '../../../ticketing/application/ports/ticket-mails.js';
import { mailboxTokenContext } from '../../application/mailbox-token.js';
import { SupportMailbox } from '../../domain/support-mailbox.js';
import { GmailExternalCopies } from '../gmail-external-copies.js';
import { GmailMailbox } from '../gmail/gmail-mailbox.js';
import { GoogleOAuthClient } from '../gmail/google-oauth.client.js';
import { InMemorySentReplyLedger } from '../outbound/email-reply.channel.js';

const id = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [TICKET, OTHER] = [id(1), id(2)];
const ADDRESS = 'soporte@acme.example.com';
const SECOND = 'ventas@acme.example.com';

const raw = (mailId: string): string => [`From: Cliente <cliente@example.org>`, `To: ${ADDRESS}`, 'Subject: Hola', `Message-ID: <${mailId}>`, '', 'Body'].join('\r\n');

/** What ticketing would answer, kept in memory. */
class FakeTicketMails implements TicketMails {
  readonly tickets = new Map<string, MailsOfTicket>();
  readonly sharedThreads = new Set<string>();
  readonly foreignMails = new Set<string>();

  put(ticketId: string, over: Partial<MailsOfTicket> = {}): void {
    this.tickets.set(ticketId, { ticketId, productId: PRODUCT, threads: [], messages: [], noticeIds: [], ...over });
  }

  of(ticketIds: readonly string[]): Promise<readonly MailsOfTicket[]> {
    return Promise.resolve(ticketIds.flatMap((ticketId) => this.tickets.get(ticketId) ?? []));
  }

  threadsOfOtherTickets(_: string, threadIds: readonly string[]): Promise<readonly string[]> {
    return Promise.resolve(threadIds.filter((threadId) => this.sharedThreads.has(threadId)));
  }

  mailsOfOtherTickets(mailIds: readonly string[]): Promise<readonly string[]> {
    return Promise.resolve(mailIds.filter((mailId) => this.foreignMails.has(mailId)));
  }
}

const message = (n: number, mailId: string | null, over: Partial<TicketMailMessage> = {}): TicketMailMessage => ({ id: id(100 + n), mailId, reply: false, mailUnknown: false, ...over });

/** ADR-0191 §7: the mail of an erased ticket goes to the trash of the support mailbox. */
describe('GmailExternalCopies', () => {
  const google = new FakeGoogle({ clientId: 'client-1', clientSecret: 'secret-1' });
  const sealer = new FakeSecretSealer();
  const clock = new FakeClock(new Date('2027-01-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const admin = () => contexts.create({ actor: actors.tenantAdmin });
  let tickets: FakeTicketMails;
  let mailboxes: InMemorySupportMailboxRepository;
  let ledger: InMemorySentReplyLedger;
  let copies: GmailExternalCopies;
  let mailboxId: string;

  const connect = async (address: string, productId: string): Promise<SupportMailbox> => {
    const mailbox = SupportMailbox.register({ address, aliases: [], productId, plusAddressing: true }, admin()).unwrap();
    mailbox.connect((await sealer.seal(google.refreshTokenFor(address), mailboxTokenContext(TEST_TENANT_ID, mailbox.id))).unwrap(), admin());
    expectOk(await mailboxes.save(mailbox));
    return mailbox;
  };
  const change = async (work: (mailbox: SupportMailbox) => void): Promise<void> => {
    const mailbox = (await mailboxes.findById(mailboxId)).unwrap();
    work(mailbox);
    expectOk(await mailboxes.save(mailbox));
  };
  const traceOf = async (ticketId = TICKET): Promise<ExternalTrace> => (await copies.copiesOf([ticketId]))[0]?.trace as ExternalTrace;
  const remove = (trace: ExternalTrace, position?: ExternalTrace) => copies.remove(trace, { position });
  const deliver = (mailId: string, threadId?: string) => google.deliver(ADDRESS, raw(mailId), { threadId });
  const trashCalls = () => google.requests.filter(({ path }) => path.endsWith('/trash')).map(({ path }) => path.split('/').slice(-3, -1).join('/'));

  beforeAll(async () => {
    await google.start();
  });
  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    google.reset();
    tickets = new FakeTicketMails();
    mailboxes = new InMemorySupportMailboxRepository();
    ledger = new InMemorySentReplyLedger();
    const oauth = new GoogleOAuthClient({ clientId: 'client-1', clientSecret: 'secret-1', ...google.endpoints() });
    const mailbox = new GmailMailbox({ oauth, sealer, gmailApiUrl: google.endpoints().gmailApiUrl, clock });
    copies = new GmailExternalCopies({ tickets, mailboxes, mailbox, sends: ledger, clock, tenantId: () => TEST_TENANT_ID });
    mailboxId = (await connect(ADDRESS, PRODUCT)).id;
  });

  describe('what it finds', () => {
    it('says one copy for each mailbox with mail of the ticket, with ids only, and asks Gmail nothing', async () => {
      const notice = id(200);
      tickets.put(TICKET, { threads: [{ mailboxId, threadId: 't1' }], messages: [message(2, 'out@acme.example.com', { reply: true }), message(1, 'in@example.org')], noticeIds: [notice] });
      await ledger.record(notice, 1, { providerMessageId: 'snt1', threadId: 't2', messageIdHeader: 'notice@acme.example.com' }, mailboxId);
      await ledger.record(id(102), 1, { providerMessageId: 'snt2', threadId: 't1', messageIdHeader: null }, null);
      expect(await copies.copiesOf([TICKET])).toEqual([
        {
          ticketId: TICKET,
          place: ADDRESS,
          url: null,
          trace: {
            ticketId: TICKET,
            mailboxId,
            only: 'TICKET',
            threadIds: ['t1'],
            mailIds: ['out@acme.example.com', 'in@example.org', 'notice@acme.example.com'],
            providerIds: ['snt2'],
            deliveryIds: [notice, id(102)],
            others: 'NO',
          },
        },
      ]);
      expect(google.requests).toEqual([]);
    });

    it('says nothing of a ticket without mail, and no place for a mailbox that is not there any more', async () => {
      tickets.put(TICKET, { messages: [message(1, null)] });
      expect(await copies.copiesOf([TICKET, OTHER])).toEqual([]);
      tickets.put(TICKET, { threads: [{ mailboxId: id(9), threadId: 't1' }] });
      expect(await copies.copiesOf([TICKET])).toEqual([{ ticketId: TICKET, place: null, url: null, trace: null }]);
      tickets.put(TICKET, { productId: OTHER_PRODUCT, messages: [message(1, 'in@example.org')] });
      expect(await copies.copiesOf([TICKET])).toEqual([{ ticketId: TICKET, place: null, url: null, trace: null }]);
    });

    it('looks in every mailbox for the mail of a ticket without a product', async () => {
      await connect(SECOND, OTHER_PRODUCT);
      tickets.put(TICKET, { productId: null, messages: [message(1, 'in@example.org')] });
      expect((await copies.copiesOf([TICKET])).map(({ place }) => place)).toEqual([ADDRESS, SECOND]);
    });

    it('leaves to a person what does not fit in one copy of a very long ticket, the oldest', async () => {
      tickets.put(TICKET, { messages: Array.from({ length: 1001 }, (_, n) => message(n, `m${n}@example.org`)) });
      const found = await copies.copiesOf([TICKET]);
      expect(found.map(({ place, trace }) => [place, trace === null])).toEqual([[ADDRESS, false], [ADDRESS, true]]);
      expect(found[0]?.trace?.['mailIds']).toHaveLength(1000);
      expect(found[0]?.trace?.['mailIds']).not.toContain('m1000@example.org');
    });
  });

  describe('what it removes', () => {
    it('moves whole the threads that only this ticket has, with mail of unknown ids too, then forgets its sends', async () => {
      const first = deliver('in@example.org');
      const unknown = deliver('auto@example.org', first.threadId);
      const sent = deliver('notice@acme.example.com');
      const unrelated = deliver('unrelated@example.org');
      await ledger.record(id(200), 1, { providerMessageId: sent.id, threadId: sent.threadId, messageIdHeader: 'notice@acme.example.com' }, mailboxId);
      tickets.put(TICKET, { threads: [{ mailboxId, threadId: first.threadId }], messages: [message(1, 'in@example.org')], noticeIds: [id(200)] });
      const trace = await traceOf();

      expect(await remove(trace)).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(google.inTrash(ADDRESS).sort()).toEqual([first.id, unknown.id, sent.id].sort());
      expect(google.inTrash(ADDRESS)).not.toContain(unrelated.id);
      expect(await ledger.sentFor([id(200)])).toEqual([]);

      google.requests.length = 0;
      expect(await remove(trace)).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(trashCalls()).toEqual([]);
    });

    it('moves one by one only its mails of a thread that another ticket shares, whoever says that it is shared', async () => {
      // By the conversation of the other ticket, by one of its messages, and by what was sent for it.
      for (const [n, share] of [(threadId: string) => tickets.sharedThreads.add(threadId), () => tickets.foreignMails.add('theirs-1@example.org'), () => ledger.record(id(300), 1, { providerMessageId: 'x', threadId: 'x', messageIdHeader: 'theirs-2@example.org' }, mailboxId)].entries()) {
        const ours = deliver(`ours-${n}@example.org`);
        const theirs = deliver(`theirs-${n}@example.org`, ours.threadId);
        tickets.put(TICKET, { threads: [{ mailboxId, threadId: ours.threadId }], messages: [message(1, `ours-${n}@example.org`)] });
        const trace = await traceOf();
        await share(ours.threadId); // asked when it is removed, not when it was written down
        expect(await remove(trace)).toEqual({ kind: 'REMOVED', peopleWrote: false });
        expect(google.inTrash(ADDRESS)).toContain(ours.id);
        expect(google.inTrash(ADDRESS)).not.toContain(theirs.id);
      }
    });

    it('finds by its Message-ID what is in no thread it knows, in spam too, and takes what is not there as done', async () => {
      const spam = google.deliver(ADDRESS, raw('late@example.org'), { labelIds: ['SPAM'] });
      tickets.put(TICKET, { messages: [message(1, 'late@example.org'), message(2, 'deleted@example.org')] });
      expect(await remove(await traceOf())).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(google.inTrash(ADDRESS)).toEqual([spam.id]);
    });

    it.each(['x}OR{in:inbox@example.org', '"in:inbox"@example.org', '(in:inbox)@example.org'])('never searches for %s, which who wrote the mail could have made up, and leaves it to a person', async (mailId) => {
      deliver('bystander@example.org');
      tickets.put(TICKET, { messages: [message(1, mailId), message(2, 'plain@example.org')] });
      const found = await copies.copiesOf([TICKET]);
      expect(found.map(({ trace }) => trace?.['mailIds'] ?? null)).toEqual([['plain@example.org'], null]);
      expect((await copies.copiesOfTexts([{ ticketId: TICKET, messageIds: [id(101)] }])).map(({ trace }) => trace)).toEqual([null]);
      expect(await remove(found[0]?.trace as ExternalTrace)).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(trashCalls()).toEqual([]);
    });

    it('leaves alone a conversation that the search brings and has no mail of the ticket', async () => {
      const stranger = deliver('bystander@example.org');
      const found = { isOk: () => true, isErr: () => false, unwrap: () => [{ providerMessageId: stranger.id, threadId: stranger.threadId }] };
      const search = vi.spyOn(GmailMailbox.prototype, 'findUntrashed').mockResolvedValue(found as never);
      tickets.put(TICKET, { messages: [message(1, 'in@example.org')] });
      expect(await remove(await traceOf())).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(trashCalls()).toEqual([]);
      search.mockRestore();
    });

    it('moves by its id a mail whose Message-ID nobody kept', async () => {
      const ours = deliver('whatever@example.org');
      const theirs = deliver('theirs@example.org', ours.threadId);
      tickets.put(TICKET, { messages: [message(1, null, { reply: true })] });
      tickets.sharedThreads.add(ours.threadId);
      await ledger.record(id(101), 1, { providerMessageId: ours.id, threadId: ours.threadId, messageIdHeader: null }, mailboxId);
      expect(await remove(await traceOf())).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(google.inTrash(ADDRESS)).toEqual([ours.id]);
      expect(google.inTrash(ADDRESS)).not.toContain(theirs.id);
    });

    it('stops at about 40 calls, and the next run goes on with what is left', async () => {
      const mails = Array.from({ length: 45 }, (_, n) => deliver(`bulk-${n}@example.org`));
      tickets.put(TICKET, { messages: mails.map((_, n) => message(n, `bulk-${n}@example.org`)) });
      const trace = await traceOf();
      google.requests.length = 0;
      expect(await remove(trace)).toMatchObject({ kind: 'LATER', at: new Date(clock.now().getTime() + 60_000) });
      expect(google.requests.filter(({ path }) => path.startsWith('/gmail/')).length).toBeLessThanOrEqual(40);
      let runs = 1;
      while ((await remove(trace)).kind === 'LATER' && runs < 10) runs += 1;
      expect(google.inTrash(ADDRESS)).toHaveLength(45);
      expect(runs).toBeLessThan(5);
    });

    it.each(['TICKET', 'MESSAGES'])('goes on from the last one of many it knows by their id only, of a %s', async (only) => {
      const mails = Array.from({ length: 45 }, (_, n) => deliver(`unnamed-${n}@example.org`));
      tickets.put(TICKET, { messages: [message(1, null, { reply: true })] });
      const trace = { ticketId: TICKET, mailboxId, only, threadIds: only === 'TICKET' ? mails.map(({ threadId }) => threadId) : [], mailIds: [], providerIds: mails.map(({ id: mail }) => mail), deliveryIds: [], others: 'NO' };

      let answer = await remove(trace);
      let runs = 1;
      for (; answer.kind === 'LATER' && runs < 5; runs += 1) answer = await remove(trace, answer.position);

      expect(answer).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(google.inTrash(ADDRESS)).toHaveLength(45);
      expect(new Set(trashCalls()).size).toBe(trashCalls().length); // none twice
    });

    it.each(['TICKET', 'MESSAGES'])('gets to the end of a %s that takes more searches than one run does', async (only) => {
      const long = (n: number) => `${String(n).padStart(480, 'x')}@example.org`;
      const mails = [7, 200, 359].map((n) => deliver(long(n)));
      const trace = { ticketId: TICKET, mailboxId, only, threadIds: [], mailIds: Array.from({ length: 360 }, (_, n) => long(n)), providerIds: [], deliveryIds: [], others: 'NO' };

      let answer = await remove(trace);
      let runs = 1;
      for (; answer.kind === 'LATER' && runs < 5; runs += 1) answer = await remove(trace, answer.position);

      expect(answer).toEqual({ kind: 'REMOVED', peopleWrote: false });
      expect(google.inTrash(ADDRESS).toSorted()).toEqual(mails.map(({ id: mail }) => mail).toSorted());
      expect(runs).toBe(2);
    });

    it('asks for long Message-IDs in several searches, and leaves to a person one that no mail should have', async () => {
      const long = (n: number) => `${String(n).padStart(400, 'x')}@example.org`;
      for (let n = 0; n < 12; n += 1) deliver(long(n));
      tickets.put(TICKET, { messages: Array.from({ length: 12 }, (_, n) => message(n, long(n))) });
      google.requests.length = 0;
      await remove(await traceOf());
      expect(google.requests.filter(({ method, path }) => method === 'GET' && path.endsWith('/messages'))).toHaveLength(2);

      tickets.put(TICKET, { messages: [message(1, `${'x'.repeat(600)}@example.org`)] });
      expect((await copies.copiesOf([TICKET])).map(({ trace }) => trace?.['mailIds'] ?? null)).toEqual([[], null]);
    });

    it('is for a person when the mailbox is disconnected, gone or read only, or Google refuses', async () => {
      deliver('in@example.org');
      tickets.put(TICKET, { messages: [message(1, 'in@example.org')] });
      const trace = await traceOf();

      google.failNext('GET', /\/messages$/, 403, 1, { error: { code: 403, errors: [{ reason: 'insufficientPermissions' }] } });
      expect(await remove(trace)).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });

      await change((mailbox) => expectOk(mailbox.update({ mode: 'READ_ONLY' }, admin())));
      expect(await remove(trace)).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
      await change((mailbox) => expectOk(mailbox.update({ mode: 'ACTIVE' }, admin())));

      google.revoke(ADDRESS);
      expect(await remove(trace)).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
      await change((mailbox) => mailbox.disconnect('BY_ADMIN', admin()));
      expect(await remove(trace)).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
      expect(await remove({ ...trace, mailboxId: id(9) })).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    });

    it('waits when Google asks to, and fails with codes only when it is down', async () => {
      tickets.put(TICKET, { messages: [message(1, 'in@example.org')] });
      const trace = await traceOf();
      google.failNext('GET', /\/messages$/, 429, 1, undefined, { 'retry-after': '120' });
      expect(await remove(trace)).toMatchObject({ kind: 'LATER', at: new Date(clock.now().getTime() + 120_000) });
      google.failNext('GET', /\/messages$/, 403, 1, { error: { code: 403, errors: [{ reason: 'rateLimitExceeded' }] } });
      expect(await remove(trace)).toMatchObject({ kind: 'LATER', at: new Date(clock.now().getTime() + 60_000) });
      google.failNext('GET', /\/messages$/, 503);
      await expect(remove(trace)).rejects.toMatchObject({ name: 'GmailNotAnsweringError', message: 'Gmail did not answer' });
    });
  });

  describe('some messages of a ticket that stays', () => {
    const texts = (...numbers: number[]) => copies.copiesOfTexts([{ ticketId: TICKET, messageIds: numbers.map((n) => id(100 + n)) }]);

    it('moves only their mails, never a whole thread nor what was sent for another message', async () => {
      const theirs = deliver('theirs@example.org');
      const answer = deliver('answer@acme.example.com', theirs.threadId);
      tickets.put(TICKET, { threads: [{ mailboxId, threadId: theirs.threadId }], messages: [message(2, 'answer@acme.example.com', { reply: true }), message(1, 'theirs@example.org')] });
      await ledger.record(id(102), 1, { providerMessageId: answer.id, threadId: answer.threadId, messageIdHeader: 'answer@acme.example.com' }, mailboxId);

      const found = await texts(1);
      expect(found.map(({ place, trace }) => [place, trace?.['only'], trace?.['mailIds'], trace?.['threadIds'], trace?.['others']])).toEqual([[ADDRESS, 'MESSAGES', ['theirs@example.org'], [], 'YES']]);
      expect(await remove(found[0]?.trace as ExternalTrace)).toEqual({ kind: 'REMOVED', peopleWrote: true });
      expect(google.inTrash(ADDRESS)).toEqual([theirs.id]);
      expect(await ledger.sentFor([id(102)])).toHaveLength(1);
    });

    it('says that nothing else stays when the ticket has no other mail', async () => {
      deliver('theirs@example.org');
      tickets.put(TICKET, { messages: [message(1, 'theirs@example.org'), message(3, null)] });
      const found = await texts(1);
      expect(await remove(found[0]?.trace as ExternalTrace)).toEqual({ kind: 'REMOVED', peopleWrote: false });
    });

    it('says none when none of them went by mail, and leaves to a person what nobody can find', async () => {
      tickets.put(TICKET, { messages: [message(1, null), message(2, 'other@example.org'), message(3, null, { mailUnknown: true })] });
      expect(await texts(1)).toEqual([]);
      expect(await texts(3)).toEqual([{ ticketId: TICKET, place: ADDRESS, url: null, trace: null }]);
      expect((await texts(2, 3)).map(({ trace }) => trace === null)).toEqual([false, true]);
    });

    it('leaves to a person a message that went by mail in a ticket with no other mail', async () => {
      tickets.put(TICKET, { messages: [message(1, null, { mailUnknown: true })] });
      expect(await texts(1)).toEqual([{ ticketId: TICKET, place: ADDRESS, url: null, trace: null }]);
      expect(await copies.copiesOf([TICKET])).toEqual([]);
    });

    it('leaves to a person the mails of others when the person wrote nothing and was only in copy', async () => {
      tickets.put(TICKET, { messages: [message(1, 'other@example.org')] });
      expect(await texts()).toEqual([{ ticketId: TICKET, place: ADDRESS, url: null, trace: null }]);
      tickets.put(TICKET, { messages: [message(1, null)] });
      expect(await texts()).toEqual([]);
    });
  });
});
