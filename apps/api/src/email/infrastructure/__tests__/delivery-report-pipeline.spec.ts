import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryMailboxAddressDirectory } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { InMemoryIntakeFailures, stubMailbox } from '../../../../test/support/email-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { RecordReplyDeliveryReportCommand } from '../../../ticketing/application/record-reply-delivery-report.js';
import { EMAIL_DELIVERY_REPORTS, EMAIL_IGNORED_MESSAGES } from '../../application/email-intake.metrics.js';
import type { FetchedMail } from '../../application/ports/mailbox.js';
import type { ReplyDeliveryReportAnswer } from '../../application/ports/reply-delivery-reports.js';
import { ProcessInboundEmail } from '../../application/process-inbound-email.js';
import type { InboundContext } from '../../application/process-inbound-email.js';
import { PostalMimeDeliveryReportParser } from '../mime/postal-mime-delivery-report.parser.js';
import { PostalMimeEmailParser } from '../mime/postal-mime-email.parser.js';
import { InMemorySentReplyLedger } from '../outbound/email-reply.channel.js';

const access = { tenantId: TEST_TENANT_ID, mailboxId: 'm-ibu', refreshToken: 'sealed' as SealedSecret };
const context: InboundContext = { tenantId: TEST_TENANT_ID, access, mailboxId: 'm-ibu', mailboxAddress: 'soporte@ibu.example.com', routes: [{ mailboxId: 'm-ibu', productId: 'p-ibu', addresses: ['soporte@ibu.example.com'] }] };
const REPLY = '01928c4e-7b3a-7c2d-9e4f-0123456789ab';
const OUR_ID = `IBU-7.${REPLY.replaceAll('-', '')}@ibu.example.com`;
const GMAIL_AUTH = 'Authentication-Results: mx.google.com; dkim=pass header.i=@googlemail.com header.s=20230601; dmarc=pass header.from=googlemail.com';
const raw = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));

interface Dsn {
  readonly from?: string;
  readonly auth?: string | null;
  readonly inReplyTo?: string;
  readonly blocks?: readonly string[];
  /** The headers of the original message, or `null` for a report without them. */
  readonly original?: readonly string[] | null;
}
/** A Gmail-style DSN: `Auto-Submitted` included, as Gmail writes it. */
const dsn = ({ from = 'mailer-daemon@googlemail.com', auth = GMAIL_AUTH, inReplyTo, blocks = ['Final-Recipient: rfc822; jane@example.org', 'Action: failed', 'Status: 5.1.1'], original = [`Message-ID: <${OUR_ID}>`, 'To: jane@example.org', 'Cc: cy@example.org'] }: Dsn): string[] => [
  `From: Mail Delivery Subsystem <${from}>`,
  ...(auth === null ? [] : [auth]),
  'To: soporte@ibu.example.com',
  'Subject: Delivery Status Notification (Failure)',
  'Auto-Submitted: auto-replied',
  'Message-ID: <dsn-1@mx.google.com>',
  ...(inReplyTo === undefined ? [] : [`In-Reply-To: <${inReplyTo}>`]),
  'Content-Type: multipart/report; boundary="b1"; report-type=delivery-status',
  '',
  '--b1',
  'Content-Type: text/plain',
  '',
  "Your message wasn't delivered to jane@example.org",
  '--b1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; googlemail.com',
  '',
  ...blocks,
  'Diagnostic-Code: smtp; 550 5.1.1 jane@example.org does not exist',
  '',
  ...(original === null ? [] : ['--b1', 'Content-Type: text/rfc822-headers', '', ...original, '']),
  '--b1--',
  '',
];

