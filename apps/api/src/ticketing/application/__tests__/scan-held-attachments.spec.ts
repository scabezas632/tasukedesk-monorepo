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
import { SCAN_ATTEMPTS, SCAN_BATCH, scanHeldTaskOf, ScanHeldAttachments } from '../scan-held-attachments.js';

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
  let clock: FakeClock;
  let answers: Map<string, Answer>;
  let scanned: string[];
  let scannedIds: string[];
  let scan: ScanHeldAttachments;
  let next: number;

  beforeEach(() => {
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    logger = new FakeAppLogger();
    clock = new FakeClock(NOW);
    answers = new Map();
    scanned = [];
    scannedIds = [];
    next = 0;
    const scanner = {
      scan: (content: Uint8Array, attachmentId: string): Promise<ScanStatus> => {
        const text = Buffer.from(content).toString();
        scanned.push(text);
        scannedIds.push(attachmentId);
        const answer = answers.get(text) ?? ScanStatus.CLEAN;
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    };
    scan = new ScanHeldAttachments({ attachments, store, scanner, clock, logger });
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

  it('keeps what the scanner says of each held file, and looks again in a minute: a customer may be waiting (ADR-0194 §5)', async () => {
    const clean = await held('clean');
    const infected = await held('infected', ScanStatus.INFECTED);
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(1)));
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

  it('reaches the other files in the next run when one takes the antivirus down each time', async () => {
    const fatal = await held('fatal', new MalwareScannerUnavailable());
    const second = await held('second');
    await scan.execute(TEST_TENANT_ID);
    clock.advance({ minutes: 1 });
    await scan.execute(TEST_TENANT_ID);
    expect([await statusOf(fatal), await statusOf(second)]).toEqual([ScanStatus.PENDING, ScanStatus.CLEAN]);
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

  it('warns that the antivirus does not answer, with how many files wait for it', async () => {
    await held('first', new MalwareScannerUnavailable());
    await held('second');
    await scan.execute(TEST_TENANT_ID);
    expect(logger.warnings).toEqual([{ event: 'malware_scanner_unavailable', fields: { held: 2 } }]);
  });

  describe('a file a working antivirus does not finish with', () => {
    const stuck = new MalwareScannerUnavailable({ onlyThisFile: true });

    it('does not hold up the newer ones, and is tried again a minute later', async () => {
      const first = await held('first', stuck);
      const second = await held('second');
      expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(1)));
      expect([await statusOf(first), await statusOf(second)]).toEqual([ScanStatus.PENDING, ScanStatus.CLEAN]);
      clock.advance({ minutes: 1 });
      expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(2)));
    });

    it('goes through as UNSCANNABLE after 5 attempts, and not one before', async () => {
      const file = await held('first', stuck);
      expect(SCAN_ATTEMPTS).toBe(5);
      for (let attempt = 1; attempt < SCAN_ATTEMPTS; attempt += 1) {
        await scan.execute(TEST_TENANT_ID);
        expect(await statusOf(file)).toBe(ScanStatus.PENDING);
        clock.advance({ minutes: 1 });
      }
      await scan.execute(TEST_TENANT_ID);
      expect(await statusOf(file)).toBe(ScanStatus.UNSCANNABLE);
      expect(logger.warnings).toContainEqual({ event: 'held_attachment_given_up', fields: { attachmentId: file, attempts: 5 } });
    });

    it('never goes through because the antivirus is down, however long', async () => {
      const file = await held('first', new MalwareScannerUnavailable());
      for (let run = 0; run < SCAN_ATTEMPTS * 3; run += 1) {
        await scan.execute(TEST_TENANT_ID);
        clock.advance({ minutes: 15 });
      }
      expect(await statusOf(file)).toBe(ScanStatus.PENDING);
    });

    it('never goes through because its bytes could not be read, however many times', async () => {
      const missing = await held(null);
      const broken = await held('broken', new Error('the store is down'));
      for (let run = 0; run < SCAN_ATTEMPTS * 3; run += 1) {
        await scan.execute(TEST_TENANT_ID);
        clock.advance({ minutes: 15 });
      }
      expect([await statusOf(missing), await statusOf(broken)]).toEqual([ScanStatus.PENDING, ScanStatus.PENDING]);
    });
  });

  it('reaches a newer file in the next run when a whole batch cannot be read', async () => {
    for (let index = 0; index < SCAN_BATCH; index += 1) await held(null);
    const newer = await held('newer');
    expect(await scan.execute(TEST_TENANT_ID)).toEqual(TaskOutcome.rescheduled(inMinutes(1)));
    expect(await statusOf(newer)).toBe(ScanStatus.PENDING);
    clock.advance({ minutes: 1 });
    await scan.execute(TEST_TENANT_ID);
    expect(await statusOf(newer)).toBe(ScanStatus.CLEAN);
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

  it('logs how many files are left, and what kind of fault a file met', async () => {
    await held('fine');
    const broken = await held('broken', new TypeError('a bug'));
    await held('later');
    await scan.execute(TEST_TENANT_ID);
    expect(logger.warnings).toContainEqual({ event: 'held_attachment_scan_failed', fields: { attachmentId: broken, errorName: 'TypeError' } });
    expect(logger.infos).toContainEqual({ event: 'held_attachments_scanned', fields: { settled: 2, left: 1 } });
  });

  it('logs ids and counts only, never the name of a file', async () => {
    const infected = await held('infected', ScanStatus.INFECTED);
    const broken = await held('broken', new Error('a bug'));
    await scan.execute(TEST_TENANT_ID);
    const lines = JSON.stringify(logger.lines());
    expect(lines).toContain(broken);
    expect(lines).not.toContain('Jane');
    expect(scannedIds).toEqual([infected, broken]); // the scanner logs what it found with the id of the file (§7)
  });
});
