import { createTeamRequestSchema, renameTeamRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { Team } from '../src/products/domain/team.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers they check are written twice. This is the gate between them: each limit is the same on
 * both sides of the boundary, so a request the schema lets in is never refused by the domain for its size alone (a 422 the contract did not announce), nor does the schema
 * refuse what the domain would take.
 */
describe('the limits of the teams contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;
  const creates = (name: string, level = 2): boolean => Team.create({ productId: PRODUCT, name, level }, ctx).isOk();
  const wireCreates = (name: string, level: number = 2): boolean => createTeamRequestSchema.safeParse({ name, level }).success;

  it('name: 100 characters, and not one more, padded or not; blank is refused by both', () => {
    for (const [value, accepted, label] of [[text(100), true, '100'], [text(101), false, '101'], [padded(text(100)), true, 'padded 100'], [padded(text(101)), false, 'padded 101'], ['   ', false, 'blank']] as const) {
      expect(creates(value), `domain ${label}`).toBe(accepted);
      expect(wireCreates(value), `contract ${label}`).toBe(accepted);
    }
  });

  it('level: a whole number of at least 1, as large as a safe integer; nothing else', () => {
    for (const [value, accepted] of [[1, true], [2, true], [Number.MAX_SAFE_INTEGER, true], [0, false], [-1, false], [1.5, false], [Number.MAX_SAFE_INTEGER + 2, false], [Number.NaN, false]] as const) {
      expect(creates('Team', value), `domain ${value}`).toBe(accepted);
      expect(wireCreates('Team', value), `contract ${value}`).toBe(accepted);
    }
  });

  it('rename: the same name limits as the creation, on both sides', () => {
    const renames = (name: string): boolean => {
      const team = Team.create({ productId: PRODUCT, name: 'Team', level: 2 }, ctx).unwrap();
      return team.rename(name, ctx).isOk();
    };
    for (const [value, accepted, label] of [[text(100), true, '100'], [text(101), false, '101'], [padded(text(100)), true, 'padded 100'], [padded(text(101)), false, 'padded 101'], ['   ', false, 'blank']] as const) {
      expect(renames(value), `domain ${label}`).toBe(accepted);
      expect(renameTeamRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });
});
