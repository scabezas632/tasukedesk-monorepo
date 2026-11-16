import { describe, expect, it } from 'vitest';
import { MAX_PRODUCT_MOVE_REASON, splitTicketRequestSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000b1';

describe('splitTicketRequestSchema (POST /v1/tickets/:id/messages/:messageId/split, ADR-0095 §10)', () => {
  it('takes no body, an empty one, or a destination product with an optional topic and a reason (the split checks that another product needs one)', () => {
    expect(splitTicketRequestSchema.parse(undefined)).toBeUndefined();
    expect(splitTicketRequestSchema.parse({})).toEqual({});
    expect(splitTicketRequestSchema.parse({ productId: PRODUCT })).toEqual({ productId: PRODUCT });
    const full = { productId: PRODUCT, topicId: TOPIC, reason: 'Es del otro producto' };
    expect(splitTicketRequestSchema.parse(full)).toEqual(full);
  });

  it('trims the reason, and counts its length in characters after trimming', () => {
    expect(splitTicketRequestSchema.parse({ productId: PRODUCT, reason: '  other product \n' })?.reason).toBe('other product');
    expect(splitTicketRequestSchema.safeParse({ productId: PRODUCT, reason: '\u{1F600}'.repeat(MAX_PRODUCT_MOVE_REASON) }).success).toBe(true);
  });

  it.each([
    ['a destination that is not an id', { productId: 'otro-producto' }, '#/productId'],
    ['a topic that is not an id', { productId: PRODUCT, topicId: 'billing' }, '#/topicId'],
    ['a reason of blanks only', { productId: PRODUCT, reason: '  \n\t ' }, '#/reason'],
    ['a reason over 2000 characters', { productId: PRODUCT, reason: 'a'.repeat(MAX_PRODUCT_MOVE_REASON + 1) }, '#/reason'],
    ['anything else riding along (STRICT)', { productId: PRODUCT, ownerTeamId: TOPIC }, '#'],
  ])('refuses %s', (_, body, pointer) => {
    const parsed = splitTicketRequestSchema.safeParse(body);
    expect(parsed.success).toBe(false);
    const paths = (parsed.error?.issues ?? []).map((issue) => `#${issue.path.map((part) => `/${String(part)}`).join('')}`);
    expect(paths).toContain(pointer);
  });
});
