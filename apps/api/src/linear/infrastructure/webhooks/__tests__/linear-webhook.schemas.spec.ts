import { describe, expect, it } from 'vitest';
import { linearDeliveryIdSchema, linearWebhookDeliveryOf, linearWebhookEventSchema } from '../linear-webhook.schemas.js';

const ORGANIZATION = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const USER = '0f1e2d3c-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const ISSUE = '9a8b7c6d-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

/** The fields every data-change webhook has (linear.app/developers/webhooks, schema `EntityWebhookPayload`), with more than Tasuke reads. */
const entity = (type: string, data: unknown, over: Record<string, unknown> = {}) => ({
  action: 'create',
  type,
  actor: { id: USER, type: 'user', name: 'Grace Hopper', email: 'grace@example.com', url: 'https://linear.app/acme/profiles/grace' },
  createdAt: '2026-11-27T12:00:00.000Z',
  data,
  url: 'https://linear.app/acme/issue/ENG-1#comment-1',
  organizationId: ORGANIZATION,
  webhookId: 'a1b2c3d4-0000-4000-8000-000000000001',
  webhookTimestamp: 1_764_244_800_000,
  ...over,
});

/** Linear's `CommentWebhookPayload`, trimmed to a plausible delivery. */
const commentData = {
  id: '5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  createdAt: '2026-11-27T12:00:00.000Z',
  updatedAt: '2026-11-27T12:00:00.000Z',
  body: 'Indeed, I think this is definitely an improvement over the previous version.',
  issueId: ISSUE,
  userId: USER,
  user: { id: USER, name: 'Grace Hopper', email: 'grace@example.com', url: 'https://linear.app/acme/profiles/grace' },
  reactionData: {},
  botActor: null,
};

/** Linear's `IssueWebhookPayload`, trimmed. */
const issueData = {
  id: ISSUE,
  identifier: 'ENG-1',
  number: 1,
  title: 'Charged twice',
  teamId: 'b0c1d2e3-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  stateId: 'c1d2e3f4-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  state: { id: 'c1d2e3f4-1a2b-4c3d-8e9f-0a1b2c3d4e5f', name: 'In Progress', type: 'started', color: '#f2c94c' },
  url: 'https://linear.app/acme/issue/ENG-1',
};

const deliveryOf = (body: unknown) => linearWebhookDeliveryOf(body, DELIVERY);

