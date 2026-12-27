import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { COMMON_REPLY_REQUESTED, CommonReply } from '../../../domain/common-reply.js';
import type { CommonReplyGroup } from '../../../domain/common-reply.js';
import type { CommonReplyRepository } from '../../../domain/common-reply.repository.js';

export interface CommonReplyRepositoryWorld {
  readonly repository: CommonReplyRepository;
  reset(): Promise<void>;
  /** The events written with the records, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
const BULLETIN = '00000000-0000-7000-8000-0000000000d2';
const SOURCE = '00000000-0000-7000-8000-0000000000f1';
const [T1, T2, T3] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000a3'];
const M1 = '00000000-0000-7000-8000-0000000000c1';
const M3 = '00000000-0000-7000-8000-0000000000c3';

/** The suite both the in-memory and the Mongo common reply repository must pass (ADR-0076 §4). */
export function commonReplyRepositoryContract(make: () => Promise<CommonReplyRepositoryWorld>): void {
  let world: CommonReplyRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const requested = (group: CommonReplyGroup = { kind: 'RELATED', ticketId: T1 }, body = 'The outage is over'): CommonReply =>
    expectOk(CommonReply.request({ productId: PRODUCT, ownerTeamId: TEAM, group, sourceTicketId: T1, authorId: AGENT, body, attachmentIds: [SOURCE], ticketIds: [T1, T2, T3] }, ctx()));
  const reload = async (id: string): Promise<CommonReply> => (await world.repository.findById(id)).unwrap();

  it('stores a new record with its event (ids only) and reads it back', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    expect((await reload(reply.id)).toSnapshot()).toEqual({ ...reply.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: COMMON_REPLY_REQUESTED, payload: { commonReplyId: reply.id, productId: PRODUCT, ticketCount: 3 } }]);
  });

  it('finds the records that hold a file as a source or as a ticket\'s copy, in its own organization only', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    const copy = reply.ticket(T2)?.attachmentIds[0] as string;
    const idsOf = async (files: readonly string[]) => (await world.repository.findHoldingFiles(files)).map((found) => found.id);

    expect(await idsOf([SOURCE])).toEqual([reply.id]);
    expect(await idsOf([copy])).toEqual([reply.id]);
    expect(await idsOf(['00000000-0000-7000-8000-0000000000f9'])).toEqual([]);
    expect(await idsOf([])).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => idsOf([SOURCE]))).toEqual([]);
  });

  it('keeps the format of the text: a MARKDOWN body with its references (ADR-0087 §1)', async () => {
    const body = `**Fixed** ![the new screen](attachment:${SOURCE})`;
    const reply = expectOk(
      CommonReply.request({ productId: PRODUCT, ownerTeamId: TEAM, group: { kind: 'RELATED', ticketId: T1 }, sourceTicketId: T1, authorId: AGENT, body, bodyFormat: 'MARKDOWN', attachmentIds: [SOURCE], ticketIds: [T1] }, ctx()),
    );
    expectOk(await world.repository.save(reply));
    expect((await reload(reply.id)).toSnapshot()).toMatchObject({ body, bodyFormat: 'MARKDOWN' });
  });

  it('keeps the bulletin a group is of, and the ticket it was written from (ADR-0173 §5)', async () => {
    const reply = requested({ kind: 'BULLETIN', bulletinId: BULLETIN, ticketId: T1 });
    expectOk(await world.repository.save(reply));
    expect((await reload(reply.id)).toSnapshot().group).toEqual({ kind: 'BULLETIN', bulletinId: BULLETIN, ticketId: T1 });
  });

  it('keeps every result of a ticket, the release and the undo', async () => {
    const reply = requested({ kind: 'ESCALATION', escalationId: ESCALATION }, '');
    expectOk(await world.repository.save(reply));
    const loaded = await reload(reply.id);
    loaded.prepare(T1, M1);
    loaded.skip(T2, 'REPLY_NOT_ALLOWED');
    loaded.prepare(T3, M3);
    loaded.release(new Date('2026-10-21T12:00:10.000Z'), clock.now());
    expectOk(await world.repository.save(loaded));
    const released = await reload(reply.id);
    expect(released.toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
    expectOk(released.cancel(AGENT, clock.now()));
    released.settle(T1, 'SENT');
    released.settle(T3, 'CANCELLED');
    expectOk(await world.repository.save(released));
    expect((await reload(reply.id)).toSnapshot()).toMatchObject({
      version: 3,
      status: 'CANCELLED',
      group: { kind: 'ESCALATION', escalationId: ESCALATION },
      body: '',
      tickets: [
        { ticketId: T1, result: { status: 'SENT', messageId: M1 } },
        { ticketId: T2, result: { status: 'SKIPPED', code: 'REPLY_NOT_ALLOWED' } },
        { ticketId: T3, result: { status: 'CANCELLED', messageId: M3 } },
      ],
    });
  });

  it('keeps a failed record and the outcomes of its withdrawn replies', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    const loaded = await reload(reply.id);
    loaded.prepare(T1, M1);
    loaded.prepare(T2, M3);
    loaded.fail(new Date('2026-10-21T13:00:00.000Z'));
    loaded.settle(T1, 'FAILED');
    loaded.settle(T2, 'MISSING');
    expectOk(await world.repository.save(loaded));
    const failed = await reload(reply.id);
    expect(failed.toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
    expect(failed.toSnapshot()).toMatchObject({
      status: 'FAILED',
      failedAt: new Date('2026-10-21T13:00:00.000Z'),
      tickets: [{ result: { status: 'FAILED', messageId: M1 } }, { result: { status: 'MISSING', messageId: M3 } }, { result: { status: 'CANCELLED', messageId: null } }],
    });
  });

  it('touches the record only while it is RELEASED, leaving its version and its content', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    expect(await world.repository.touchReleased(reply.id)).toBe(false); // preparing
    const loaded = await reload(reply.id);
    for (const ticketId of [T1, T2, T3]) loaded.prepare(ticketId, M1);
    loaded.release(clock.now(), clock.now());
    expectOk(await world.repository.save(loaded));
    expect(await world.repository.touchReleased(reply.id.toUpperCase())).toBe(true);
    expect((await reload(reply.id)).toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
    const cancelled = await reload(reply.id);
    expectOk(cancelled.cancel(AGENT, clock.now()));
    expectOk(await world.repository.save(cancelled));
    expect(await world.repository.touchReleased(reply.id)).toBe(false);
    expect(await world.repository.touchReleased('not-an-id')).toBe(false);
  });

  it('keeps a ticket cancelled before it got a reply', async () => {
    const reply = requested();
    expectOk(reply.cancel(AGENT, clock.now()));
    expectOk(await world.repository.save(reply));
    expect((await reload(reply.id)).toSnapshot().tickets.map((ticket) => ticket.result)).toEqual([1, 2, 3].map(() => ({ status: 'CANCELLED', messageId: null })));
  });

  // ADR-0095 §2 (REPLY_PENDING), ADR-0076 §4: a common reply still preparing holds the tickets it has not settled, so none of them may move meanwhile.
  it('says whether a common reply is still preparing a reply for a ticket, in its own organization only', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    const T4 = '00000000-0000-7000-8000-0000000000a4';
    expect(await world.repository.hasPreparingReplyFor(T1)).toBe(true); // not processed yet
    expect(await world.repository.hasPreparingReplyFor(T1.toUpperCase())).toBe(true);
    expect(await world.repository.hasPreparingReplyFor(T4)).toBe(false); // not one of its tickets
    expect(await world.repository.hasPreparingReplyFor('IBU-1042')).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, () => world.repository.hasPreparingReplyFor(T1))).toBe(false);

    const loaded = await reload(reply.id);
    loaded.prepare(T1, M1); // written and held: still on its way
    loaded.skip(T2, 'REPLY_NOT_ALLOWED'); // left out: nothing will leave
    expectOk(await world.repository.save(loaded));
    expect(await world.repository.hasPreparingReplyFor(T1)).toBe(true);
    expect(await world.repository.hasPreparingReplyFor(T2)).toBe(false);
    expect(await world.repository.hasPreparingReplyFor(T3)).toBe(true);

    const released = await reload(reply.id);
    released.prepare(T3, M3);
    released.release(clock.now(), clock.now()); // from here on the replies are SCHEDULED messages of their tickets
    expectOk(await world.repository.save(released));
    expect(await world.repository.hasPreparingReplyFor(T1)).toBe(false);
    expect(await world.repository.hasPreparingReplyFor(T3)).toBe(false);
  });

  it('refuses a stale write with ConcurrencyError and writes nothing', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    const [first, second] = [await reload(reply.id), await reload(reply.id)];
    first.prepare(T1, M1);
    expectOk(await world.repository.save(first));
    second.skip(T1, 'REPLY_NOT_ALLOWED');
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload(reply.id)).ticket(T1)?.result).toEqual({ status: 'PREPARED', messageId: M1 });
  });

  it('refuses a second insert of the same record', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    expectErr(await world.repository.save(CommonReply.fromSnapshot(reply.toSnapshot())), ConcurrencyError);
  });

  it('finds a record by its id in any letter case', async () => {
    const reply = CommonReply.fromSnapshot({ ...requested().toSnapshot(), id: '00000000-0000-7000-8000-0000000000fe' }); // an id with letters
    expectOk(await world.repository.save(reply));
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000FE')).unwrap().id).toBe(reply.id);
  });

  it('answers None for an unknown id and for a value that is not an id', async () => {
    expect((await world.repository.findById(M1)).isNone()).toBe(true);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
  });

  it('never shows a record of another tenant (ADR-0030)', async () => {
    const reply = requested();
    expectOk(await world.repository.save(reply));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(reply.id)).isNone()).toBe(true);
    });
  });
}
