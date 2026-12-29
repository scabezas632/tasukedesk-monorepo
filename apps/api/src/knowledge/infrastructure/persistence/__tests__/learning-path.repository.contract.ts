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
  readonly learningPaths: LearningPathRepository;
  reset(): Promise<void>;
  /** The events written with the paths, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, BASICS, MORE] = [id('aa'), id('ab'), id('e1'), id('c1'), id('c2')];

/** The suite the in-memory and the Mongo store of the paths must pass (ADR-0177 §3). */
export function learningPathRepositoryContract(make: () => Promise<LearningPathWorld>): void {
  let world: LearningPathWorld;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  const ctx = () =>
    contextOfCurrentTenant(
      new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] } }),
    );
  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-28T12:00:00.000Z'));
    world = await make();
    await world.reset();
  });

  const content = (overrides: Partial<LearningPathContent> = {}): LearningPathContent => ({ title: 'Ruta', description: 'Para empezar.', courseIds: [MORE, BASICS], certificate: true, language: 'es', translations: [{ language: 'en', title: 'Path', description: 'To begin.' }], ...overrides });
  const stored = async (overrides: Partial<LearningPathContent> = {}, change?: (path: LearningPath) => void, productId = PRODUCT): Promise<string> => {
    const path = expectOk(LearningPath.create({ productId, content: content(overrides) }, ctx()));
    change?.(path);
    expectOk(await world.learningPaths.save(path));
    return path.id;
  };
  const load = async (learningPathId: string): Promise<LearningPath> => (await world.learningPaths.findById(learningPathId)).unwrap();
  const publish = (path: LearningPath): void => void expectOk(path.publish(ctx()));

  it('stores a path with its event and reads it back, its courses in order', async () => {
    const path = expectOk(LearningPath.create({ productId: PRODUCT, content: content() }, ctx()));
    expectOk(await world.learningPaths.save(path));
    expect((await load(path.id.toUpperCase())).toSnapshot()).toEqual({ ...path.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: LEARNING_PATH_CREATED, payload: { learningPathId: path.id, productId: PRODUCT } }]);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const learningPathId = await stored();
    const [first, second] = [await load(learningPathId), await load(learningPathId)];
    expectOk(first.change(content({ title: 'La primera' }), ctx()));
    expectOk(await world.learningPaths.save(first));
    expectOk(second.change(content({ title: 'La segunda' }), ctx()));
    expectErr(await world.learningPaths.save(second), ConcurrencyError);
    expect((await load(learningPathId)).toSnapshot().content.title).toBe('La primera');
    expect(await world.events()).toHaveLength(2);
  });

  it('lists and counts those of a product, the last changed first, and the published ones of several', async () => {
    const first = await stored({ title: 'Uno' }, publish);
    clock.advance({ seconds: 1 });
    const second = await stored({ title: 'Dos' }, (path) => expectOk(path.archive(ctx())));
    const other = await stored({ title: 'De otro' }, publish, OTHER_PRODUCT);
    expect((await world.learningPaths.listByProduct(PRODUCT.toUpperCase())).map(({ id: of, status }) => [of, status])).toEqual([[second, 'ARCHIVED'], [first, 'PUBLISHED']]);
    expect(await world.learningPaths.countByProduct(PRODUCT)).toBe(2);
    expect(await world.learningPaths.listPublished([PRODUCT])).toEqual([{ id: first, productId: PRODUCT, ...content({ title: 'Uno' }) }]);
    expect(new Set((await world.learningPaths.listPublished([PRODUCT, OTHER_PRODUCT])).map((path) => path.id))).toEqual(new Set([first, other]));
    expect([await world.learningPaths.listByProduct('nada'), await world.learningPaths.countByProduct('nada'), await world.learningPaths.listPublished([])]).toEqual([[], 0, []]);
  });

  it('finds nothing for an unknown id, a value that is not an id, or the path of another organization', async () => {
    const learningPathId = await stored({}, publish);
    for (const unknown of [PRODUCT, 'nada', '']) expect((await world.learningPaths.findById(unknown)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.learningPaths.findById(learningPathId)).isNone()).toBe(true);
      expect([await world.learningPaths.listByProduct(PRODUCT), await world.learningPaths.countByProduct(PRODUCT), await world.learningPaths.listPublished([PRODUCT])]).toEqual([[], 0, []]);
    });
  });
}
