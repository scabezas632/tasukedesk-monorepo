import { describe, expect, it } from 'vitest';
import { asksNothingOfWhoMoves } from '../transition-conditions.js';

describe('asksNothingOfWhoMoves (ADR-0084 §3: the edges an automation or an integration may take)', () => {
  const none = { minimumRole: null, assigneeOnly: false, teamIds: [] };

  it.each([
    ['asks nothing', none, true],
    ['asks for a role', { ...none, minimumRole: 'AGENT' }, false],
    ['asks to be the assignee', { ...none, assigneeOnly: true }, false],
    ['asks for a team', { ...none, teamIds: ['00000000-0000-7000-8000-0000000000b1'] }, false],
  ])('an edge that %s', (_, conditions, expected) => {
    expect(asksNothingOfWhoMoves(conditions)).toBe(expected);
  });
});
