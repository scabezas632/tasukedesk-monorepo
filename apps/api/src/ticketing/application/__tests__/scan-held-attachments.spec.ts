import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import { MalwareScannerUnavailable } from '../ports/malware.scanner.js';
import { SCAN_BATCH, scanHeldTaskOf, ScanHeldAttachments } from '../scan-held-attachments.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const JANE = '00000000-0000-7000-8000-0000000000c1';
const NOW = new Date('2027-01-01T12:00:00.000Z');
const MINUTE = 60_000;
const inMinutes = (minutes: number): Date => new Date(NOW.getTime() + minutes * MINUTE);

/** What the scanner does with a file, by its content. */
type Answer = ScanStatus | Error;

/** ADR-0193 §3: the files an antivirus that did not answer left held are scanned once it does. */
describe('ScanHeldAttachments (ADR-0193 §3)', () => {
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let logger: FakeAppLogger;
  let answers: Map<string, Answer>;
  let scanned: string[];
  let scan: ScanHeldAttachments;
  let next: number;

  beforeEach(() => {
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    logger = new FakeAppLogger();
    answers = new Map();
    scanned = [];
    next = 0;
    const scanner = {
      scan: (content: Uint8Array): Promise<ScanStatus> => {
        const text = Buffer.from(content).toString();
        scanned.push(text);
        const answer = answers.get(text) ?? ScanStatus.CLEAN;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    };
    scan = new ScanHeldAttachments({ attachments, store, scanner, clock: new FakeClock(NOW), logger });
  });

  /** A file an e-mail brought, held, whose bytes are `content` (`null`: the store has none). */
  const held = async (content: string | null, answer?: Answer): Promise<string> => {
    const id = `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`;
    const file = Attachment.received(
      { id, ticketId: TICKET, messageId: MESSAGE, contactId: JANE, filename: 'Plano de Jane.pdf', type: 'pdf', size: 10, sha256: 'c'.repeat(64), scanStatus: ScanStatus.PENDING, receivedAt: inMinutes(next - 1000), derived: false },
      AttachmentLimits.DEFAULTS,
    );
    await attachments.add(expectOk(file));
    if (content !== null) await store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [Buffer.from(content)], { contentType: 'application/pdf' });
    if (content !== null && answer !== undefined) answers.set(content, answer);
    return id;
  };
  const statusOf = async (id: string): Promise<ScanStatus> => (await attachments.findById(id)).unwrap().toSnapshot().scanStatus;

  it('is one task per organization, due a minute after the file was held', () => {
    expect(scanHeldTaskOf(NOW)).toEqual({ type: 'ticketing.scan-held-attachments', payload: {}, runAt: inMinutes(1), dedupeKey: 'ticketing.scan-held-attachments' });
  });

  it('keeps what the scanner says of each held file, and looks again in 15 minutes', async () => {
    const clean = await held('clean');
    const infected = await held('infected', ScanStatus.INFECTED);
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(15)));
    expect([await statusOf(clean), await statusOf(infected)]).toEqual([ScanStatus.CLEAN, ScanStatus.INFECTED]);
  });

  it('lets the held files go as NOT_SCANNED once the installation has no antivirus', async () => {
    const file = await held('any', ScanStatus.NOT_SCANNED);
    await scan.execute(TEST_TENANT_ID);
    expect(await statusOf(file)).toBe(ScanStatus.NOT_SCANNED);
  });

  it('leaves every file held while the antivirus does not answer, asking it once, and waits a minute without spending an attempt', async () => {
    const first = await held('first', new MalwareScannerUnavailable());
    const second = await held('second');
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.deferred(inMinutes(1)));
    expect([await statusOf(first), await statusOf(second)]).toEqual([ScanStatus.PENDING, ScanStatus.PENDING]);
    expect(scanned).toEqual(['first']);
  });

  it.each([
    [1, 1],
    [4, 4],
    [15, 15],
    [600, 15],
  ])('after %i minutes waiting, waits %i more', async (waited, wait) => {
    await held('first', new MalwareScannerUnavailable());
    expect(await scan.execute(TEST_TENANT_ID, inMinutes(-waited))).toEqual(TaskOutcome.deferred(inMinutes(wait)));
  });

  it('keeps what it settled before the antivirus stopped answering, and starts the wait over', async () => {
    const first = await held('first');
    const second = await held('second', new MalwareScannerUnavailable());
    expect(await scan.execute(TEST_TENANT_ID, inMinutes(-600))).toEqual(TaskOutcome.rescheduled(inMinutes(1)));
    expect([await statusOf(first), await statusOf(second)]).toEqual([ScanStatus.CLEAN, ScanStatus.PENDING]);
  });

  it('goes on with the others when one file fails for another reason, or has no bytes', async () => {
    const broken = await held('broken', new Error('a bug'));
    const empty = await held(null);
    const fine = await held('fine');
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(1)));
    expect([await statusOf(broken), await statusOf(empty), await statusOf(fine)]).toEqual([ScanStatus.PENDING, ScanStatus.PENDING, ScanStatus.CLEAN]);
  });

  it('runs again at once when a batch was full', async () => {
    for (let index = 0; index <= SCAN_BATCH; index += 1) await held(`file ${index}`);
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(NOW));
    expect(await attachments.findHeldByScan(10)).toHaveLength(1);
  });

  it('never changes a file the retention took while it was being scanned', async () => {
    const file = await held('raced');
    const open = store.open.bind(store);
    store.open = async (key) => {
      await attachments.claimForExpiry(file);
      return open(key);
    };
    await scan.execute(TEST_TENANT_ID);
    expect(await statusOf(file)).toBe(ScanStatus.PENDING);
  });

  it('logs ids and counts only, never the name of a file', async () => {
    const infected = await held('infected', ScanStatus.INFECTED);
    await held('broken', new Error('a bug'));
    await scan.execute(TEST_TENANT_ID);
    const lines = JSON.stringify(logger.lines());
    expect(lines).toContain(infected);
    expect(lines).not.toContain('Jane');
  });
});
