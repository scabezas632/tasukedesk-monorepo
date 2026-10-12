import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryMailboxAddressDirectory } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { stubMailbox } from '../../../../test/support/email-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { PostalMimeEmailParser } from '../mime/postal-mime-email.parser.js';
import type { FetchedMail } from '../../application/ports/mailbox.js';
import type { ReceiveEmailCommand, TicketIntakeAnswer } from '../../application/ports/ticket-intake.js';
import { FULL_TEXT_FILENAME, ORIGINAL_HTML_FILENAME, ProcessInboundEmail } from '../../application/process-inbound-email.js';
import type { InboundContext } from '../../application/process-inbound-email.js';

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
  let received: ReceiveEmailCommand[];
  let answer: TicketIntakeAnswer;
  let logger: FakeAppLogger;
  let directory: InMemoryMailboxAddressDirectory;
  let process: ProcessInboundEmail;

  beforeEach(async () => {
    mails = new Map();
    marked = [];
    received = [];
    answer = { kind: 'RECEIVED', outcome: { kind: 'OPENED', ticketId: 't', messageId: 'm' } };
    logger = new FakeAppLogger();
    directory = new InMemoryMailboxAddressDirectory();
    await directory.record('m-ibu', ['soporte@ibu.example.com']);
    const mailbox = stubMailbox({
      fetch: (_, id) => Promise.resolve(mails.has(id) ? Ok(mails.get(id) as FetchedMail) : Err({ kind: 'NOT_FOUND' as const })),
      markProcessed: (_, id) => {
        marked.push(id);
        return Promise.resolve(Ok(undefined));
      },
    });
    process = new ProcessInboundEmail({ mailbox, parser: new PostalMimeEmailParser(), directory, intake: { receive: (command) => { received.push(command); return Promise.resolve(answer); } }, logger });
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
    expect(logger.infos).toEqual([{ event: 'email_ignored', fields: { mailboxId: 'm-ibu', providerMessageId: 'g3', reason } }]);
  });

  it('leaves alone what the mailbox sent itself, and what was deleted before it was read', async () => {
    arrive('g4', HUMAN, { sentByMailbox: true });
    expect((await process.execute(context, 'g4')).isOk()).toBe(true);
    expect((await process.execute(context, 'gone')).isOk()).toBe(true);
    expect(received).toEqual([]);
    expect(marked).toEqual([]);
  });

  it('labels and logs an e-mail ticketing refuses, so one message never stops the mailbox', async () => {
    answer = { kind: 'REFUSED', code: 'INVALID_TICKET_DATA' };
    arrive('g5', HUMAN);
    expect((await process.execute(context, 'g5')).isOk()).toBe(true);
    expect(marked).toEqual(['g5']);
    expect(logger.warnings).toEqual([{ event: 'email_refused', fields: { mailboxId: 'm-ibu', providerMessageId: 'g5', code: 'INVALID_TICKET_DATA' } }]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/jane|pedido|llegar/i);
  });
});
