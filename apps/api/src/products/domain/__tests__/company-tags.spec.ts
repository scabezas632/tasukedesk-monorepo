import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { SlaCompanyNotFoundError } from '../product.errors.js';
import { CompanyTagLimitReachedError, CompanyTagNotAvailableError } from '../tag.errors.js';
import { MAX_TAGS_PER_COMPANY, TagCatalog } from '../tag-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const forget = (catalog: TagCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());

/** A catalog with `count` active tags and one archived tag, nothing recorded. */
function aCatalog(count = 3): { catalog: TagCatalog; tags: string[]; archived: string } {
  const catalog = expectOk(TagCatalog.open(PRODUCT));
  const tags = Array.from({ length: count }, (_, i) => expectOk(catalog.addTag({ name: `Tag ${i}`, color: null }, ctx())));
  const archived = expectOk(catalog.addTag({ name: 'Old', color: null }, ctx()));
  expectOk(catalog.archiveTag(archived, ctx()));
  forget(catalog);
  return { catalog, tags, archived };
}

describe('TagCatalog.setCompanyTags (ADR-0091 §3: the tags of a company in the product)', () => {
  it('sets the whole current set and records products.company-tags-changed with the set, ids only', () => {
    const { catalog, tags: [a, b] } = aCatalog();
    expect(expectOk(catalog.setCompanyTags(COMPANY, [], [a as string, b as string], ctx()))).toEqual([a, b]);
    expect(catalog.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.company-tags-changed', { companyId: COMPANY, productId: PRODUCT, tagIds: [a, b] }]]);
  });

  it('records the event on the catalog of the product', () => {
    const { catalog, tags: [a] } = aCatalog();
    expectOk(catalog.setCompanyTags(COMPANY, [], [a as string], ctx()));
    expect(catalog.peekEvents().map((e) => [e.aggregateType, e.aggregateId, e.productId])).toEqual([['TagCatalog', PRODUCT, PRODUCT]]);
  });

  it('records the set, not the difference, and an empty set clears the company', () => {
    const { catalog, tags: [a, b, c] } = aCatalog();
    expect(expectOk(catalog.setCompanyTags(COMPANY, [a as string, b as string], [b as string, c as string], ctx()))).toEqual([b, c]);
    expect(expectOk(catalog.setCompanyTags(COMPANY, [b as string, c as string], [], ctx()))).toEqual([]);
    expect(catalog.peekEvents().map((e) => e.payload)).toEqual([
      { companyId: COMPANY, productId: PRODUCT, tagIds: [b, c] },
      { companyId: COMPANY, productId: PRODUCT, tagIds: [] },
    ]);
  });

  it('records nothing when the set does not change, whatever the order or the letter case', () => {
    const { catalog, tags: [a, b] } = aCatalog();
    expect(expectOk(catalog.setCompanyTags(COMPANY, [a as string, b as string], [(b as string).toUpperCase(), a as string], ctx()))).toEqual([a, b]);
    expect(expectOk(catalog.setCompanyTags(COMPANY, [], [], ctx()))).toEqual([]);
    expect(catalog.peekEvents()).toEqual([]);
  });

  it('keeps one of each id, in the order given, canonical', () => {
    const { catalog, tags: [a, b] } = aCatalog();
    expect(expectOk(catalog.setCompanyTags(COMPANY.toUpperCase(), [], [b as string, a as string, (b as string).toUpperCase()], ctx()))).toEqual([b, a]);
    expect(catalog.peekEvents().map((e) => e.payload)).toEqual([{ companyId: COMPANY, productId: PRODUCT, tagIds: [b, a] }]);
  });

  it('adds only ACTIVE tags of this product: archived, unknown and malformed ids are refused whole', () => {
    const { catalog, tags: [a], archived } = aCatalog();
    for (const bad of [archived, GHOST, 'not-an-id']) {
      expectErr(catalog.setCompanyTags(COMPANY, [], [a as string, bad], ctx()), CompanyTagNotAvailableError);
    }
    expect(catalog.peekEvents()).toEqual([]);
  });

  it('lets a company keep a tag archived since it was given', () => {
    const { catalog, tags: [a], archived } = aCatalog();
    expect(expectOk(catalog.setCompanyTags(COMPANY, [archived], [archived, a as string], ctx()))).toEqual([archived, a]);
  });

  it(`keeps at most ${MAX_TAGS_PER_COMPANY} tags`, () => {
    const { catalog, tags } = aCatalog(MAX_TAGS_PER_COMPANY + 1);
    expect(expectOk(catalog.setCompanyTags(COMPANY, [], tags.slice(0, MAX_TAGS_PER_COMPANY), ctx()))).toHaveLength(MAX_TAGS_PER_COMPANY);
    expect(expectErr(catalog.setCompanyTags(COMPANY, [], tags, ctx()), CompanyTagLimitReachedError).limit).toBe(MAX_TAGS_PER_COMPANY);
  });

  it('refuses a company id that is not an id', () => {
    const { catalog, tags: [a] } = aCatalog();
    expectErr(catalog.setCompanyTags('acme', [], [a as string], ctx()), SlaCompanyNotFoundError);
    expect(catalog.peekEvents()).toEqual([]);
  });
});
