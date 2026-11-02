import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidTagDataError, TagCatalogFullError, TagNameTakenError, TagNotFoundError } from '../tag.errors.js';
import { MAX_TAGS_PER_PRODUCT, TAG_COLORS, TagCatalog, tagNameKey } from '../tag-catalog.js';
import type { TagCatalogSnapshot } from '../tag-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aCatalog = (): TagCatalog => expectOk(TagCatalog.open(PRODUCT));
const add = (catalog: TagCatalog, name: string, color: string | null = null): string => expectOk(catalog.addTag({ name, color }, ctx()));
const eventsOf = (catalog: TagCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: TagCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());

describe('TagCatalog (ADR-0091 §1: the tags of a product)', () => {
  describe('open', () => {
    it('is an empty catalog of the product, at version 0, recording nothing', () => {
      const catalog = aCatalog();
      expect(catalog.toSnapshot()).toEqual({ id: PRODUCT, version: 0, tags: [] });
      expect(catalog.productId).toBe(PRODUCT);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses a product id that is not a UUID', () => {
      expect(expectErr(TagCatalog.open('ibu'), InvalidTagDataError).field).toBe('productId');
    });
  });

  describe('addTag', () => {
    it('adds an active tag with a trimmed NFC name and records products.tag-added with ids only', () => {
      const catalog = aCatalog();
      const id = add(catalog, '  Riesgo de churn ', 'red');
      expect(catalog.tag(id)).toEqual({ id, name: 'Riesgo de churn', color: 'red', archived: false });
      expect(eventsOf(catalog)).toEqual([['products.tag-added', { productId: PRODUCT, tagId: id }]]);
    });

    it('takes no color', () => {
      const catalog = aCatalog();
      expect(catalog.tag(add(catalog, 'Migración'))?.color).toBeNull();
    });

    it('refuses an empty name, a name over 50 characters and a color outside the palette', () => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addTag({ name: '   ', color: null }, ctx()), InvalidTagDataError).field).toBe('name');
      expect(expectErr(catalog.addTag({ name: 'x'.repeat(51), color: null }, ctx()), InvalidTagDataError).field).toBe('name');
      expect(expectOk(catalog.addTag({ name: 'é'.repeat(50), color: null }, ctx()))).toBeTypeOf('string');
      expect(expectErr(catalog.addTag({ name: 'Ventas', color: '#ff0000' }, ctx()), InvalidTagDataError).field).toBe('color');
    });

    it('refuses a name another tag has, whatever the letter case or Unicode form, archived tags included, and names the holder', () => {
      const catalog = aCatalog();
      const churn = add(catalog, 'Churn');
      const migration = add(catalog, 'Migración');
      expectOk(catalog.archiveTag(migration, ctx()));
      forget(catalog);

      const taken = expectErr(catalog.addTag({ name: 'CHURN', color: null }, ctx()), TagNameTakenError);
      expect([taken.tagId, taken.archived]).toEqual([churn, false]);
      const archived = expectErr(catalog.addTag({ name: 'migración', color: null }, ctx()), TagNameTakenError);
      expect([archived.tagId, archived.archived]).toEqual([migration, true]);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it(`refuses a tag beyond ${MAX_TAGS_PER_PRODUCT} in the catalog, archived ones counted`, () => {
      const catalog = aCatalog();
      for (let i = 0; i < MAX_TAGS_PER_PRODUCT; i += 1) add(catalog, `Tag ${i}`);
      expectErr(catalog.addTag({ name: 'One more', color: null }, ctx()), TagCatalogFullError);
    });
  });

  describe('renameTag', () => {
    it('renames, keeping the id, and records products.tag-renamed', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn');
      forget(catalog);
      expectOk(catalog.renameTag(id, 'Riesgo de churn', ctx()));
      expect(catalog.tag(id)?.name).toBe('Riesgo de churn');
      expect(eventsOf(catalog)).toEqual([['products.tag-renamed', { productId: PRODUCT, tagId: id }]]);
    });

    it('is idempotent on the same name, and a change of letter case alone is a rename', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn');
      forget(catalog);
      expectOk(catalog.renameTag(id, ' Churn ', ctx()));
      expect(catalog.peekEvents()).toEqual([]);
      expectOk(catalog.renameTag(id, 'churn', ctx()));
      expect(catalog.tag(id)?.name).toBe('churn');
    });

    it('renames an archived tag, which stays archived, recording products.tag-renamed (decision of 2026-11-01)', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Ventas');
      expectOk(catalog.archiveTag(id, ctx()));
      forget(catalog);
      expectOk(catalog.renameTag(id, 'Comercial', ctx()));
      expect(catalog.tag(id)).toMatchObject({ name: 'Comercial', archived: true });
      expect(eventsOf(catalog)).toEqual([['products.tag-renamed', { productId: PRODUCT, tagId: id }]]);
    });

    it('keeps the name unique across archived tags, renaming either way', () => {
      const catalog = aCatalog();
      const active = add(catalog, 'Churn');
      const archived = add(catalog, 'Ventas');
      expectOk(catalog.archiveTag(archived, ctx()));
      const taken = expectErr(catalog.renameTag(archived, 'CHURN', ctx()), TagNameTakenError);
      expect([taken.tagId, taken.archived]).toEqual([active, false]);
      const holder = expectErr(catalog.renameTag(active, 'ventas', ctx()), TagNameTakenError);
      expect([holder.tagId, holder.archived]).toEqual([archived, true]);
    });

    it('refuses an unknown tag, an invalid name and a name another tag has', () => {
      const catalog = aCatalog();
      const churn = add(catalog, 'Churn');
      const sales = add(catalog, 'Ventas');
      expectErr(catalog.renameTag(GHOST, 'X', ctx()), TagNotFoundError);
      expectErr(catalog.renameTag(churn, '', ctx()), InvalidTagDataError);
      expect(expectErr(catalog.renameTag(churn, 'VENTAS', ctx()), TagNameTakenError).tagId).toBe(sales);
    });
  });

  describe('recolorTag', () => {
    it('changes or clears the color and records products.tag-recolored; idempotent', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn', 'red');
      forget(catalog);
      expectOk(catalog.recolorTag(id, 'red', ctx()));
      expect(catalog.peekEvents()).toEqual([]);
      expectOk(catalog.recolorTag(id, 'blue', ctx()));
      expectOk(catalog.recolorTag(id, null, ctx()));
      expect(catalog.tag(id)?.color).toBeNull();
      expect(eventsOf(catalog)).toEqual([
        ['products.tag-recolored', { productId: PRODUCT, tagId: id }],
        ['products.tag-recolored', { productId: PRODUCT, tagId: id }],
      ]);
    });

    it('recolors an archived tag, which stays archived, recording products.tag-recolored (decision of 2026-11-01)', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn');
      expectOk(catalog.archiveTag(id, ctx()));
      forget(catalog);
      expectOk(catalog.recolorTag(id, 'red', ctx()));
      expect(catalog.tag(id)).toMatchObject({ color: 'red', archived: true });
      expect(eventsOf(catalog)).toEqual([['products.tag-recolored', { productId: PRODUCT, tagId: id }]]);
    });

    it('refuses an unknown tag and a color outside the palette', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn');
      expectErr(catalog.recolorTag(GHOST, 'red', ctx()), TagNotFoundError);
      expect(expectErr(catalog.recolorTag(id, 'magenta', ctx()), InvalidTagDataError).field).toBe('color');
    });
  });

  describe('archiveTag and restoreTag', () => {
    it('archives and restores, idempotently, recording products.tag-archived and products.tag-restored', () => {
      const catalog = aCatalog();
      const id = add(catalog, 'Churn');
      forget(catalog);
      expectOk(catalog.archiveTag(id, ctx()));
      expectOk(catalog.archiveTag(id, ctx()));
      expect(catalog.isActive(id)).toBe(false);
      expect(catalog.tag(id)?.archived).toBe(true);
      expectOk(catalog.restoreTag(id, ctx()));
      expectOk(catalog.restoreTag(id, ctx()));
      expect(catalog.isActive(id)).toBe(true);
      expect(eventsOf(catalog)).toEqual([
        ['products.tag-archived', { productId: PRODUCT, tagId: id }],
        ['products.tag-restored', { productId: PRODUCT, tagId: id }],
      ]);
    });

    it('refuses an unknown tag', () => {
      const catalog = aCatalog();
      expectErr(catalog.archiveTag(GHOST, ctx()), TagNotFoundError);
      expectErr(catalog.restoreTag(GHOST, ctx()), TagNotFoundError);
    });
  });

  describe('reading', () => {
    it('lists every tag in the order they were added, archived ones included, and knows which are active', () => {
      const catalog = aCatalog();
      const churn = add(catalog, 'Churn');
      const sales = add(catalog, 'Ventas');
      expectOk(catalog.archiveTag(churn, ctx()));
      expect(catalog.tags().map((t) => [t.id, t.archived])).toEqual([[churn, true], [sales, false]]);
      expect(catalog.isActive(sales)).toBe(true);
      expect(catalog.isActive(GHOST)).toBe(false);
      expect(catalog.tag(GHOST)).toBeUndefined();
    });

    it('compares names by trimmed NFC lower case', () => {
      expect(tagNameKey(' Migración ')).toBe(tagNameKey('MIGRACIÓN'));
    });

    it('offers a fixed palette', () => {
      expect(TAG_COLORS).toEqual(['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']);
    });
  });

  describe('fromSnapshot', () => {
    const snapshot = (tags: TagCatalogSnapshot['tags']): TagCatalogSnapshot => ({ id: PRODUCT, version: 3, tags });

    it('round-trips', () => {
      const s = snapshot([{ id: GHOST, name: 'Churn', color: 'red', archived: false }]);
      expect(TagCatalog.fromSnapshot(s).toSnapshot()).toEqual(s);
    });

    it('throws on a snapshot that breaks its invariants (corruption, never a business outcome)', () => {
      const tag = { id: GHOST, name: 'Churn', color: null, archived: false };
      expect(() => TagCatalog.fromSnapshot(snapshot([tag, tag]))).toThrow(/duplicated tag id/);
      expect(() => TagCatalog.fromSnapshot(snapshot([tag, { ...tag, id: PRODUCT, name: 'CHURN', archived: true }]))).toThrow(/share a name/);
      expect(() => TagCatalog.fromSnapshot(snapshot([{ ...tag, color: 'magenta' as never }]))).toThrow(/color/);
    });
  });
});