describe('ProcessInboundEmail reads a delivery report before ignoring it (ADR-0061 §1-2, §9)', () => {
  let mails: Map<string, FetchedMail>;
  let marked: string[];
  let reported: RecordReplyDeliveryReportCommand[];
  let answer: ReplyDeliveryReportAnswer;
  let received: number;
  let ledger: InMemorySentReplyLedger;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let process: ProcessInboundEmail;

  beforeEach(async () => {
    mails = new Map();
    marked = [];
    reported = [];
    received = 0;
    answer = { kind: 'RECORDED', outcome: { kind: 'BOUNCED', ticketId: 't', messageId: REPLY } };
    ledger = new InMemorySentReplyLedger();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    const directory = new InMemoryMailboxAddressDirectory();
    await directory.record('m-ibu', ['soporte@ibu.example.com']);
    const mailbox = stubMailbox({
      fetch: (_, id) => Promise.resolve(mails.has(id) ? Ok(mails.get(id) as FetchedMail) : Err({ kind: 'NOT_FOUND' as const })),
      markProcessed: (_, id) => {
        marked.push(id);
        return Promise.resolve(Ok(undefined));
      },
    });
    process = new ProcessInboundEmail({
      mailbox, parser: new PostalMimeEmailParser(), directory, logger, metrics, failures: new InMemoryIntakeFailures(), clock: new FakeClock(new Date('2026-10-16T10:00:00.000Z')), faults: { isTransient: () => false },
      intake: { receive: () => { received += 1; return Promise.resolve({ kind: 'REFUSED', code: 'NEVER' }); } },
      deliveryReports: {
        parser: new PostalMimeDeliveryReportParser(),
        sends: ledger,
        replies: { record: (command) => { reported.push(command); return Promise.resolve(answer); } },
      },
    });
  });
  const arrive = (id: string, lines: readonly string[]): void => {
    mails.set(id, { providerMessageId: id, threadId: `thr-${id}`, raw: raw(lines), spam: false, sentByMailbox: false, processed: false });
  };
  const reports = (outcome: string, source = 'gmail'): number => metrics.count(EMAIL_DELIVERY_REPORTS, { outcome, source });

  it('hands ticketing an authenticated bounce of the To as the SYSTEM, though it carries Auto-Submitted, and never opens a ticket', async () => {
    arrive('d1', dsn({}));
    expect((await process.execute(context, 'd1')).isOk()).toBe(true);
    expect(reported).toEqual([
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-delivery-report' }, messageId: REPLY, sendNumber: 1, recipientMatchesTo: true, outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' },
    ]);
    expect(received).toBe(0);
    expect(marked).toEqual(['d1']);
    expect(reports('bounced')).toBe(1);
    expect(metrics.count(EMAIL_IGNORED_MESSAGES, { reason: 'DELIVERY_STATUS' })).toBe(1);
    expect(JSON.stringify([...logger.infos, ...logger.warnings])).not.toMatch(/jane@|cy@|does not exist/);
  });

  it('reads a delay of the To', async () => {
    answer = { kind: 'RECORDED', outcome: { kind: 'DELAYED', ticketId: 't', messageId: REPLY } };
    arrive('d1', dsn({ blocks: ['Final-Recipient: rfc822; jane@example.org', 'Action: delayed', 'Status: 4.4.1'] }));
    await process.execute(context, 'd1');
    expect(reported.map((command) => command.outcome)).toEqual(['DELAYED']);
    expect(reports('delayed')).toBe(1);
  });

  it.each([
    ['without an Authentication-Results of Google', { auth: null }, 'gmail'],
    ['from another server whose DKIM is not aligned', { from: 'postmaster@mx.example.net', auth: 'Authentication-Results: mx.google.com; dkim=pass header.d=evil.example.org' }, 'remote'],
  ])('ignores an unauthenticated report %s, counted by its sender kind, never by address', async (_, fields, source) => {
    arrive('d1', dsn(fields));
    await process.execute(context, 'd1');
    expect(reported).toEqual([]);
    expect(marked).toEqual(['d1']);
    expect(reports('unauthenticated', source)).toBe(1);
    expect(metrics.seriesKeys().join()).not.toMatch(/@/);
  });

  it('ignores a report it cannot correlate with a reply, and one of a system notice', async () => {
    arrive('d1', dsn({ original: ['Message-ID: <CAF123@mail.gmail.com>', 'To: jane@example.org'] }));
    arrive('d2', dsn({ original: [`Message-ID: <notice.${REPLY.replaceAll('-', '')}@ibu.example.com>`, 'To: jane@example.org'] }));
    await process.execute(context, 'd1');
    await process.execute(context, 'd2');
    expect(reported).toEqual([]);
    expect(marked).toEqual(['d1', 'd2']);
    expect(reports('uncorrelated')).toBe(2);
  });

  it('correlates by the Message-ID Gmail kept when it replaced ours', async () => {
    await ledger.record(REPLY, 2, { providerMessageId: 'snt2', threadId: 'thr', messageIdHeader: 'CAF123@mail.gmail.com' });
    arrive('d1', dsn({ original: ['Message-ID: <CAF123@mail.gmail.com>', 'To: jane@example.org'] }));
    await process.execute(context, 'd1');
    expect(reported.map(({ messageId, sendNumber }) => ({ messageId, sendNumber }))).toEqual([{ messageId: REPLY, sendNumber: 2 }]);
  });

  it('hands a bounce of a copy only as not of the To, and counts what ticketing answered', async () => {
    answer = { kind: 'RECORDED', outcome: { kind: 'SKIPPED', reason: 'NOT_PRIMARY_RECIPIENT' } };
    arrive('d1', dsn({ blocks: ['Final-Recipient: rfc822; cy@example.org', 'Action: failed', 'Status: 5.2.2'] }));
    await process.execute(context, 'd1');
    expect(reported.map((command) => command.recipientMatchesTo)).toEqual([false]);
    expect(reports('cc_only')).toBe(1);
  });

  it('ignores a report whose blocks have no effect, without asking ticketing', async () => {
    arrive('d1', dsn({ blocks: ['Final-Recipient: rfc822; jane@example.org', 'Action: delivered', 'Status: 2.0.0'] }));
    await process.execute(context, 'd1');
    expect(reported).toEqual([]);
    expect(reports('no_effect')).toBe(1);
  });

  it('falls back to an In-Reply-To of our exact shape when the report carries no original, reading the To from the sent copy', async () => {
    await ledger.record(REPLY, 3, { providerMessageId: 'snt3', threadId: 'thr', messageIdHeader: null });
    mails.set('snt3', { providerMessageId: 'snt3', threadId: 'thr', raw: raw(['From: soporte@ibu.example.com', 'To: Jane@Example.org', 'Cc: cy@example.org', 'Subject: x', '', 'Hola']), spam: false, sentByMailbox: true, processed: false });
    arrive('d1', dsn({ original: null, inReplyTo: OUR_ID.replace('@', '-3@') }));
    arrive('d2', dsn({ original: null }));
    await process.execute(context, 'd1');
    await process.execute(context, 'd2');
    expect(reported.map(({ sendNumber, recipientMatchesTo }) => ({ sendNumber, recipientMatchesTo }))).toEqual([{ sendNumber: 3, recipientMatchesTo: true }]);
    expect(reports('uncorrelated')).toBe(1);
  });

  it('defers the poll when ticketing lost a race on the reply, leaving the report unmarked', async () => {
    answer = { kind: 'REFUSED', code: 'CONCURRENT_MODIFICATION' };
    arrive('d1', dsn({}));
    expect((await process.execute(context, 'd1')).isErr()).toBe(true);
    expect(marked).toEqual([]);
  });
});
