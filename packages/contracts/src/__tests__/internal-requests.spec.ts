import { describe, expect, it } from 'vitest';
import { configureInternalRequestsRequestSchema, internalRequestSettingsSchema, internalRequestTargetListSchema } from '../index.js';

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
