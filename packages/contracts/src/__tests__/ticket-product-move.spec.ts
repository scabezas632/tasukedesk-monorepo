import { describe, expect, it } from 'vitest';
import { MAX_MOVED_NOTES, MAX_PRODUCT_MOVE_REASON, moveTicketToProductRequestSchema, ticketMovedToProductSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000b1';
const NOTE = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

describe('moveTicketToProductRequestSchema (POST /v1/tickets/:id/product-move, ADR-0095 §9)', () => {
  it('takes the destination and the reason, and optionally a topic, the notes to carry and the version the agent saw', () => {
    expect(moveTicketToProductRequestSchema.parse({ productId: PRODUCT, reason: 'Es del otro producto' })).toEqual({ productId: PRODUCT, reason: 'Es del otro producto' });
    const full = { productId: PRODUCT, reason: 'x', topicId: TOPIC, noteIds: [NOTE(1), NOTE(2)], expectedVersion: 3 };
    expect(moveTicketToProductRequestSchema.parse(full)).toEqual(full);
    expect(moveTicketToProductRequestSchema.parse({ productId: PRODUCT, reason: 'x', noteIds: [], expectedVersion: 0 })).toEqual({ productId: PRODUCT, reason: 'x', noteIds: [], expectedVersion: 0 });
  });

  it('trims the reason, and counts its length in characters after trimming', () => {
    expect(moveTicketToProductRequestSchema.parse({ productId: PRODUCT, reason: '  wrong product \n' }).reason).toBe('wrong product');
    expect(moveTicketToProductRequestSchema.safeParse({ productId: PRODUCT, reason: ` ${'a'.repeat(MAX_PRODUCT_MOVE_REASON)} ` }).success).toBe(true);
    expect(moveTicketToProductRequestSchema.safeParse({ productId: PRODUCT, reason: '\u{1F600}'.repeat(MAX_PRODUCT_MOVE_REASON) }).success).toBe(true); // code points, not UTF-16 units
  });

  it.each([
    ['no destination', { reason: 'x' }, '#/productId'],
    ['a destination that is not an id', { productId: 'otro-producto', reason: 'x' }, '#/productId'],
    ['no reason', { productId: PRODUCT }, '#/reason'],
    ['an empty reason', { productId: PRODUCT, reason: '' }, '#/reason'],
    ['a reason of blanks only', { productId: PRODUCT, reason: '  \n\t ' }, '#/reason'],
    ['a reason over 2000 characters', { productId: PRODUCT, reason: 'a'.repeat(MAX_PRODUCT_MOVE_REASON + 1) }, '#/reason'],
    ['a topic that is not an id', { productId: PRODUCT, reason: 'x', topicId: 'billing' }, '#/topicId'],
    ['a note that is not an id', { productId: PRODUCT, reason: 'x', noteIds: ['note-1'] }, '#/noteIds/0'],
    ['the same note twice, in another case too', { productId: PRODUCT, reason: 'x', noteIds: [NOTE(10), NOTE(10).toUpperCase()] }, '#/noteIds/1'],
    ['more than 50 notes', { productId: PRODUCT, reason: 'x', noteIds: Array.from({ length: MAX_MOVED_NOTES + 1 }, (_, n) => NOTE(n + 1)) }, '#/noteIds'],
    ['a negative version', { productId: PRODUCT, reason: 'x', expectedVersion: -1 }, '#/expectedVersion'],
    ['a version that is not a whole number', { productId: PRODUCT, reason: 'x', expectedVersion: 1.5 }, '#/expectedVersion'],
    ['anything else riding along (STRICT)', { productId: PRODUCT, reason: 'x', ownerTeamId: TOPIC }, '#'],
  ])('refuses %s', (_, body, pointer) => {
    const parsed = moveTicketToProductRequestSchema.safeParse(body);
    expect(parsed.success).toBe(false);
    const paths = (parsed.error?.issues ?? []).map((issue) => `#${issue.path.map((part) => `/${String(part)}`).join('')}`);
    expect(paths).toContain(pointer);
  });

  it('takes exactly 50 distinct notes', () => {
    const noteIds = Array.from({ length: MAX_MOVED_NOTES }, (_, n) => NOTE(n + 1));
    expect(moveTicketToProductRequestSchema.parse({ productId: PRODUCT, reason: 'x', noteIds }).noteIds).toHaveLength(MAX_MOVED_NOTES);
  });
});

describe('ticketMovedToProductSchema (the answer of a move)', () => {
  it('answers the two ids and the number of the new ticket, and nothing else', () => {
    const answer = { fromTicketId: PRODUCT, toTicketId: TOPIC, number: 'BBB-7' };
    expect(ticketMovedToProductSchema.parse({ ...answer, created: true, reason: 'secret' })).toEqual(answer);
    expect(ticketMovedToProductSchema.safeParse({ ...answer, toTicketId: 'x' }).success).toBe(false);
  });
});