/** ADR-0124 §7: what Tasuke reads of a verified delivery, with strict types for the fields it keeps and nothing else. */
describe('linearWebhookDeliveryOf', () => {
  it('reads a comment: its ids, its body and its author, with the e-mail only of the user who wrote it', () => {
    expect(deliveryOf(entity('Comment', commentData))).toEqual({
      kind: 'DELIVERY',
      webhookTimestamp: 1_764_244_800_000,
      delivery: {
        deliveryId: DELIVERY,
        workspaceId: ORGANIZATION,
        actorId: USER,
        event: { kind: 'COMMENT', action: 'create', commentId: commentData.id, issueId: ISSUE, body: commentData.body, userId: USER, userEmail: 'grace@example.com' },
      },
    });
    const otherUser = deliveryOf(entity('Comment', { ...commentData, user: { ...commentData.user, id: 'someone-else' } }));
    expect(otherUser.kind === 'DELIVERY' && otherUser.delivery.event).toMatchObject({ userEmail: null });
  });

  it('reads a comment of no issue and no user (an integration), and an event whose actor is gone', () => {
    const read = deliveryOf(entity('Comment', { ...commentData, issueId: null, userId: undefined, user: undefined }, { actor: null }));
    expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { actorId: null, event: { issueId: null, userId: null, userEmail: null } } });
  });

  it.each([
    ['no e-mail', { id: USER, name: 'Grace Hopper' }],
    ['a null e-mail', { id: USER, name: 'Grace Hopper', email: null }],
  ])('reads a comment whose user has %s, with no e-mail to map (the author is then mapped without it)', (_, user) => {
    const read = deliveryOf(entity('Comment', { ...commentData, user }));
    expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'COMMENT', commentId: commentData.id, userId: USER, userEmail: null } } });
  });

  it('reads an issue: its ids, the type of its workflow state, the state it had before an update, when it was updated and who changed it', () => {
    expect(deliveryOf(entity('Issue', { ...issueData, updatedAt: '2026-11-27T12:00:01.000Z' }, { action: 'update', updatedFrom: { stateId: 'old', updatedAt: '2026-11-27T11:00:00.000Z' } }))).toMatchObject({
      kind: 'DELIVERY',
      delivery: {
        event: { kind: 'ISSUE', action: 'update', issueId: ISSUE, teamId: issueData.teamId, stateId: issueData.stateId, stateType: 'started', previousStateId: 'old', updatedAt: '2026-11-27T12:00:01.000Z', actor: { kind: 'USER', userId: USER } },
      },
    });
    const noState = deliveryOf(entity('Issue', { ...issueData, state: undefined }, { action: 'remove' }));
    expect(noState).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', action: 'remove', stateType: null, previousStateId: null, updatedAt: null } } });
  });

  it("reads when the change happened from the payload's signed `createdAt`, the same on every retry and replay of it", () => {
    const read = deliveryOf(entity('Issue', issueData, { action: 'update', updatedFrom: { stateId: 'old' } }));
    expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', changedAt: '2026-11-27T12:00:00.000Z' } } });
  });

  it.each([
    ['missing', undefined],
    ['not text', 7],
    ['text too long to be a time', '2'.repeat(65)],
  ])('reads no moment of the change when its `createdAt` is %s, whatever moment Linear sent the delivery (review t9a)', (_, createdAt) => {
    // `webhookTimestamp` is when Linear SENT the delivery: a retry carries another one, so it would key one change twice. The key falls back to the states.
    const first = deliveryOf(entity('Issue', issueData, { action: 'update', updatedFrom: { stateId: 'old' }, createdAt }));
    const retry = deliveryOf(entity('Issue', issueData, { action: 'update', updatedFrom: { stateId: 'old' }, createdAt, webhookTimestamp: 1_764_244_860_000 }));
    expect(first).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', changedAt: null } } });
    expect(retry).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', changedAt: null } } });
  });

  it('reads no previous state for an update that did not change the state, or whose previous state is no id', () => {
    for (const updatedFrom of [{ title: 'Old title' }, { stateId: null }, { stateId: 'not an id!' }, 'nonsense']) {
      const read = deliveryOf(entity('Issue', issueData, { action: 'update', updatedFrom }));
      expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', previousStateId: null } } });
    }
  });

  // schema.graphql `EntityActorWebhookPayload` (l. 8493): User, OauthClient, Integration or ExternalUser, each with a free `type`; the docs show `"type": "user"`.
  it.each([
    ['a user', { id: USER, type: 'user', name: 'Grace Hopper', email: 'grace@example.com' }, { kind: 'USER', userId: USER }],
    ['a user spelled in capitals', { id: USER, type: 'User' }, { kind: 'USER', userId: USER }],
    ['an external user', { id: USER, type: 'ExternalUser', name: 'Grace', email: 'grace@example.com' }, { kind: 'EXTERNAL_USER' }],
    ['an OAuth client', { id: 'c0ffee', type: 'OauthClient', name: 'Some app' }, { kind: 'APP' }],
    ['an integration', { id: 'i1', type: 'integration', service: 'github' }, { kind: 'APP' }],
    ['an actor of a type Tasuke does not know', { id: 'x1', type: 'robot' }, { kind: 'UNKNOWN' }],
    ['an actor without a type', { id: 'x1' }, { kind: 'UNKNOWN' }],
    ['an actor whose type is null', { id: 'x1', type: null }, { kind: 'UNKNOWN' }],
    ['an actor whose type is not text', { id: 'x1', type: 7 }, { kind: 'UNKNOWN' }],
    ['an actor whose type is too long to be one Tasuke knows', { id: 'x1', type: 'u'.repeat(65) }, { kind: 'UNKNOWN' }],
    ['no actor (Linear names none)', null, { kind: 'NONE' }],
  ])('reads who changed an issue: %s', (_, actor, expected) => {
    const read = deliveryOf(entity('Issue', issueData, { action: 'update', actor, updatedFrom: { stateId: 'old' } }));
    expect(read.kind === 'DELIVERY' && read.delivery.event).toMatchObject({ kind: 'ISSUE', actor: expected });
  });

  it.each([
    ['a number', 1_764_244_800_000],
    ['an object', { at: '2026-11-27T12:00:00.000Z' }],
    ['text too long to be a time', '2'.repeat(65)],
  ])('reads an issue whose update time is %s as one without an update time, never dropping the change', (_, updatedAt) => {
    const read = deliveryOf(entity('Issue', { ...issueData, updatedAt }, { action: 'update', updatedFrom: { stateId: 'old' } }));
    expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { event: { kind: 'ISSUE', previousStateId: 'old', updatedAt: null } } });
  });

  it('still reads a comment whose actor has an odd type: the type only classifies who changed an issue', () => {
    const read = deliveryOf(entity('Comment', commentData, { actor: { id: USER, type: null } }));
    expect(read).toMatchObject({ kind: 'DELIVERY', delivery: { actorId: USER, event: { kind: 'COMMENT' } } });
  });

  it("reads the app's revocation (schema `OAuthAppWebhookPayload`: no actor, no data)", () => {
    const body = { action: 'revoked', type: 'OAuthApp', createdAt: '2026-11-27T12:00:00.000Z', oauthClientId: 'c0ffee', organizationId: ORGANIZATION, webhookId: 'w', webhookTimestamp: 1_764_244_800_000 };
    expect(deliveryOf(body)).toEqual({ kind: 'DELIVERY', webhookTimestamp: 1_764_244_800_000, delivery: { deliveryId: DELIVERY, workspaceId: ORGANIZATION, actorId: null, event: { kind: 'APP_REVOKED' } } });
  });

  it.each([
    ['a kind Tasuke does not take (a project)', entity('Project', { id: 'p1' })],
    ['an action Linear did not document on a comment', entity('Comment', commentData, { action: 'archive' })],
    ['a comment without its body', entity('Comment', { ...commentData, body: undefined })],
    ['an issue without its state id', entity('Issue', { ...issueData, stateId: undefined })],
    ['an OAuth app event that is no revocation', { action: 'created', type: 'OAuthApp', organizationId: ORGANIZATION, webhookTimestamp: 1 }],
  ])('answers UNHANDLED, with its type only, for %s', (_, body) => {
    expect(deliveryOf(body)).toMatchObject({ kind: 'UNHANDLED', webhookTimestamp: expect.any(Number) as unknown, workspaceId: ORGANIZATION });
  });

  it.each([
    ['no object', 'hello'],
    ['no organization', { ...entity('Comment', commentData), organizationId: undefined }],
    ['an organization that is no id', { ...entity('Comment', commentData), organizationId: 'not an id!' }],
    ['no timestamp', { ...entity('Comment', commentData), webhookTimestamp: undefined }],
    ['a timestamp that is text', { ...entity('Comment', commentData), webhookTimestamp: '1764244800000' }],
  ])('answers UNREADABLE for %s', (_, body) => {
    expect(deliveryOf(body)).toEqual({ kind: 'UNREADABLE' });
  });
});

