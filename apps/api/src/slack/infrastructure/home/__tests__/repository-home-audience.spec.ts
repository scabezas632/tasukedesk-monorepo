import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../../shared/kernel/result.js';
import { RepositoryHomeAudience } from '../repository-home-audience.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000a1';

/** ADR-0074 §5: whom a fact changed the Home of, read from the ticketing and products stores as things stand now. */
describe('RepositoryHomeAudience', () => {
  const audience = new RepositoryHomeAudience(
    { findById: (id) => Promise.resolve(id === TICKET ? Some({ assigneeId: ADA }) : None) },
    { findById: (id) => Promise.resolve(id === TEAM ? Some({ toSnapshot: () => ({ members: [ADA] }) }) : None) },
  );

  it('reads the current assignee of a ticket, none for one that is not found', async () => {
    expect(await audience.assigneeOf(TICKET)).toBe(ADA);
    expect(await audience.assigneeOf('00000000-0000-7000-8000-0000000000c2')).toBeNull();
  });

  it('reads the current members of a team, none for one that is not found', async () => {
    expect(await audience.membersOf(TEAM)).toEqual([ADA]);
    expect(await audience.membersOf('00000000-0000-7000-8000-0000000000b2')).toEqual([]);
  });
});
