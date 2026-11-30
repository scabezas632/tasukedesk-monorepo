import { linearEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LINEAR_COMMENT_REFUSED, LinearCommentRefusal } from '../linear-comment-refusal.js';
import type { LinearCommentRefusalInput } from '../linear-comment-refusal.js';
import { LinearCommentLinkInvalidError, LinearUnexpectedResponseError } from '../linear.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
/** The comment Linear named itself: a UUID of another version, in capitals. */
const REFUSED = '018F3A2B-7C4D-7E5F-8A6B-1C2D3E4F5A6B';
const NOTICE = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const input: LinearCommentRefusalInput = { ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, linearCommentId: REFUSED, noticeCommentId: NOTICE, reason: 'AUTHOR_UNMAPPED' };

/** ADR-0124 §3: a comment of Linear that cannot enter the ticket is refused once, and its notice on the issue is Tasuke's own, never imported. */
describe('LinearCommentRefusal (ADR-0124 §3)', () => {
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-webhook' } });

  it('refuses the comment with its notice pending, both ids in lower case, and records `linear.comment-refused` with ids and the reason only', () => {
    const refusal = expectOk(LinearCommentRefusal.refuse(input, system()));

    expect(refusal.toSnapshot()).toMatchObject({ ticketId: TICKET, linearCommentId: REFUSED.toLowerCase(), noticeCommentId: NOTICE, reason: 'AUTHOR_UNMAPPED', status: 'PENDING', refusedAt: clock.now(), postedAt: null });
    expect(refusal.noticePosted).toBe(false);
    const [event] = refusal.peekEvents();
    expect(event?.type).toBe(LINEAR_COMMENT_REFUSED);
    expect(event?.payload).toEqual({ refusalId: refusal.id, ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, linearCommentId: REFUSED.toLowerCase(), noticeCommentId: NOTICE, reason: 'AUTHOR_UNMAPPED' });
    expect(linearEventSchemas[LINEAR_COMMENT_REFUSED].safeParse(event?.payload).success).toBe(true);
  });

  it.each([
    ['ticketId', { ticketId: 'nope' }],
    ['productId', { productId: 'nope' }],
    ['linearIssueId', { linearIssueId: 'not an id' }],
    ['linearCommentId', { linearCommentId: 'not an id' }],
    ['noticeCommentId', { noticeCommentId: REFUSED }],
    ['reason', { reason: 'BECAUSE' as never }],
  ] as const)('refuses a refusal whose %s is not one', (field, override) => {
    expect(expectErr(LinearCommentRefusal.refuse({ ...input, ...override }, system()), LinearCommentLinkInvalidError).field).toBe(field);
  });

  it('marks its notice posted once Linear has it, recording nothing more, and refuses an answer naming another comment', () => {
    const refusal = expectOk(LinearCommentRefusal.refuse(input, system()));
    refusal.pullEvents();

    expectErr(refusal.markNoticePosted({ id: REFUSED }, system()), LinearUnexpectedResponseError);
    expect(refusal.noticePosted).toBe(false);
    expectOk(refusal.markNoticePosted({ id: NOTICE.toUpperCase() }, system()));
    expectOk(refusal.markNoticePosted({ id: NOTICE }, system()));

    expect(refusal.toSnapshot()).toMatchObject({ status: 'POSTED', postedAt: clock.now() });
    expect(refusal.peekEvents()).toEqual([]);
  });

  it('tells its own notice from the comment it refused', () => {
    const refusal = expectOk(LinearCommentRefusal.refuse(input, system()));

    expect(refusal.isNotice(NOTICE.toUpperCase())).toBe(true);
    expect(refusal.isNotice(REFUSED)).toBe(false);
  });

  it('reads a stored refusal back as it was', () => {
    const snapshot = expectOk(LinearCommentRefusal.refuse(input, system())).toSnapshot();

    expect(LinearCommentRefusal.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
  });
});
