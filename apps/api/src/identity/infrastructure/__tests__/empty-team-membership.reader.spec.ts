import { describe, expect, it } from 'vitest';
import type { TeamMembershipReader } from '../../application/ports/team-membership.reader.js';
import { EmptyTeamMembershipReader } from '../empty-team-membership.reader.js';

describe('EmptyTeamMembershipReader (until the products context exists, slice 5)', () => {
  it('reports no teams for anyone', async () => {
    const reader: TeamMembershipReader = new EmptyTeamMembershipReader();
    expect(await reader.teamIdsOf('any-agent')).toEqual([]);
  });
});
