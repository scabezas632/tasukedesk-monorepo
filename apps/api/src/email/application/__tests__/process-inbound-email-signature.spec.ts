import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryMailboxAddressDirectory } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { InMemoryIntakeFailures, stubMailbox } from '../../../../test/support/email-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { EMAIL_BODY_CLEANED, EMAIL_SIGNATURES_DETECTED } from '../email-intake.metrics.js';
import { MAX_BODY } from '../inbound-rules.js';
import type { ParsedEmail } from '../ports/inbound-email-parser.js';
import type { ReceiveEmailCommand } from '../ports/ticket-intake.js';
import { ProcessInboundEmail } from '../process-inbound-email.js';
import type { InboundContext } from '../process-inbound-email.js';

const context: InboundContext = {
  tenantId: TEST_TENANT_ID,
  access: { tenantId: TEST_TENANT_ID, mailboxId: 'm-ibu', refreshToken: 'sealed' as SealedSecret },
  mailboxId: 'm-ibu',
  mailboxAddress: 'soporte@ibu.example.com',
  routes: [{ mailboxId: 'm-ibu', productId: 'p-ibu', addresses: ['soporte@ibu.example.com'] }],
};

const TEXT = 'Hola, no puedo entrar.\n\n-- \nJane Doe\n+56 9 1234 5678\n[image: Logo]\n\nEl lun escribió:\n> hi';
const LOGO = '[image: Logo]';
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const noReport = (): Promise<never> => Promise.reject(new Error('no delivery report in these tests'));

const parsedOf = (overrides: Partial<ParsedEmail> = {}): ParsedEmail => ({
  messageId: 'signed@example.org',
  inReplyTo: [],
  references: [],
  from: { address: 'jane@example.org', name: 'Jane Doe' },
  to: [{ address: 'soporte@ibu.example.com', name: null }],
  cc: [],
  subject: 'No puedo entrar',
  autoSubmitted: null,
  precedence: null,
  deliveryReport: false,
  authenticationResults: [],
  text: TEXT,
  html: null,
  quoteStart: TEXT.indexOf('El lun'),
  attachments: [
    { filename: 'logo.png', content: png, contentId: 'ii_logo01', inline: true },
    { filename: 'factura.pdf', content: pdf, contentId: null, inline: false },
  ],
  signatureStart: TEXT.indexOf('-- '),
  signatureSource: 'html',
  inlineImages: [{ start: TEXT.indexOf(LOGO), length: LOGO.length, contentId: 'ii_logo01' }],
  links: [],
  tables: [],
  quotedMessages: [],
  forwardsQuoted: false,
  cleaning: { links: 2, phones: 1, images: 1 },
  ...overrides,
});

