import { describe, expect, it } from 'vitest';
import { ticketMoveTargetsQuerySchema } from '../index.js';

const GROUP = '00000000-0000-7000-8000-0000000000d1';

describe('ticketMoveTargetsQuerySchema (GET /v1/ticket-move-targets, ADR-0116 §13)', () => {
  it('takes no filter, or the group a ticket entered through', () => {
    expect(ticketMoveTargetsQuerySchema.parse({})).toEqual({});
    expect(ticketMoveTargetsQuerySchema.parse({ groupId: GROUP })).toEqual({ groupId: GROUP });
  });

  it.each([
    ['a group that is not an id', { groupId: 'Portal Acme' }],
    ['an empty group', { groupId: '' }],
    ['an unknown parameter', { productId: GROUP }],
  ])('refuses %s', (_, query) => {
    expect(ticketMoveTargetsQuerySchema.safeParse(query).success).toBe(false);
  });
});
