import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryMailboxAddressDirectory } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { InMemoryIntakeFailures, stubMailbox } from '../../../../test/support/email-world.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { PostalMimeDeliveryReportParser } from '../mime/postal-mime-delivery-report.parser.js';
import { PostalMimeEmailParser } from '../mime/postal-mime-email.parser.js';
import { InMemorySentReplyLedger } from '../outbound/email-reply.channel.js';
import type { FetchedMail } from '../../application/ports/mailbox.js';
import type { ReceiveEmailCommand, TicketIntakeAnswer } from '../../application/ports/ticket-intake.js';
import { FULL_TEXT_FILENAME, ORIGINAL_HTML_FILENAME, ProcessInboundEmail } from '../../application/process-inbound-email.js';
import type { InboundContext } from '../../application/process-inbound-email.js';
import { EMAIL_IGNORED_MESSAGES, EMAIL_INBOUND_MESSAGES } from '../../application/email-intake.metrics.js';

const access = { tenantId: TEST_TENANT_ID, mailboxId: 'm-ibu', refreshToken: 'sealed' as SealedSecret };
const context: InboundContext = {
  tenantId: TEST_TENANT_ID,
  access,
  mailboxId: 'm-ibu',
  mailboxAddress: 'soporte@ibu.example.com',
  routes: [
    { mailboxId: 'm-ibu', productId: 'p-ibu', addresses: ['soporte@ibu.example.com'] },
    { mailboxId: 'm-def', productId: null, addresses: ['contacto@acme.example.com'] },
  ],
};
/** What the infrastructure says is an outage (a network error, a timeout): in production, the Mongo driver's errors. */
class OutageError extends Error {}
const raw = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));
const HUMAN = [
  'From: "Jane Doe" <Jane@Example.org>',
  'To: soporte+IBU-7@ibu.example.com, bo@example.org',
  'Cc: contacto@acme.example.com, cy@example.org',
  'Subject: Re: Mi pedido',
  'Message-ID: <new@example.org>',
  'In-Reply-To: <IBU-7.abc@ibu.example.com>',
  'References: <first@example.org> <IBU-7.abc@ibu.example.com>',
  'Authentication-Results: mx.google.com; dkim=pass header.d=example.org',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Sigue sin llegar',
];

