import { describe, expect, it } from 'vitest';
import {
  MAX_MOVED_NOTES,
  configureInternalRequestsRequestSchema,
  internalRequestMessageAddedSchema,
  internalRequestMetricsQuerySchema,
  internalRequestMetricsSchema,
  internalRequestSettingsSchema,
  internalRequestTargetListSchema,
  openInternalRequestRequestSchema,
  replyToInternalRequestRequestSchema,
  ticketDependencyListSchema,
  ticketDependencyOriginSchema,
} from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000bb';
const CHILD = '00000000-0000-7000-8000-0000000000cc';

describe('the internal requests setting of a product (ADR-0110 §1)', () => {
  it('reads whether the product receives internal requests', () => {
    expect(internalRequestSettingsSchema.parse({ receivesInternalRequests: true })).toEqual({ receivesInternalRequests: true });
    expect(internalRequestSettingsSchema.safeParse({}).success).toBe(false);
  });

  it('takes a boolean and nothing else in the PUT body', () => {
    expect(configureInternalRequestsRequestSchema.parse({ receivesInternalRequests: false })).toEqual({ receivesInternalRequests: false });
    expect(configureInternalRequestsRequestSchema.safeParse({ receivesInternalRequests: 'yes' }).success).toBe(false);
    expect(configureInternalRequestsRequestSchema.safeParse({}).success).toBe(false);
    expect(configureInternalRequestsRequestSchema.safeParse({ receivesInternalRequests: true, name: 'TI' }).success).toBe(false);
  });
});

describe('the targets of an internal request (ADR-0110 §2)', () => {
  it('lists each product with its id, its name and its active topics', () => {
    const list = {
      items: [
        {
          id: PRODUCT,
          name: 'TI',
          topics: [
            { id: TOPIC, name: 'Accesos', parentTopicId: null, depth: 1 },
            { id: CHILD, name: 'VPN', parentTopicId: TOPIC, depth: 2 },
          ],
        },
      ],
    };
    expect(internalRequestTargetListSchema.parse(list)).toEqual(list);
  });

  it('refuses a target without its topics or with a topic id that is not an id', () => {
    expect(internalRequestTargetListSchema.safeParse({ items: [{ id: PRODUCT, name: 'TI' }] }).success).toBe(false);
    expect(internalRequestTargetListSchema.safeParse({ items: [{ id: PRODUCT, name: 'TI', topics: [{ id: 'x', name: 'A', parentTopicId: null, depth: 1 }] }] }).success).toBe(false);
  });
});

describe('opening an internal request (ADR-0110 §2)', () => {
  const body = { targetProductId: PRODUCT, subject: '  VPN down ', description: 'The VPN of the billing office is down' };

  it('takes the target, a trimmed subject, the description and an optional topic', () => {
    expect(openInternalRequestRequestSchema.parse(body)).toEqual({ ...body, subject: 'VPN down' });
    expect(openInternalRequestRequestSchema.parse({ ...body, topicId: TOPIC }).topicId).toBe(TOPIC);
  });

  it('takes the internal notes of the origin to copy (ADR-0125 §1): at most 50 ids, none by default', () => {
    expect(openInternalRequestRequestSchema.parse({ ...body, noteIds: [CHILD] }).noteIds).toEqual([CHILD]);
    expect(openInternalRequestRequestSchema.parse({ ...body, noteIds: [] }).noteIds).toEqual([]);
    const fifty = Array.from({ length: MAX_MOVED_NOTES }, (_, n) => `00000000-0000-7000-8000-${(n + 1).toString(16).padStart(12, '0')}`);
    expect(openInternalRequestRequestSchema.parse({ ...body, noteIds: fifty }).noteIds).toHaveLength(MAX_MOVED_NOTES);
  });

  it.each([
    ['a note that is not an id', ['note-1'], ['noteIds', 0]],
    ['the same note twice, in another case too', [CHILD, CHILD.toUpperCase()], ['noteIds', 1]],
    ['more than 50 notes', Array.from({ length: MAX_MOVED_NOTES + 1 }, (_, n) => `00000000-0000-7000-8000-${(n + 1).toString(16).padStart(12, '0')}`), ['noteIds']],
  ] as const)('refuses %s', (_, noteIds, path) => {
    const parsed = openInternalRequestRequestSchema.safeParse({ ...body, noteIds });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(path);
  });

  it.each([
    ['a target that is not an id', { targetProductId: 'TI' }],
    ['an empty subject', { subject: '   ' }],
    ['a subject over 200 characters', { subject: 'a'.repeat(201) }],
    ['an empty description', { description: '' }],
    ['a description over 20000 characters', { description: 'a'.repeat(20_001) }],
    ['a topic that is not an id', { topicId: 'billing' }],
    ['a key it does not declare (the origin ticket travels by the path only)', { messageIds: [CHILD] }],
    ['a requester', { requester: { email: 'jane@acme.example.com' } }],
  ])('refuses %s', (_, change) => {
    expect(openInternalRequestRequestSchema.safeParse({ ...body, ...change }).success).toBe(false);
  });

  it('refuses a body without a target, a subject or a description', () => {
    for (const key of ['targetProductId', 'subject', 'description'] as const) {
      const rest: Record<string, unknown> = { ...body };
      delete rest[key];
      expect(openInternalRequestRequestSchema.safeParse(rest).success).toBe(false);
    }
  });
});

