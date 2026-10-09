import { addStatusRequestSchema, renameStatusRequestSchema, statusSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { StatusCatalog, SyncRole } from '../src/products/domain/status-catalog.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { STATUS_CATEGORIES } from '../src/shared/kernel/status-category.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers and the sets they check are written twice. This is the gate between them: a request the
 * schema lets in is never refused by the domain for its size alone (a 422 the contract did not announce), nor does the schema refuse what the domain would take.
 */
describe('the limits of the statuses contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const catalog = (): StatusCatalog => StatusCatalog.seed(PRODUCT, ctx).catalog;
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;
  const names: ReadonlyArray<readonly [string, boolean, string]> = [
    [text(100), true, '100'],
    [text(101), false, '101'],
    [padded(text(100)), true, 'padded 100'],
    [padded(text(101)), false, 'padded 101'],
    ['   ', false, 'blank'],
    // The name is kept in NFC: 101 decomposed characters that compose to 100 are a name, and the contract measures it the same way.
    [`${text(99)}é`, true, '100 once composed'],
    [`${text(100)}é`, false, '101 once composed'],
  ];

  it('name when adding: 100 characters, and not one more, padded, decomposed or not; blank is refused by both', () => {
    for (const [value, accepted, label] of names) {
      expect(catalog().addStatus({ name: value, category: 'OPEN' }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(addStatusRequestSchema.safeParse({ name: value, category: 'OPEN' }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('name when renaming: the same limit', () => {
    for (const [value, accepted, label] of names) {
      const target = catalog();
      const id = target.toSnapshot().statuses.find((s) => s.category === 'OPEN')?.id as string;
      expect(target.renameStatus(id, value, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(renameStatusRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('category: exactly the fixed categories, in the contract and in the domain', () => {
    for (const category of [...STATUS_CATEGORIES, 'PENDING_TRIAGE', 'DISCARDED', 'new', '']) {
      const accepted = (STATUS_CATEGORIES as readonly string[]).includes(category);
      expect(catalog().addStatus({ name: 'Category check', category }, ctx).isOk(), `domain ${category}`).toBe(accepted);
      expect(addStatusRequestSchema.safeParse({ name: 'Category check', category }).success, `contract ${category}`).toBe(accepted);
    }
  });

  it('what is read: every category and sync role of the domain is one the response schema declares', () => {
    for (const category of STATUS_CATEGORIES) expect(statusSchema.safeParse({ id: PRODUCT, name: 'x', category, archived: false, syncRole: null }).success, category).toBe(true);
    for (const role of Object.values(SyncRole)) expect(statusSchema.safeParse({ id: PRODUCT, name: 'x', category: 'OPEN', archived: false, syncRole: role }).success, role).toBe(true);
  });
});
