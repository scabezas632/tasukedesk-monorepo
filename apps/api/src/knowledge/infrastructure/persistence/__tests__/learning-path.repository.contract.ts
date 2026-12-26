import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { LearningPathRepository } from '../../../domain/learning-path.repository.js';
import { LEARNING_PATH_CREATED, LearningPath } from '../../../domain/learning-path.js';
import type { LearningPathContent } from '../../../domain/learning-path.js';

export interface LearningPathWorld {
  readonly paths: LearningPathRepository;
  reset(): Promise<void>;
  /** The events written with the paths, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, ENTER, KEYS] = [id('aa'), id('ab'), id('e1'), id('a1'), id('a2')];

/** The suite the in-memory and the Mongo store of the learning paths must pass (ADR-0170 §5). */
export function learningPathRepositoryContract(make: () => Promise<LearningPathWorld>): void {
  let world: LearningPathWorld;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  const ctx = () =>
    contextOfCurrentTenant(
      new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] } }),
    );
  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-25T12:00:00.000Z'));
    world = await make();
    await world.reset();
  });

  const content = (overrides: Partial<LearningPathContent> = {}): LearningPathContent => ({ title: 'Primeros pasos', description: 'Para empezar.', articleIds: [KEYS, ENTER], certificate: true, language: 'es', translations: [], ...overrides });
  const stored = async (overrides: Partial<LearningPathContent> = {}, change?: (path: LearningPath) => void, productId = PRODUCT): Promise<string> => {
    const path = expectOk(LearningPath.create({ productId, content: content(overrides) }, ctx()));
    change?.(path);
    expectOk(await world.paths.save(path));
    return path.id;
  };
  const load = async (pathId: string): Promise<LearningPath> => (await world.paths.findById(pathId)).unwrap();
  const publish = (path: LearningPath): void => void expectOk(path.publish(ctx()));

  it('stores a path with its event and reads it back, its articles in order', async () => {
    const path = expectOk(LearningPath.create({ productId: PRODUCT, content: content() }, ctx()));
    expectOk(await world.paths.save(path));
    expect((await load(path.id.toUpperCase())).toSnapshot()).toEqual({ ...path.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: LEARNING_PATH_CREATED, payload: { pathId: path.id, productId: PRODUCT } }]);
  });

  it('stores one that is not finished', async () => {
    expect((await load(await stored({ description: '', articleIds: [], certificate: false }))).toSnapshot().content).toEqual(content({ description: '', articleIds: [], certificate: false }));
  });

  it('stores what it says in other languages, and tells of it with the published ones (ADR-0172 §5)', async () => {
    const languages = { language: 'en', translations: [{ language: 'es', title: 'Primeros pasos', description: '' }] } as const;
    const pathId = await stored(languages, publish);
    expect((await load(pathId)).toSnapshot().content).toEqual(content(languages));
    expect(await world.paths.listPublished([PRODUCT])).toEqual([{ id: pathId, productId: PRODUCT, ...content(languages) }]);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const pathId = await stored();
    const [first, second] = [await load(pathId), await load(pathId)];
    expectOk(first.change(content({ title: 'La primera' }), ctx()));
    expectOk(await world.paths.save(first));
    expectOk(second.change(content({ title: 'La segunda' }), ctx()));
    expectErr(await world.paths.save(second), ConcurrencyError);
    expect((await load(pathId)).toSnapshot().content.title).toBe('La primera');
    expect(await world.events()).toHaveLength(2);
  });

  it('lists the paths of the product, the last changed first, archived ones included', async () => {
    const first = await stored({ title: 'Uno' }, publish);
    clock.advance({ seconds: 1 });
    const second = await stored({ title: 'Dos' }, (path) => expectOk(path.archive(ctx())));
    await stored({ title: 'De otro' }, undefined, OTHER_PRODUCT);
    expect(await world.paths.listByProduct(PRODUCT.toUpperCase())).toEqual([
      { id: second, version: 1, productId: PRODUCT, status: 'ARCHIVED', content: content({ title: 'Dos' }), createdAt: clock.now(), createdBy: ANA, updatedAt: clock.now(), updatedBy: ANA },
      expect.objectContaining({ id: first, status: 'PUBLISHED', content: content({ title: 'Uno' }) }),
    ]);
    expect(await world.paths.countByProduct(PRODUCT)).toBe(2);
    expect([await world.paths.listByProduct('nada'), await world.paths.countByProduct('nada')]).toEqual([[], 0]);
  });

  it('lists what the customers of these products see now', async () => {
    const [mine, others] = [await stored({}, publish), await stored({ title: 'De otro' }, publish, OTHER_PRODUCT)];
    await stored({ title: 'Borrador' });
    await stored({ title: 'Archivada' }, (path) => {
      publish(path);
      expectOk(path.archive(ctx()));
    });
    expect(await world.paths.listPublished([PRODUCT])).toEqual([{ id: mine, productId: PRODUCT, ...content() }]);
    expect(new Set((await world.paths.listPublished([PRODUCT, OTHER_PRODUCT])).map((path) => path.id))).toEqual(new Set([mine, others]));
    expect(await world.paths.listPublished([])).toEqual([]);
  });

  it('finds nothing for an unknown id, a value that is not an id, or the path of another organization', async () => {
    const pathId = await stored({}, publish);
    for (const unknown of [PRODUCT, 'nada', '']) expect((await world.paths.findById(unknown)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.paths.findById(pathId)).isNone()).toBe(true);
      expect([await world.paths.listByProduct(PRODUCT), await world.paths.countByProduct(PRODUCT), await world.paths.listPublished([PRODUCT])]).toEqual([[], 0, []]);
    });
  });
}
