import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemorySupportMailboxRepository } from '../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { actors, PRODUCT, stubMailbox } from '../../../../test/support/email-world.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { SupportMailbox } from '../../domain/support-mailbox.js';
import type { MailboxCursorStore, MailboxSyncState } from '../ports/mailbox-cursor.store.js';
import type { MailboxChanges, MailboxFailure } from '../ports/mailbox.js';
import { MAILBOX_POLL_DURATION } from '../email-intake.metrics.js';
import { POLL_PAUSE_MS, PollMailbox, RESYNC_DAYS } from '../poll-mailbox.js';
import type { InboundContext } from '../process-inbound-email.js';

class InMemoryCursors implements MailboxCursorStore {
  readonly states = new Map<string, MailboxSyncState>();
  get(mailboxId: string): Promise<Option<MailboxSyncState>> {
    const state = this.states.get(mailboxId);
    return Promise.resolve(state === undefined ? None : Some(state));
  }
  save(mailboxId: string, state: MailboxSyncState): Promise<void> {
    this.states.set(mailboxId, state);
    return Promise.resolve();
  }
  lastSyncOf(): Promise<ReadonlyMap<string, Date>> {
    return Promise.resolve(new Map());
  }
}

describe('PollMailbox (ADR-0048 §2: the recurring reading of one mailbox)', () => {
  let clock: FakeClock;
  let mailboxes: InMemorySupportMailboxRepository;
  let cursors: InMemoryCursors;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let changes: Result<MailboxChanges, MailboxFailure>;
  let recent: Result<MailboxChanges, MailboxFailure>;
  let processed: string[];
  let processResult: (id: string) => Result<void, MailboxFailure>;
  let poll: PollMailbox;
  let mailboxId: string;
  const contexts = (): DefaultDomainContextFactory => new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    mailboxes = new InMemorySupportMailboxRepository();
    cursors = new InMemoryCursors();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    processed = [];
    processResult = () => Ok(undefined);
    changes = Ok({ changes: [{ providerMessageId: 'a' }, { providerMessageId: 'b' }], cursor: '120' });
    recent = Ok({ changes: [{ providerMessageId: 'old' }], cursor: '500' });
    const mailbox = SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT }, contexts().create({ actor: actors.tenantAdmin })).unwrap();
    mailbox.connect('sealed' as SealedSecret, contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    mailboxId = mailbox.id;
    await cursors.save(mailboxId, { cursor: '100', lastSyncAt: new Date('2026-10-12T09:59:45.000Z') });
    poll = new PollMailbox({
      mailboxes,
      cursors,
      mailbox: stubMailbox({ changesSince: () => Promise.resolve(changes), recent: () => Promise.resolve(recent), start: () => Promise.resolve(Ok({ address: 'soporte@acme.example.com', cursor: '1' })) }),
      process: {
        execute: (_: InboundContext, id: string) => {
          processed.push(id);
          return Promise.resolve(processResult(id));
        },
      },
      contexts: contexts(),
      clock,
      logger,
      metrics,
      intervalMs: 15_000,
    });
  });

  it('times each poll by its result (SP-14), never by mailbox', async () => {
    processResult = () => {
      clock.advance({ milliseconds: 750 });
      return Ok(undefined);
    };
    await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId });
    await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId: '00000000-0000-7000-8000-00000000dead' });
    expect(metrics.observed(MAILBOX_POLL_DURATION, { result: 'NEXT' })).toEqual([1.5]);
    expect(metrics.observed(MAILBOX_POLL_DURATION, { result: 'STOPPED' })).toEqual([0]);
    expect(metrics.seriesKeys().join()).not.toContain(mailboxId);
  });

  it('reads what changed since its cursor, hands each message over in order, moves the cursor and comes back in 15 seconds', async () => {
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).toEqual({ kind: 'NEXT', at: new Date(clock.now().getTime() + 15_000) });
    expect(processed).toEqual(['a', 'b']);
    expect(cursors.states.get(mailboxId)).toEqual({ cursor: '120', lastSyncAt: clock.now() });
  });

  it('keeps the cursor when a message could not be handled, so the next run reads it again (intake is idempotent)', async () => {
    processResult = (id) => (id === 'b' ? Err({ kind: 'UNAVAILABLE' }) : Ok(undefined));
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).toEqual({ kind: 'PAUSED', until: new Date(clock.now().getTime() + 60_000) });
    expect(cursors.states.get(mailboxId)?.cursor).toBe('100');
  });

  it(`resynchronizes the unprocessed inbox of the last ${String(RESYNC_DAYS)} days when the provider no longer keeps the history, and says so`, async () => {
    changes = Err({ kind: 'CURSOR_EXPIRED' });
    expect((await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).kind).toBe('NEXT');
    expect(processed).toEqual(['old']);
    expect(cursors.states.get(mailboxId)?.cursor).toBe('500');
    expect(logger.warnings).toEqual([{ event: 'mailbox_resynchronized', fields: { mailboxId, days: RESYNC_DAYS } }]);
  });

  it('disconnects the mailbox when Google revoked the grant, and pauses without spending attempts', async () => {
    changes = Err({ kind: 'REVOKED' });
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).toEqual({ kind: 'PAUSED', until: new Date(clock.now().getTime() + POLL_PAUSE_MS) });
    expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ status: 'DISCONNECTED', disconnectReason: 'REVOKED' });
    expect(mailboxes.outbox.map((event) => event.type)).toContain('email.mailbox-disconnected');
    expect(logger.warnings.map((line) => line.event)).toEqual(['mailbox_disconnected']);
  });

  it('pauses while the mailbox is not connected, and stops for a mailbox that is gone', async () => {
    const mailbox = (await mailboxes.findById(mailboxId)).unwrap();
    mailbox.disconnect('BY_ADMIN', contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).toEqual({ kind: 'PAUSED', until: new Date(clock.now().getTime() + POLL_PAUSE_MS) });
    expect(processed).toEqual([]);
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId: '00000000-0000-7000-8000-0000000000ff' })).toEqual({ kind: 'STOPPED' });
  });

  it('waits as long as the provider asks when it is unavailable', async () => {
    const retryAt = new Date(clock.now().getTime() + 120_000);
    changes = Err({ kind: 'UNAVAILABLE', retryAt });
    expect(await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).toEqual({ kind: 'PAUSED', until: retryAt });
  });

  it('starts from where the mailbox is when it has no cursor yet', async () => {
    cursors.states.clear();
    changes = Ok({ changes: [], cursor: '7' });
    expect((await poll.execute({ tenantId: TEST_TENANT_ID, mailboxId })).kind).toBe('NEXT');
    expect(cursors.states.get(mailboxId)?.cursor).toBe('7');
  });
});