describe('the dependencies of a ticket and the conversation with the other product (ADR-0110 §4, §5, §7)', () => {
  const TICKET = '00000000-0000-7000-8000-0000000000d1';
  const AGENT = '00000000-0000-7000-8000-0000000000e1';
  const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
  const dependency = {
    ticketId: TICKET,
    number: 'TI-7',
    productId: PRODUCT,
    productName: 'TI',
    subject: 'VPN down',
    statusId: TOPIC,
    statusCategory: 'WAITING_CUSTOMER',
    discarded: false,
    openedBy: AGENT,
    openedAt: '2026-11-13T12:00:00.000Z',
    resolvedAt: null,
    interlocutor: { agentId: AGENT, displayName: 'Ada Lovelace' },
    canReply: true,
    messages: [
      { id: MESSAGE, author: { kind: 'REQUESTER', agentId: AGENT, displayName: 'Ada Lovelace' }, body: 'The VPN is down', bodyFormat: 'PLAIN', createdAt: '2026-11-13T12:00:00.000Z', attachments: [] },
      { id: CHILD, author: { kind: 'PRODUCT', agentId: null, displayName: '' }, body: 'Which office?', bodyFormat: 'MARKDOWN', createdAt: '2026-11-13T12:05:00.000Z', attachments: [] },
    ],
    earlierMessagesOmitted: false,
  };

  it('lists each dependency with its state, its live interlocutor and its public conversation', () => {
    expect(ticketDependencyListSchema.parse({ items: [dependency] })).toEqual({ items: [dependency] });
  });

  it('refuses a message whose author is not one of the two sides, or a dependency without its interlocutor', () => {
    const [first] = dependency.messages;
    expect(ticketDependencyListSchema.safeParse({ items: [{ ...dependency, messages: [{ ...first, author: { kind: 'INTERNAL', agentId: AGENT, displayName: 'x' } }] }] }).success).toBe(false);
    expect(ticketDependencyListSchema.safeParse({ items: [{ ...dependency, interlocutor: undefined }] }).success).toBe(false);
  });

  it('takes only a text for the message to the other product', () => {
    expect(replyToInternalRequestRequestSchema.parse({ body: 'It is the Santiago office' })).toEqual({ body: 'It is the Santiago office' });
    expect(replyToInternalRequestRequestSchema.safeParse({ body: '' }).success).toBe(false);
    expect(replyToInternalRequestRequestSchema.safeParse({ body: 'x'.repeat(20_001) }).success).toBe(false);
    expect(replyToInternalRequestRequestSchema.safeParse({ body: 'Hi', visibility: 'INTERNAL' }).success).toBe(false);
    expect(internalRequestMessageAddedSchema.parse({ messageId: MESSAGE })).toEqual({ messageId: MESSAGE });
  });

  it('says where a dependent ticket was born, with the origin ticket only for whoever reads it', () => {
    const origin = { number: 'IMP-214', productId: PRODUCT, productName: 'Implementaciones', interlocutor: { agentId: AGENT, displayName: 'Ada Lovelace' }, ended: null, ticket: null };
    expect(ticketDependencyOriginSchema.parse({ origin })).toEqual({ origin });
    // ADR-0154 §2: how the origin ended, in one of three words and an instant.
    const ended = { ...origin, ended: { state: 'DISCARDED', at: '2026-11-14T08:00:00.000Z' } };
    expect(ticketDependencyOriginSchema.parse({ origin: ended })).toEqual({ origin: ended });
    expect(ticketDependencyOriginSchema.safeParse({ origin: { ...origin, ended: { state: 'OPEN', at: '2026-11-14T08:00:00.000Z' } } }).success).toBe(false);
    expect(ticketDependencyOriginSchema.safeParse({ origin: { ...origin, ended: undefined } }).success).toBe(false);
    const readable = { ...origin, ticket: { ticketId: TICKET, subject: null, statusId: TOPIC, statusCategory: 'OPEN', discarded: false } };
    expect(ticketDependencyOriginSchema.parse({ origin: readable })).toEqual({ origin: readable });
    expect(ticketDependencyOriginSchema.parse({ origin: null })).toEqual({ origin: null });
  });
});

describe('the internal request metrics of a product (ADR-0110 §6)', () => {
  const metrics = {
    from: '2026-10-01T00:00:00.000Z',
    to: '2026-11-01T00:00:00.000Z',
    ticketCount: 2,
    waitingSeconds: 7200,
    byProduct: [{ productId: PRODUCT, name: 'TI', ticketCount: 2, waitingSeconds: 9000 }],
  };

  it('reads the totals and each destination product, named or null, with whole seconds', () => {
    expect(internalRequestMetricsSchema.parse(metrics)).toEqual(metrics);
    expect(internalRequestMetricsSchema.parse({ ...metrics, byProduct: [{ ...metrics.byProduct[0], name: null }] }).byProduct[0]?.name).toBeNull();
    expect(internalRequestMetricsSchema.safeParse({ ...metrics, waitingSeconds: 1.5 }).success).toBe(false);
    expect(internalRequestMetricsSchema.safeParse({ ...metrics, ticketCount: -1 }).success).toBe(false);
  });

  it('takes the period of the satisfaction report: from before to, at most 366 days', () => {
    expect(internalRequestMetricsQuerySchema.safeParse({ from: metrics.from, to: metrics.to }).success).toBe(true);
    expect(internalRequestMetricsQuerySchema.safeParse({ from: metrics.to, to: metrics.from }).success).toBe(false);
    expect(internalRequestMetricsQuerySchema.safeParse({ from: '2025-01-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' }).success).toBe(false);
  });

  it('does not take the group and alias filters of the product reports (ADR-0116 §15)', () => {
    const group = '00000000-0000-7000-8000-000000000008';
    expect(internalRequestMetricsQuerySchema.parse({ from: metrics.from, to: metrics.to, groupId: group, aliasId: group })).toEqual({ from: metrics.from, to: metrics.to });
  });
});