describe('ProcessInboundEmail: the signature and the inline images of an e-mail (ADR-0073 §1, §2, §5)', () => {
  let parsed: ParsedEmail;
  let received: ReceiveEmailCommand[];
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let process: ProcessInboundEmail;

  beforeEach(async () => {
    parsed = parsedOf();
    received = [];
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    const directory = new InMemoryMailboxAddressDirectory();
    await directory.record('m-ibu', ['soporte@ibu.example.com']);
    const mailbox = stubMailbox({
      fetch: (_, id) => Promise.resolve(Ok({ providerMessageId: id, threadId: `thr-${id}`, raw: new Uint8Array(), spam: false, sentByMailbox: false, processed: false })),
      markProcessed: () => Promise.resolve(Ok(undefined)),
      markQuarantined: () => Promise.resolve(Ok(undefined)),
    });
    const intake = {
      receive: (command: ReceiveEmailCommand) => {
        received.push(command);
        return Promise.resolve({ kind: 'RECEIVED' as const, outcome: { kind: 'OPENED' as const, ticketId: 't', messageId: 'm' } });
      },
    };
    process = new ProcessInboundEmail({
      mailbox, parser: { parse: () => Promise.resolve(parsed) }, directory, intake, logger, metrics, failures: new InMemoryIntakeFailures(), clock: new FakeClock(), faults: { isTransient: () => false },
      deliveryReports: { parser: { parse: noReport }, sends: { sendOf: noReport, find: noReport }, replies: { record: noReport } },
    });
  });

  it('hands ticketing where the signature starts and each marker with the Content-ID of its image, and says which files are inline', async () => {
    expect((await process.execute(context, 'g1')).isOk()).toBe(true);
    const [command] = received;
    expect(command).toMatchObject({ body: TEXT, quoteStart: TEXT.indexOf('El lun'), signatureStart: TEXT.indexOf('-- '), inlineImages: [{ start: TEXT.indexOf(LOGO), length: LOGO.length, contentId: 'ii_logo01' }] });
    expect(command?.files.map((file) => [file.filename, file.contentId, file.inline, file.derived])).toEqual([
      ['logo.png', 'ii_logo01', true, false],
      ['factura.pdf', null, false, false],
    ]);
  });

  it('logs which signal found the signature and counts what the cleaning removed: never the text', async () => {
    await process.execute(context, 'g1');
    expect(logger.infos).toEqual([{ event: 'signature_detected', fields: { mailboxId: 'm-ibu', providerMessageId: 'g1', source: 'html' } }]);
    expect(metrics.count(EMAIL_SIGNATURES_DETECTED, { source: 'html' })).toBe(1);
    expect([metrics.count(EMAIL_BODY_CLEANED, { kind: 'link' }), metrics.count(EMAIL_BODY_CLEANED, { kind: 'phone' }), metrics.count(EMAIL_BODY_CLEANED, { kind: 'image' })]).toEqual([2, 1, 1]);
    expect(JSON.stringify(logger.lines())).not.toMatch(/jane|1234|logo|entrar/i);
  });

  it('logs and counts nothing for an e-mail without a signature or cleaning', async () => {
    parsed = parsedOf({ signatureStart: null, signatureSource: null, cleaning: { links: 0, phones: 0, images: 0 } });
    await process.execute(context, 'g1');
    expect(received[0]?.signatureStart).toBeNull();
    expect(logger.infos).toEqual([]);
    expect(metrics.seriesKeys().filter((key) => key.includes('signature') || key.includes('cleaned'))).toEqual([]);
  });

  it('drops a signature that does not start before the quote', async () => {
    parsed = parsedOf({ signatureStart: TEXT.indexOf('> hi') });
    await process.execute(context, 'g1');
    expect(received[0]?.signatureStart).toBeNull();
  });

  it('drops the offsets the cut of a long body leaves out (ADR-0048 §6), and keeps the ones before it', async () => {
    const head = 'Hola [image: A]\n';
    const tail = '\n-- \nJane\n[image: B]\n\nEl lun escribió:\n> hi';
    const text = `${head}${'x'.repeat(MAX_BODY)}${tail}`;
    const a = { start: head.indexOf('[image: A]'), length: 10, contentId: 'a' };
    const b = { start: text.indexOf('[image: B]'), length: 10, contentId: 'b' };
    parsed = parsedOf({ text, quoteStart: text.indexOf('El lun'), signatureStart: text.indexOf('-- '), inlineImages: [a, b] });
    await process.execute(context, 'g1');
    const [command] = received;
    expect(command?.truncated).toBe(true);
    expect(command).toMatchObject({ quoteStart: null, signatureStart: null, inlineImages: [a] });
  });

  it('hands ticketing the link marks before the cut of a long body, and drops the ones the cut leaves out or splits (ADR-0108 §4)', async () => {
    const head = 'Usa el enlace <https://x.example/a>\n';
    const room = MAX_BODY - '\n\n[…]'.length;
    const split = 'ver <https://x.example/b>';
    const text = `${head}${'x'.repeat(room - head.length - 8)}${split}${'y'.repeat(100)}\nla web <https://x.example/c>`;
    const a = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 22, href: 'https://x.example/a' };
    const b = { start: text.indexOf(split), length: 3, hiddenStart: text.indexOf(split) + 3, hiddenLength: 22, href: 'https://x.example/b' };
    const c = { start: text.indexOf('la web'), length: 6, hiddenStart: text.indexOf('la web') + 6, hiddenLength: 22, href: 'https://x.example/c' };
    parsed = parsedOf({ text, quoteStart: null, signatureStart: null, inlineImages: [], links: [a, b, c] });
    await process.execute(context, 'g1');
    const [command] = received;
    expect(command?.truncated).toBe(true);
    expect(command?.links).toEqual([a]);
  });

  it('hands ticketing every link mark of a body that fits', async () => {
    const text = 'Usa el enlace <https://x.example/a>';
    const a = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 22, href: 'https://x.example/a' };
    parsed = parsedOf({ text, quoteStart: null, signatureStart: null, inlineImages: [], links: [a] });
    await process.execute(context, 'g1');
    expect(received[0]?.links).toEqual([a]);
  });

  it('drops a marker the cut splits, which no longer reads as the marker', async () => {
    const room = MAX_BODY - '\n\n[…]'.length;
    const text = `${'x'.repeat(room - 4)}[image: C]${'y'.repeat(100)}`;
    parsed = parsedOf({ text, quoteStart: null, signatureStart: null, inlineImages: [{ start: room - 4, length: 10, contentId: 'c' }] });
    await process.execute(context, 'g1');
    expect(received[0]?.inlineImages).toEqual([]);
  });

  it('hands ticketing the table marks before the cut of a long body, and drops the ones the cut leaves out or splits (ADR-0137 §5)', async () => {
    const table = 'a   b\n1   2';
    const room = MAX_BODY - '\n\n[…]'.length;
    const text = `${table}\n\n${'x'.repeat(room - 20)}\n\n${table}${'y'.repeat(100)}\n\n${table}`;
    const first = { start: 0, length: table.length };
    const split = { start: text.indexOf(table, 10), length: table.length };
    const last = { start: text.lastIndexOf(table), length: table.length };
    parsed = parsedOf({ text, quoteStart: null, signatureStart: null, inlineImages: [], tables: [first, split, last] });
    await process.execute(context, 'g1');
    const [command] = received;
    expect(command?.truncated).toBe(true);
    expect(command?.tables).toEqual([first]);
  });

  it('hands ticketing every table mark of a body that fits, and none for a body with no table', async () => {
    const text = 'Datos:\n\na   b\n1   2';
    const mark = { start: 8, length: 11 };
    parsed = parsedOf({ text, quoteStart: null, signatureStart: null, inlineImages: [], tables: [mark] });
    await process.execute(context, 'g1');
    parsed = parsedOf({ text: 'Hola', quoteStart: null, signatureStart: null, inlineImages: [] });
    await process.execute(context, 'g2');
    expect(received.map((command) => command.tables)).toEqual([[mark], []]);
  });

  describe('the messages the e-mail quotes (ADR-0167 §1)', () => {
    const chain = (text: string) => {
      const [first, second] = [text.indexOf('El lun'), text.indexOf('El dom')];
      return [
        { start: first, length: second - first, textStart: first + 17, depth: 1, author: null, date: { start: first + 3, length: 3 } },
        { start: second, length: text.length - second, textStart: second + 17, depth: 1, author: null, date: null },
      ];
    };

    it('hands them to ticketing as they were measured', async () => {
      const text = 'Hola\n\nEl lun escribió:\n> hi\n\nEl dom escribió:\n> yo';
      parsed = parsedOf({ text, quoteStart: 6, signatureStart: null, inlineImages: [], quotedMessages: chain(text), forwardsQuoted: true });
      await process.execute(context, 'g1');
      expect(received[0]).toMatchObject({ quotedMessages: chain(text), forwardsQuoted: true });
    });

    it('keeps the ones that start before the cut of a long body, the last one to its end, and none when the cut comes first', async () => {
      const text = `Hola\n\nEl lun escribió:\n> ${'x'.repeat(MAX_BODY)}\n\nEl dom escribió:\n> yo`;
      parsed = parsedOf({ text, quoteStart: 6, signatureStart: null, inlineImages: [], quotedMessages: chain(text) });
      await process.execute(context, 'g1');
      const body = received[0]?.body ?? '';
      expect(received[0]?.quotedMessages).toEqual([{ ...chain(text)[0], length: body.length - 6 }]);
      const late = `${'x'.repeat(MAX_BODY)}\n\nEl lun escribió:\n> hi\n\nEl dom escribió:\n> yo`;
      parsed = parsedOf({ text: late, quoteStart: null, signatureStart: null, inlineImages: [], quotedMessages: chain(late) });
      await process.execute(context, 'g2');
      expect(received[1]?.quotedMessages).toEqual([]);
    });
  });
});
