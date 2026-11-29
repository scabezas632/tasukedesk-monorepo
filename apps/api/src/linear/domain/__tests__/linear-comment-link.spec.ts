import { linearEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LINEAR_COMMENT_IMPORTED, LINEAR_COMMENT_POSTED, LinearCommentLink } from '../linear-comment-link.js';
import type { LinearCommentLinkImport, LinearCommentLinkReservation } from '../linear-comment-link.js';
import { LinearCommentLinkInvalidError, LinearUnexpectedResponseError } from '../linear.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const COMMENT = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const OTHER_ISSUE = '4a3c2d1e-6f70-4b8c-9d0e-1f2a3b4c5d6e';
const OTHER_COMMENT = '7b8c9d0e-1f2a-4b3c-9d4e-5f6a7b8c9d0e';
const reservation: LinearCommentLinkReservation = { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC', linearIssueId: ISSUE, linearCommentId: COMMENT };

describe('LinearCommentLink (ADR-0124 §4, §5)', () => {
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-comment' } });

  it('reserves the comment of a message as pending, with the id Linear is asked to use, and records nothing yet', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));

    expect(link.toSnapshot()).toMatchObject({ ...reservation, origin: 'TASUKE', status: 'PENDING', reservedAt: clock.now(), postedAt: null });
    expect(link.posted).toBe(false);
    expect(link.peekEvents()).toEqual([]);
  });

  it('keeps every id in canonical form: a message id in capitals and a comment id in capitals are the same ones', () => {
    const link = expectOk(LinearCommentLink.reserve({ ...reservation, messageId: MESSAGE.toUpperCase(), linearCommentId: COMMENT.toUpperCase() }, system()));

    expect(link.toSnapshot()).toMatchObject({ messageId: MESSAGE, linearCommentId: COMMENT });
  });

  it.each([
    ['a ticket id that is no UUID', { ticketId: 'TI-1' }, 'ticketId'],
    ['a product id that is no UUID', { productId: 'product 1' }, 'productId'],
    ['a message id that is no UUID', { messageId: 'message-1' }, 'messageId'],
    ['an issue id that is not a Linear id', { linearIssueId: 'issue one' }, 'linearIssueId'],
    ['a comment id that is no UUID v4', { linearCommentId: '00000000-0000-7000-8000-0000000000d1' }, 'linearCommentId'],
    ['a visibility of no message', { visibility: 'SECRET' as never }, 'visibility'],
  ] as const)('refuses to reserve %s, as a Result', (_, override, field) => {
    const error = expectErr(LinearCommentLink.reserve({ ...reservation, ...override }, system()), LinearCommentLinkInvalidError);

    expect(error.field).toBe(field);
  });

  it('marks it posted once, recording `linear.comment-posted` with ids and the visibility only', () => {
    const link = expectOk(LinearCommentLink.reserve({ ...reservation, visibility: 'INTERNAL' }, system()));
    clock.advance({ seconds: 5 });

    expectOk(link.markPosted({ id: COMMENT }, system()));
    expectOk(link.markPosted({ id: COMMENT }, system()));

    expect(link.posted).toBe(true);
    expect(link.toSnapshot()).toMatchObject({ status: 'POSTED', postedAt: clock.now(), linearCommentId: COMMENT });
    const events = link.pullEvents();
    expect(events.map((event) => event.type)).toEqual([LINEAR_COMMENT_POSTED]);
    const payload = linearEventSchemas[LINEAR_COMMENT_POSTED].parse(events[0]?.payload);
    expect(payload).toEqual({ commentLinkId: link.id, ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: COMMENT });
  });

  it('refuses an answer of Linear with another comment id or one that is no id, and stays pending', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));

    expectErr(link.markPosted({ id: 'a7b8c9d0-1e2f-4a3b-8c4d-5e6f7a8b9c0d' }, system()), LinearUnexpectedResponseError);
    expectErr(link.markPosted({ id: 'not an id' }, system()), LinearUnexpectedResponseError);

    expect(link.posted).toBe(false);
    expect(link.peekEvents()).toEqual([]);
  });

  it('refuses, once posted, an answer naming another comment or no id: an Ok means Linear has the reserved comment', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));
    expectOk(link.markPosted({ id: COMMENT }, system()));

    expectOk(link.markPosted({ id: COMMENT.toUpperCase() }, system()));
    expectErr(link.markPosted({ id: 'a7b8c9d0-1e2f-4a3b-8c4d-5e6f7a8b9c0d' }, system()), LinearUnexpectedResponseError);
    expectErr(link.markPosted({ id: 'not an id' }, system()), LinearUnexpectedResponseError);
    expect(link.pullEvents()).toHaveLength(1);
  });

  it('reserves a pending pair again for the issue and the visibility of now, with a new comment id, recording nothing', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));
    clock.advance({ minutes: 5 });

    expectOk(link.reserveAgain({ linearIssueId: OTHER_ISSUE, visibility: 'INTERNAL', linearCommentId: OTHER_COMMENT.toUpperCase() }, system()));

    expect(link.toSnapshot()).toMatchObject({ linearIssueId: OTHER_ISSUE, visibility: 'INTERNAL', linearCommentId: OTHER_COMMENT, status: 'PENDING', reservedAt: clock.now() });
    expect(link.matches({ linearIssueId: OTHER_ISSUE, visibility: 'INTERNAL' })).toBe(true);
    expect(link.matches({ linearIssueId: ISSUE, visibility: 'INTERNAL' })).toBe(false);
    expect(link.matches({ linearIssueId: OTHER_ISSUE, visibility: 'PUBLIC' })).toBe(false);
    expect(link.peekEvents()).toEqual([]);
  });

  it('refuses to reserve again a posted pair, or with ids that are not ids', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));
    expect(expectErr(link.reserveAgain({ linearIssueId: 'issue one', visibility: 'PUBLIC', linearCommentId: OTHER_COMMENT }, system()), LinearCommentLinkInvalidError).field).toBe('linearIssueId');
    expect(expectErr(link.reserveAgain({ linearIssueId: OTHER_ISSUE, visibility: 'PUBLIC', linearCommentId: 'not-v4' }, system()), LinearCommentLinkInvalidError).field).toBe('linearCommentId');
    expectOk(link.markPosted({ id: COMMENT }, system()));

    expect(expectErr(link.reserveAgain({ linearIssueId: OTHER_ISSUE, visibility: 'PUBLIC', linearCommentId: OTHER_COMMENT }, system()), LinearCommentLinkInvalidError).field).toBe('status');
    expect(link.toSnapshot()).toMatchObject({ linearIssueId: ISSUE, linearCommentId: COMMENT });
  });

  describe('a comment of Linear imported as a message (ADR-0124 §3)', () => {
    /** An id Linear assigned itself: a UUID, though not of version 4, in capitals. */
    const LINEAR_COMMENT = '018F3A2B-7C4D-7E5F-8A6B-1C2D3E4F5A6B';
    const imported: LinearCommentLinkImport = { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: LINEAR_COMMENT, reason: 'NOTE' };

    it('pairs the message with the comment as posted already, origin LINEAR, and records `linear.comment-imported` with ids and closed sets only', () => {
      const link = expectOk(LinearCommentLink.imported(imported, system()));

      expect(link.toSnapshot()).toMatchObject({ ticketId: TICKET, messageId: MESSAGE, visibility: 'INTERNAL', origin: 'LINEAR', linearCommentId: LINEAR_COMMENT.toLowerCase(), status: 'POSTED', reservedAt: clock.now(), postedAt: clock.now() });
      expect(link.posted).toBe(true);
      expect(link.origin).toBe('LINEAR');
      const [event] = link.peekEvents();
      expect(event?.type).toBe(LINEAR_COMMENT_IMPORTED);
      expect(event?.payload).toEqual({ commentLinkId: link.id, ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: LINEAR_COMMENT.toLowerCase(), reason: 'NOTE' });
      expect(linearEventSchemas[LINEAR_COMMENT_IMPORTED].safeParse(event?.payload).success).toBe(true);
    });

    it.each([
      ['ticketId', { ticketId: 'nope' }],
      ['messageId', { messageId: 'nope' }],
      ['linearIssueId', { linearIssueId: 'not an id' }],
      ['linearCommentId', { linearCommentId: 'not an id' }],
      ['visibility', { visibility: 'SECRET' as never }],
    ] as const)('refuses an import whose %s is not one', (field, override) => {
      expect(expectErr(LinearCommentLink.imported({ ...imported, ...override }, system()), LinearCommentLinkInvalidError).field).toBe(field);
    });

    it('never reserves an imported pair again: it is posted', () => {
      const link = expectOk(LinearCommentLink.imported(imported, system()));

      expect(expectErr(link.reserveAgain({ linearIssueId: OTHER_ISSUE, visibility: 'PUBLIC', linearCommentId: OTHER_COMMENT }, system()), LinearCommentLinkInvalidError).field).toBe('status');
    });
  });

  it('reads a stored link back as it was', () => {
    const link = expectOk(LinearCommentLink.reserve(reservation, system()));
    const snapshot = link.toSnapshot();

    expect(LinearCommentLink.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
  });
});