describe('ProcessInboundEmail with the MIME parser (ADR-0048 §2-6, ADR-0024)', () => {
  let mails: Map<string, FetchedMail>;
  let marked: string[];
  let quarantined: string[];
  let intakeFault: Error | undefined;
  let markFails: boolean;
  let failures: InMemoryIntakeFailures;
  let clock: FakeClock;
  let received: ReceiveEmailCommand[];
  let answer: TicketIntakeAnswer;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let directory: InMemoryMailboxAddressDirectory;
  let process: ProcessInboundEmail;

  beforeEach(async () => {
    mails = new Map();
    marked = [];
    quarantined = [];
    intakeFault = undefined;
    markFails = false;
    failures = new InMemoryIntakeFailures();
    clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    received = [];
    answer = { kind: 'RECEIVED', outcome: { kind: 'OPENED', ticketId: 't', messageId: 'm' } };
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    directory = new InMemoryMailboxAddressDirectory();
    await directory.record('m-ibu', ['soporte@ibu.example.com']);
    const mailbox = stubMailbox({
      fetch: (_, id) => Promise.resolve(mails.has(id) ? Ok(mails.get(id) as FetchedMail) : Err({ kind: 'NOT_FOUND' as const })),
      markProcessed: (_, id) => {
        if (markFails) return Promise.resolve(Err({ kind: 'UNAVAILABLE' as const }));
        marked.push(id);
        return Promise.resolve(Ok(undefined));
      },
      markQuarantined: (_, id) => {
        if (markFails) return Promise.resolve(Err({ kind: 'UNAVAILABLE' as const }));
        quarantined.push(id);
        return Promise.resolve(Ok(undefined));
      },
    });
    const intake = {
      receive: (command: ReceiveEmailCommand) => {
        received.push(command);
        return intakeFault === undefined ? Promise.resolve(answer) : Promise.reject(intakeFault);
      },
    };
    process = new ProcessInboundEmail({
      mailbox, parser: new PostalMimeEmailParser(), directory, intake, logger, metrics, failures, clock, faults: { isTransient: (error) => error instanceof OutageError },
      deliveryReports: { parser: new PostalMimeDeliveryReportParser(), sends: new InMemorySentReplyLedger(), replies: { record: () => Promise.reject(new Error('no report is correlated here')) } },
    });
  });
  const arrive = (id: string, lines: readonly string[], facts: Partial<FetchedMail> = {}): void => {
    mails.set(id, { providerMessageId: id, threadId: `thr-${id}`, raw: raw(lines), spam: false, sentByMailbox: false, processed: false, ...facts });
  };

  it('hands ticketing an e-mail routed, threaded and authenticated, and labels it processed', async () => {
    arrive('g1', HUMAN);
    expect((await process.execute(context, 'g1')).isOk()).toBe(true);
    expect(received).toEqual([
      {
        tenantId: TEST_TENANT_ID,
        mailboxId: 'm-ibu',
        threadId: 'thr-g1',
        productId: 'p-ibu',
        messageId: 'new@example.org',
        references: ['IBU-7.abc@ibu.example.com', 'first@example.org'],
        referencedNumbers: ['IBU-7'],
        plusNumbers: ['IBU-7'],
        from: { address: 'jane@example.org', displayName: 'Jane Doe' },
        senderAuthenticated: true,
        participants: ['bo@example.org', 'cy@example.org'],
        subject: 'Mi pedido',
        body: 'Sigue sin llegar',
        quoteStart: null,
        signatureStart: null,
        inlineImages: [],
        links: [],
        tables: [],
        quotedMessages: [],
        forwardsQuoted: false,
        truncated: false,
        files: [],
      },
    ]);
    expect(marked).toEqual(['g1']);
  });

  it('keeps the HTML and the whole text of a long body as derived files, and derives a Message-ID when there is none', async () => {
    const long = 'x'.repeat(25_000);
    arrive('g2', ['From: jane@example.org', 'To: soporte@ibu.example.com', 'Content-Type: text/html; charset=utf-8', '', `<p>${long}</p>`]);
    await process.execute(context, 'g2');
    const [command] = received;
    expect(command?.messageId).toBe('gmail-g2@ibu.example.com');
    expect(command?.truncated).toBe(true);
    expect(command?.body.length).toBeLessThanOrEqual(20_000);
    expect(command?.files.map((file) => [file.filename, file.derived])).toEqual([[ORIGINAL_HTML_FILENAME, true], [FULL_TEXT_FILENAME, true]]);
    expect(command?.senderAuthenticated).toBe(false);
  });

  it.each<[string, readonly string[], Partial<FetchedMail>, string]>([
    ['the provider\'s spam verdict', HUMAN, { spam: true }, 'SPAM_VERDICT'],
    ['an out-of-office answer', ['Auto-Submitted: auto-replied', ...HUMAN], {}, 'AUTO_SUBMITTED'],
    ['a mailing list', ['Precedence: list', ...HUMAN], {}, 'PRECEDENCE_BULK'],
    ['a bounce', ['From: MAILER-DAEMON@example.org', 'Content-Type: multipart/report; report-type=delivery-status; boundary=b', '', '--b', '', 'x', '--b--'], {}, 'DELIVERY_STATUS'],
    ['mail of one of our own mailboxes', ['From: Soporte+IBU-1@ibu.example.com', 'To: soporte@ibu.example.com', '', 'loop'], {}, 'OWN_MAILBOX'],
    ['mail without a sender', ['To: soporte@ibu.example.com', '', 'who?'], {}, 'NO_SENDER'],
  ])('ignores %s: not stored, labelled, and logged with the reason only', async (_, lines, facts, reason) => {
    arrive('g3', lines, facts);
    expect((await process.execute(context, 'g3')).isOk()).toBe(true);
    expect(received).toEqual([]);
    expect(marked).toEqual(['g3']);
    // ADR-0061: a report is read first, and its line also names the closed outcome and the kind of sender.
    const report = reason === 'DELIVERY_STATUS' ? { report: 'unauthenticated', source: 'remote' } : {};
    expect(logger.infos).toEqual([{ event: 'email_ignored', fields: { mailboxId: 'm-ibu', providerMessageId: 'g3', reason, ...report } }]);
  });

  it('leaves alone what the mailbox sent itself, and what was deleted before it was read', async () => {
    arrive('g4', HUMAN, { sentByMailbox: true });
    expect((await process.execute(context, 'g4')).isOk()).toBe(true);
    expect((await process.execute(context, 'gone')).isOk()).toBe(true);
    expect(received).toEqual([]);
    expect(marked).toEqual([]);
  });

  it('quarantines and logs an e-mail ticketing refuses, so one message never stops the mailbox and none is lost silently', async () => {
    answer = { kind: 'REFUSED', code: 'INVALID_TICKET_DATA' };
    arrive('g5', HUMAN);
    expect((await process.execute(context, 'g5')).isOk()).toBe(true);
    expect(quarantined).toEqual(['g5']);
    expect(logger.warnings).toEqual([{ event: 'email_quarantined', fields: { mailboxId: 'm-ibu', providerMessageId: 'g5', code: 'INVALID_TICKET_DATA' } }]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/jane|pedido|llegar/i);
  });

  describe('a message intake cannot take (review rounds 2 and 4: no poison message, and no outage quarantines anything)', () => {
    /** One poll a minute, as the poller retries after a deferred run. */
    const poll = async (id: string) => {
      const result = await process.execute(context, id);
      clock.advance({ minutes: 1 });
      return result;
    };

    it('defers the whole poll on an outage (the store, the directory, ticketing), without counting it: an outage never quarantines', async () => {
      arrive('g9', HUMAN);
      intakeFault = new OutageError('the database is down');
      for (let run = 0; run < 30; run += 1) expect((await poll('g9')).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
      directory.isMailboxAddress = () => Promise.reject(new OutageError('the directory is down'));
      for (let run = 0; run < 30; run += 1) expect((await poll('g9')).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
      expect(quarantined).toEqual([]);
      expect(failures.counts.size).toBe(0);
      expect(logger.warnings.map((line) => line.event)).toContain('email_intake_deferred');
    });

    it('quarantines a message that keeps failing on its own only after 5 attempts spanning 15 minutes, then lets the mailbox move on', async () => {
      arrive('g12', HUMAN);
      intakeFault = new Error('a bug this e-mail triggers');
      const results: boolean[] = [];
      for (let run = 0; run < 16; run += 1) results.push((await poll('g12')).isOk());
      expect(results.indexOf(true)).toBe(15); // first attempt at minute 0, quarantined at the first attempt 15 minutes later
      expect(quarantined).toEqual(['g12']);
      expect(marked).toEqual([]);
      expect(logger.warnings.at(-1)).toMatchObject({ event: 'email_quarantined', fields: { mailboxId: 'm-ibu', providerMessageId: 'g12', code: 'INTAKE_FAULT' } });
      expect(JSON.stringify(logger.warnings)).not.toMatch(/jane|pedido|bug/i);
    });

    it('defers, never quarantines nor throws, when the store of the failures fails itself', async () => {
      arrive('g13', HUMAN);
      intakeFault = new Error('a bug this e-mail triggers');
      failures.recordFailure = () => Promise.reject(new Error('the store is down'));
      for (let run = 0; run < 20; run += 1) expect((await poll('g13')).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
      expect(quarantined).toEqual([]);
    });

    it('quarantines at once an e-mail ticketing refuses for good, and defers a conflict without counting it', async () => {
      arrive('g10', HUMAN);
      answer = { kind: 'REFUSED', code: 'NOTE_NOT_ALLOWED' };
      expect((await poll('g10')).isOk()).toBe(true);
      expect(quarantined).toEqual(['g10']);
      expect(marked).toEqual([]);
      arrive('g11', HUMAN);
      answer = { kind: 'REFUSED', code: 'CONCURRENT_MODIFICATION' };
      for (let run = 0; run < 20; run += 1) expect((await poll('g11')).unwrapErr()).toEqual({ kind: 'UNAVAILABLE' });
      expect(quarantined).toEqual(['g10']);
      expect(failures.counts.size).toBe(0);
    });
  });

  describe('metrics (SP-14): outcomes and reasons, never a sender, a subject or an id', () => {
    it('counts accepted, ignored by reason, quarantined, deferred and failed messages', async () => {
      arrive('a1', HUMAN);
      await process.execute(context, 'a1');
      arrive('s1', HUMAN, { spam: true });
      await process.execute(context, 's1');
      arrive('n1', ['To: soporte@ibu.example.com', '', 'who?']);
      await process.execute(context, 'n1');
      arrive('q1', HUMAN);
      answer = { kind: 'REFUSED', code: 'NOTE_NOT_ALLOWED' };
      await process.execute(context, 'q1');
      answer = { kind: 'REFUSED', code: 'CONCURRENT_MODIFICATION' };
      await process.execute(context, 'q1');
      intakeFault = new Error('a bug this e-mail triggers');
      await process.execute(context, 'q1');

      const outcome = (value: string) => metrics.count(EMAIL_INBOUND_MESSAGES, { outcome: value });
      expect([outcome('ACCEPTED'), outcome('IGNORED'), outcome('QUARANTINED'), outcome('DEFERRED'), outcome('FAILED')]).toEqual([1, 2, 1, 1, 1]);
      expect(metrics.count(EMAIL_IGNORED_MESSAGES, { reason: 'SPAM_VERDICT' })).toBe(1);
      expect(metrics.count(EMAIL_IGNORED_MESSAGES, { reason: 'NO_SENDER' })).toBe(1);
      expect(metrics.seriesKeys().join()).not.toMatch(/@|m-ibu|q1|pedido/i);
    });

    // The cursor stays when a mark fails, so the next poll reads the message again: it is counted when it was handled, once, not on every read.
    it('counts an accepted, ignored or quarantined message only once its mark succeeded', async () => {
      const outcome = (value: string) => metrics.count(EMAIL_INBOUND_MESSAGES, { outcome: value });
      arrive('a1', HUMAN);
      arrive('s1', HUMAN, { spam: true });
      arrive('q1', HUMAN);
      const all = async () => {
        answer = { kind: 'RECEIVED', outcome: { kind: 'OPENED', ticketId: 't', messageId: 'm' } };
        await process.execute(context, 'a1');
        await process.execute(context, 's1');
        answer = { kind: 'REFUSED', code: 'NOTE_NOT_ALLOWED' };
        await process.execute(context, 'q1');
      };
      markFails = true;
      await all();
      expect([outcome('ACCEPTED'), outcome('IGNORED'), outcome('QUARANTINED')]).toEqual([0, 0, 0]);
      expect(metrics.count(EMAIL_IGNORED_MESSAGES, { reason: 'SPAM_VERDICT' })).toBe(0);

      markFails = false;
      await all();
      expect([outcome('ACCEPTED'), outcome('IGNORED'), outcome('QUARANTINED')]).toEqual([1, 1, 1]);
      expect(metrics.count(EMAIL_IGNORED_MESSAGES, { reason: 'SPAM_VERDICT' })).toBe(1);
    });
  });
});
