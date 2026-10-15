import { addStatusRequestSchema, addTopicRequestSchema, changeTicketSubjectRequestSchema, createCompanyRequestSchema, createProductRequestSchema, createTeamRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { Company } from '../src/contacts/domain/company.js';
import { Product } from '../src/products/domain/product.js';
import { StatusCatalog } from '../src/products/domain/status-catalog.js';
import { Team } from '../src/products/domain/team.js';
import { TopicTree } from '../src/products/domain/topic-tree.js';
import { characterCount } from '../src/shared/kernel/text.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { cleanSubject } from '../src/ticketing/domain/ticket.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * Product decision (2026-10-09): every free-text name of the configuration is measured in CHARACTERS, the Unicode code points of its NFC form, the unit Zod 4 `.max()`
 * counts. The wire schema and the domain must agree at the limit, whatever the characters are: outside the BMP (two UTF-16 code units each) or typed with combining
 * accents (two code points that compose to one). The ticket subject follows the same rule (ADR-0039).
 */
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ASTRAL = '\u{1F600}'; // one character, two UTF-16 code units
const COMBINED = 'é'; // two code points that NFC composes into one character (é)

const names: ReadonlyArray<readonly [string, number, (name: string) => boolean, (name: string) => boolean]> = [
  ['a topic', 100, (name) => TopicTree.plant(PRODUCT).unwrap().addTopic({ name, parentTopicId: null }, ctx).isOk(), (name) => addTopicRequestSchema.safeParse({ name }).success],
  ['a status', 100, (name) => StatusCatalog.seed(PRODUCT, ctx).catalog.addStatus({ name, category: 'OPEN' }, ctx).isOk(), (name) => addStatusRequestSchema.safeParse({ name, category: 'OPEN' }).success],
  ['a team', 100, (name) => Team.create({ productId: PRODUCT, name, level: 2 }, ctx).isOk(), (name) => createTeamRequestSchema.safeParse({ name, level: 2 }).success],
  ['a product', 100, (name) => Product.create({ name, prefix: 'ABC', timeZone: 'America/Santiago' }, ctx).isOk(), (name) => createProductRequestSchema.safeParse({ name, prefix: 'ABC', timeZone: 'America/Santiago' }).success],
  ['a company', 200, (name) => Company.create({ name }, ctx).isOk(), (name) => createCompanyRequestSchema.safeParse({ name }).success],
  ['a ticket subject (ADR-0039)', 200, (name) => cleanSubject(name) !== undefined, (subject) => changeTicketSubjectRequestSchema.safeParse({ subject }).success],
];

describe('the length of a configuration name is counted in characters (code points of the NFC form), the same in the API schema and in the domain', () => {
  it('counts characters, not UTF-16 code units', () => {
    expect(characterCount(ASTRAL.repeat(3))).toBe(3);
    expect(characterCount('Facturación')).toBe(11);
  });

  describe.each(names)('%s (at most %i characters)', (_, max, domain, wire) => {
    it.each([
      ['plain letters at the limit', true, 'x'.repeat(max)],
      ['plain letters over the limit', false, 'x'.repeat(max + 1)],
      ['characters outside the BMP at the limit', true, ASTRAL.repeat(max)],
      ['characters outside the BMP over the limit', false, ASTRAL.repeat(max + 1)],
      ['combined accents that compose to the limit', true, COMBINED.repeat(max)],
      ['combined accents that compose to one more', false, COMBINED.repeat(max + 1)],
    ])('%s: accepted %s by both', (_label, accepted, value) => {
      expect(domain(value), 'domain').toBe(accepted);
      expect(wire(value), 'wire').toBe(accepted);
    });
  });
});
