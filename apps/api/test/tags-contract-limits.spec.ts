import { addTagRequestSchema, renameTagRequestSchema, TAG_COLOR_VALUES } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { TAG_COLORS, TagCatalog } from '../src/products/domain/tag-catalog.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** The wire schemas cannot import the domain, so the limits of a tag are written twice (ADR-0091 §1). This is the gate between them, as for topics. */
describe('the limits of the tags contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const text = (length: number): string => 'x'.repeat(length);
  const padded = (value: string): string => `  \t${value}\n `;
  const names: ReadonlyArray<readonly [string, boolean, string]> = [
    [text(50), true, '50'],
    [text(51), false, '51'],
    [padded(text(50)), true, 'padded 50'],
    [padded(text(51)), false, 'padded 51'],
    ['   ', false, 'blank'],
    [`${text(49)}é`, true, '50 once composed'],
    [`${text(50)}é`, false, '51 once composed'],
  ];

  it('name when adding: 50 characters, and not one more, padded, decomposed or not; blank is refused by both', () => {
    for (const [value, accepted, label] of names) {
      expect(TagCatalog.open(PRODUCT).unwrap().addTag({ name: value, color: null }, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(addTagRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('name when renaming: the same limit', () => {
    for (const [value, accepted, label] of names) {
      const catalog = TagCatalog.open(PRODUCT).unwrap();
      const tagId = catalog.addTag({ name: 'Churn', color: null }, ctx).unwrap();
      expect(catalog.renameTag(tagId, value, ctx).isOk(), `domain ${label}`).toBe(accepted);
      expect(renameTagRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
    }
  });

  it('colors: the palette of the contract is the palette of the domain', () => {
    expect([...TAG_COLOR_VALUES]).toEqual([...TAG_COLORS]);
  });
});