describe('linearWebhookEventSchema (what a stored delivery holds)', () => {
  it('reads an issue change stored before the status sync read who changed it as one without a previous state (no migration: nothing to apply)', () => {
    const stored = { kind: 'ISSUE', action: 'update', issueId: ISSUE, teamId: 't1', stateId: 's1', stateType: 'started' };
    expect(linearWebhookEventSchema.parse(stored)).toEqual({ ...stored, previousStateId: null, updatedAt: null, changedAt: null, actor: { kind: 'NONE' } });
    expect(linearWebhookEventSchema.safeParse({ ...stored, actor: { kind: 'USER' } }).success).toBe(false);
  });

  it('keeps the kinds Tasuke takes and nothing more', () => {
    expect(linearWebhookEventSchema.safeParse({ kind: 'APP_REVOKED' }).success).toBe(true);
    expect(linearWebhookEventSchema.safeParse({ kind: 'APP_REVOKED', extra: 1 }).success).toBe(false);
    expect(linearWebhookEventSchema.safeParse({ kind: 'PROJECT' }).success).toBe(false);
  });
});

describe('linearDeliveryIdSchema (the `Linear-Delivery` header, the key of the inbox)', () => {
  it('takes a UUID v4 in any letter case and answers it in lower case, the one spelling the inbox and its task use', () => {
    expect(linearDeliveryIdSchema.parse(DELIVERY)).toBe(DELIVERY);
    expect(linearDeliveryIdSchema.parse(DELIVERY.toUpperCase())).toBe(DELIVERY);
    expect(linearDeliveryIdSchema.parse('3F1E4d2c-6B7a-4c8d-9E0f-1a2b3c4d5e6f')).toBe(DELIVERY);
  });

  it.each([
    ['a UUID of another version (v7)', '0190a3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b'],
    ['a UUID with a wrong variant', '3f1e4d2c-6b7a-4c8d-1e0f-1a2b3c4d5e6f'],
    ['text', 'delivery-1'],
    ['a UUID with more around it', `${DELIVERY} OR 1=1`],
    ['nothing', ''],
  ])('refuses %s', (_, value) => {
    expect(linearDeliveryIdSchema.safeParse(value).success).toBe(false);
  });
});
