import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { LINEAR_COMMENT_IMPORTED, LINEAR_COMMENT_POSTED, LinearCommentLink } from '../../../domain/linear-comment-link.js';
import type { LinearCommentLinkReservation } from '../../../domain/linear-comment-link.js';
import type { LinearCommentLinkRepository } from '../../../domain/linear-comment-link.repository.js';

export interface LinearCommentLinkRepositoryWorld {
  readonly repository: LinearCommentLinkRepository;
  reset(): Promise<void>;
  /** The events written with the links, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const MESSAGE_A = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE_B = '00000000-0000-7000-8000-0000000000f2';
const COMMENT_A = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const COMMENT_B = '7b8c9d0e-1f2a-4b3c-9d4e-5f6a7b8c9d0e';
const base: LinearCommentLinkReservation = {
  ticketId: '00000000-0000-7000-8000-0000000000c1',
  productId: '00000000-0000-7000-8000-0000000000a1',
  messageId: MESSAGE_A,
  visibility: 'PUBLIC',
  linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  linearCommentId: COMMENT_A,
};

/** The suite both the in-memory and the Mongo comment link repository must pass (ADR-0124 §4, §5). */
export function linearCommentLinkRepositoryContract(make: () => Promise<LinearCommentLinkRepositoryWorld>): void {
  let world: LinearCommentLinkRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-comment' } }));
  const reserved = (override: Partial<LinearCommentLinkReservation> = {}): LinearCommentLink => expectOk(LinearCommentLink.reserve({ ...base, ...override }, ctx()));
  const byMessage = async (messageId = MESSAGE_A): Promise<LinearCommentLink> => (await world.repository.findByMessage(messageId)).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None for a message without a comment, a comment without a message, and values that are no ids', async () => {
    expect((await world.repository.findByMessage(MESSAGE_A)).isNone()).toBe(true);
    expect((await world.repository.findByLinearComment(COMMENT_A)).isNone()).toBe(true);
    expect((await world.repository.findByMessage('not-an-id')).isNone()).toBe(true);
    expect((await world.repository.findByLinearComment('not an id')).isNone()).toBe(true);
  });

  it('stores a pending reservation without an event and reads it back whole, by its message and by its comment', async () => {
    const link = reserved({ visibility: 'INTERNAL' });
    const expected = { ...link.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(link));

    expect((await byMessage(MESSAGE_A.toUpperCase())).toSnapshot()).toEqual(expected);
    expect((await world.repository.findByLinearComment(COMMENT_A)).unwrap().toSnapshot()).toEqual(expected);
    expect(await world.events()).toEqual([]);
  });

  it('keeps the posted comment with its event', async () => {
    expectOk(await world.repository.save(reserved()));
    const link = await byMessage();
    expectOk(link.markPosted({ id: COMMENT_A }, ctx()));
    expectOk(await world.repository.save(link));

    expect((await byMessage()).toSnapshot()).toMatchObject({ status: 'POSTED', postedAt: clock.now(), version: 2 });
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_COMMENT_POSTED]);
  });

  it('keeps a comment of Linear imported as a message, with an id Linear chose (any UUID, any case), found by that id in any case', async () => {
    const linearId = '018F3A2B-7C4D-7E5F-8A6B-1C2D3E4F5A6B';
    expectOk(await world.repository.save(expectOk(LinearCommentLink.imported({ ...base, messageId: MESSAGE_B, visibility: 'INTERNAL', linearCommentId: linearId, reason: 'NOTE' }, ctx()))));

    const found = (await world.repository.findByLinearComment(linearId)).unwrap();
    expect(found.toSnapshot()).toMatchObject({ messageId: MESSAGE_B, origin: 'LINEAR', status: 'POSTED', linearCommentId: linearId.toLowerCase() });
    expect((await world.repository.findByLinearComment(linearId.toLowerCase())).isSome()).toBe(true);
    expect((await byMessage(MESSAGE_B)).origin).toBe('LINEAR');
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_COMMENT_IMPORTED]);
  });

  it('refuses a second link of the same message, a second link of the same comment, and a write of a stale version', async () => {
    expectOk(await world.repository.save(reserved()));
    expectErr(await world.repository.save(reserved({ linearCommentId: COMMENT_B })), ConcurrencyError);
    expectErr(await world.repository.save(reserved({ messageId: MESSAGE_B })), ConcurrencyError);

    const first = await byMessage();
    const second = await byMessage();
    expectOk(first.markPosted({ id: COMMENT_A }, ctx()));
    expectOk(await world.repository.save(first));
    expectOk(second.markPosted({ id: COMMENT_A }, ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_COMMENT_POSTED]);
    expect((await world.repository.findByMessage(MESSAGE_B)).isNone()).toBe(true);
  });

  it('keeps each message apart, and each organization apart', async () => {
    expectOk(await world.repository.save(reserved()));
    expectOk(await world.repository.save(reserved({ messageId: MESSAGE_B, linearCommentId: COMMENT_B })));

    expect((await byMessage(MESSAGE_B)).linearCommentId).toBe(COMMENT_B);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByMessage(MESSAGE_A)).isNone()).toBe(true);
      expect((await world.repository.findByLinearComment(COMMENT_A)).isNone()).toBe(true);
    });
  });

  it('keeps the uniqueness of a message and of a comment per organization: another one may pair the same ids', async () => {
    expectOk(await world.repository.save(reserved()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expectOk(await world.repository.save(reserved()));
      expect((await world.repository.findByMessage(MESSAGE_A)).isSome()).toBe(true);
      expect((await world.repository.findByLinearComment(COMMENT_A)).isSome()).toBe(true);
    });
    expect((await byMessage()).linearCommentId).toBe(COMMENT_A);
  });

  it('keeps a pair reserved again with its new issue and comment, and finds it by the new comment only', async () => {
    expectOk(await world.repository.save(reserved()));
    const link = await byMessage();
    expectOk(link.reserveAgain({ linearIssueId: '4a3c2d1e-6f70-4b8c-9d0e-1f2a3b4c5d6e', visibility: 'PUBLIC', linearCommentId: COMMENT_B }, ctx()));
    expectOk(await world.repository.save(link));

    expect((await byMessage()).toSnapshot()).toMatchObject({ linearCommentId: COMMENT_B, linearIssueId: '4a3c2d1e-6f70-4b8c-9d0e-1f2a3b4c5d6e', status: 'PENDING', version: 2 });
    expect((await world.repository.findByLinearComment(COMMENT_A)).isNone()).toBe(true);
    expect((await world.repository.findByLinearComment(COMMENT_B)).isSome()).toBe(true);
  });

  it('answers and forgets what Tasuke posted of some messages and of a ticket, never what came from Linear as Tasuke\'s, nor another organization\'s (ADR-0191 §7)', async () => {
    const otherTicket = '00000000-0000-7000-8000-0000000000c2';
    const imported = '8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f';
    expectOk(await world.repository.save(reserved()));
    expectOk(await world.repository.save(expectOk(LinearCommentLink.imported({ ...base, messageId: MESSAGE_B, linearCommentId: imported, reason: 'NOTE' }, ctx()))));
    expectOk(await world.repository.save(reserved({ ticketId: otherTicket, messageId: '00000000-0000-7000-8000-0000000000f3', linearCommentId: COMMENT_B })));

    expect(await world.repository.postedOfTicket(base.ticketId)).toEqual([COMMENT_A]);
    expect(await world.repository.ofMessages([MESSAGE_A, MESSAGE_B, 'not-an-id'])).toEqual([{ ticketId: base.ticketId, linearIssueId: base.linearIssueId, linearCommentId: COMMENT_A }]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect(await world.repository.postedOfTicket(base.ticketId)).toEqual([]);
      expect(await world.repository.ofMessages([MESSAGE_A])).toEqual([]);
      await world.repository.forgetTicket(base.ticketId);
      await world.repository.forgetComments([COMMENT_A]);
    });
    expect((await world.repository.findByLinearComment(COMMENT_A)).isSome()).toBe(true);

    await world.repository.forgetComments([COMMENT_A.toUpperCase()]);
    expect((await world.repository.findByLinearComment(COMMENT_A)).isNone()).toBe(true);
    await world.repository.forgetTicket(base.ticketId);
    expect((await world.repository.findByLinearComment(imported)).isNone()).toBe(true);
    expect((await world.repository.findByLinearComment(COMMENT_B)).isSome()).toBe(true);
  });
}
