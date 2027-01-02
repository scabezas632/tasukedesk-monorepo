import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { LINEAR_COMMENT_REFUSED, LinearCommentRefusal } from '../../../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalInput } from '../../../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalRepository } from '../../../domain/linear-comment-refusal.repository.js';

export interface LinearCommentRefusalRepositoryWorld {
  readonly repository: LinearCommentRefusalRepository;
  reset(): Promise<void>;
  /** The events written with the refusals, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const REFUSED_A = '018F3A2B-7C4D-7E5F-8A6B-1C2D3E4F5A6B';
const REFUSED_B = '018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6c';
const NOTICE_A = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const NOTICE_B = '7b8c9d0e-1f2a-4b3c-9d4e-5f6a7b8c9d0e';
const base: LinearCommentRefusalInput = {
  ticketId: '00000000-0000-7000-8000-0000000000c1',
  productId: '00000000-0000-7000-8000-0000000000a1',
  linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  linearCommentId: REFUSED_A,
  noticeCommentId: NOTICE_A,
  reason: 'AUTHOR_UNMAPPED',
};

/** The suite both the in-memory and the Mongo refusal repository must pass (ADR-0124 §3). */
export function linearCommentRefusalRepositoryContract(make: () => Promise<LinearCommentRefusalRepositoryWorld>): void {
  let world: LinearCommentRefusalRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-webhook' } }));
  const refused = (override: Partial<LinearCommentRefusalInput> = {}): LinearCommentRefusal => expectOk(LinearCommentRefusal.refuse({ ...base, ...override }, ctx()));

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None for a comment it never refused, and for a value that is no Linear id', async () => {
    expect((await world.repository.findByLinearComment(REFUSED_A)).isNone()).toBe(true);
    expect((await world.repository.findByLinearComment('not an id!')).isNone()).toBe(true);
    expect((await world.repository.findByNotice(NOTICE_A)).isNone()).toBe(true);
    expect((await world.repository.findByNotice('not an id!')).isNone()).toBe(true);
  });

  it('stores a refusal with its event and finds it by the refused comment, and apart by its notice, in any letter case', async () => {
    const refusal = refused();
    expectOk(await world.repository.save(refusal));

    const expected = { ...refusal.toSnapshot(), version: 1 };
    expect((await world.repository.findByLinearComment(REFUSED_A)).unwrap().toSnapshot()).toEqual(expected);
    expect((await world.repository.findByLinearComment(REFUSED_A.toLowerCase())).unwrap().toSnapshot()).toEqual(expected);
    expect((await world.repository.findByNotice(NOTICE_A.toUpperCase())).unwrap().toSnapshot()).toEqual(expected);
    expect((await world.repository.findByLinearComment(NOTICE_A)).isNone()).toBe(true);
    expect((await world.repository.findByNotice(REFUSED_A)).isNone()).toBe(true);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_COMMENT_REFUSED]);
  });

  it('keeps the notice posted, with no event more', async () => {
    expectOk(await world.repository.save(refused()));
    const stored = (await world.repository.findByLinearComment(REFUSED_A)).unwrap();
    expectOk(stored.markNoticePosted({ id: NOTICE_A }, ctx()));
    expectOk(await world.repository.save(stored));

    expect((await world.repository.findByLinearComment(REFUSED_A)).unwrap().toSnapshot()).toMatchObject({ status: 'POSTED', postedAt: clock.now(), version: 2 });
    expect(await world.events()).toHaveLength(1);
  });

  it('refuses a second refusal of the same comment, a second one with the same notice, and a write of a stale version', async () => {
    expectOk(await world.repository.save(refused()));
    expectErr(await world.repository.save(refused({ noticeCommentId: NOTICE_B })), ConcurrencyError);
    expectErr(await world.repository.save(refused({ linearCommentId: REFUSED_B })), ConcurrencyError);
    const first = (await world.repository.findByLinearComment(REFUSED_A)).unwrap();
    const second = (await world.repository.findByLinearComment(REFUSED_A)).unwrap();
    expectOk(first.markNoticePosted({ id: NOTICE_A }, ctx()));
    expectOk(await world.repository.save(first));
    expectOk(second.markNoticePosted({ id: NOTICE_A }, ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect(await world.events()).toHaveLength(1);
  });

  it('answers each lookup unambiguously when one refusal\'s notice is another refusal\'s refused comment (Tasuke\'s own notice refused by a race)', async () => {
    expectOk(await world.repository.save(refused()));
    expectOk(await world.repository.save(refused({ linearCommentId: NOTICE_A, noticeCommentId: NOTICE_B })));

    expect((await world.repository.findByNotice(NOTICE_A)).unwrap().toSnapshot()).toMatchObject({ linearCommentId: REFUSED_A.toLowerCase(), noticeCommentId: NOTICE_A });
    expect((await world.repository.findByLinearComment(NOTICE_A)).unwrap().toSnapshot()).toMatchObject({ linearCommentId: NOTICE_A, noticeCommentId: NOTICE_B });
  });

  it('keeps each organization apart: another one may refuse the same comment ids', async () => {
    expectOk(await world.repository.save(refused()));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByLinearComment(REFUSED_A)).isNone()).toBe(true);
      expectOk(await world.repository.save(refused()));
    });
    expect((await world.repository.findByLinearComment(REFUSED_A)).unwrap().toSnapshot().reason).toBe('AUTHOR_UNMAPPED');
  });

  it('answers the notices of a ticket and forgets its refusals, of its own organization only (ADR-0191 §7)', async () => {
    expectOk(await world.repository.save(refused()));
    expect(await world.repository.noticesOfTicket(base.ticketId)).toEqual([NOTICE_A]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.repository.noticesOfTicket(base.ticketId)).toEqual([]);
      await world.repository.forgetTicket(base.ticketId);
    });
    expect((await world.repository.findByLinearComment(REFUSED_A)).isSome()).toBe(true);
    await world.repository.forgetTicket(base.ticketId);
    expect((await world.repository.findByLinearComment(REFUSED_A)).isNone()).toBe(true);
  });
}
