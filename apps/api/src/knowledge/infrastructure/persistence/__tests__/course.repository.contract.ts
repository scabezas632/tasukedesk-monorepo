import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { CourseRepository } from '../../../domain/course.repository.js';
import { COURSE_CREATED, Course } from '../../../domain/course.js';
import type { CourseContent } from '../../../domain/course.js';

export interface CourseWorld {
  readonly courses: CourseRepository;
  reset(): Promise<void>;
  /** The events written with the courses, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, ANA, ENTER, KEYS] = [id('aa'), id('ab'), id('e1'), id('a1'), id('a2')];

/** The suite the in-memory and the Mongo store of the courses must pass (ADR-0170 §5). */
export function courseRepositoryContract(make: () => Promise<CourseWorld>): void {
  let world: CourseWorld;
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

  const content = (overrides: Partial<CourseContent> = {}): CourseContent => ({ title: 'Primeros pasos', description: 'Para empezar.', audience: '', articleIds: [KEYS, ENTER], certificate: true, language: 'es', translations: [], sections: [], image: null, ...overrides });
  const stored = async (overrides: Partial<CourseContent> = {}, change?: (course: Course) => void, productId = PRODUCT): Promise<string> => {
    const course = expectOk(Course.create({ productId, content: content(overrides) }, ctx()));
    change?.(course);
    expectOk(await world.courses.save(course));
    return course.id;
  };
  const load = async (courseId: string): Promise<Course> => (await world.courses.findById(courseId)).unwrap();
  const publish = (course: Course): void => void expectOk(course.publish(ctx()));

  it('stores a course with its event and reads it back, its articles in order', async () => {
    const course = expectOk(Course.create({ productId: PRODUCT, content: content() }, ctx()));
    expectOk(await world.courses.save(course));
    expect((await load(course.id.toUpperCase())).toSnapshot()).toEqual({ ...course.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: COURSE_CREATED, payload: { courseId: course.id, productId: PRODUCT } }]);
  });

  it('stores one that is not finished', async () => {
    expect((await load(await stored({ description: '', articleIds: [], certificate: false }))).toSnapshot().content).toEqual(content({ description: '', articleIds: [], certificate: false }));
  });

  it('stores what it says, also in other languages, and tells of it with the published ones (ADR-0172 §5, ADR-0178 §2)', async () => {
    const languages = { language: 'en', audience: 'For site crews', translations: [{ language: 'es', title: 'Primeros pasos', description: '', audience: 'Para quien trabaja en terreno' }] } as const;
    const courseId = await stored(languages, publish);
    expect((await load(courseId)).toSnapshot().content).toEqual(content(languages));
    expect(await world.courses.listPublished([PRODUCT])).toEqual([{ id: courseId, productId: PRODUCT, ...content(languages) }]);
  });

  it('stores its image, a drawing or one that was uploaded, and tells of it with the published ones (ADR-0182 §2)', async () => {
    for (const image of [{ kind: 'DRAWING', drawing: 'CALENDAR', variant: 'FIRST' }, { kind: 'DRAWING', drawing: 'HEALTH_HEART', variant: 'SECOND' }, { kind: 'UPLOADED', imageId: KEYS }] as const) {
      const courseId = await stored({ image }, publish);
      expect((await load(courseId)).toSnapshot().content).toEqual(content({ image }));
      expect(await world.courses.listPublished([PRODUCT])).toContainEqual({ id: courseId, productId: PRODUCT, ...content({ image }) });
    }
  });

  it('forgets the image that was taken away, or that another took the place of', async () => {
    const courseId = await stored({ image: { kind: 'UPLOADED', imageId: KEYS } });
    for (const image of [{ kind: 'DRAWING', drawing: 'TEAM', variant: 'SECOND' }, null] as const) {
      const course = await load(courseId);
      expectOk(course.change(content({ image }), ctx()));
      expectOk(await world.courses.save(course));
      expect((await load(courseId)).toSnapshot().content).toEqual(content({ image }));
    }
  });

  it('stores its sections in order, with what each says in other languages, and tells of them with the published ones (ADR-0177 §2)', async () => {
    const sections = [
      { title: 'Para entrar', translations: [{ language: 'en', title: 'Signing in' }], articleIds: [KEYS, ENTER] },
      { title: 'Lo que viene', translations: [], articleIds: [] },
    ] as const;
    const courseId = await stored({ sections }, publish);
    expect((await load(courseId)).toSnapshot().content).toEqual(content({ sections }));
    expect(await world.courses.listPublished([PRODUCT])).toEqual([{ id: courseId, productId: PRODUCT, ...content({ sections }) }]);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const courseId = await stored();
    const [first, second] = [await load(courseId), await load(courseId)];
    expectOk(first.change(content({ title: 'La primera' }), ctx()));
    expectOk(await world.courses.save(first));
    expectOk(second.change(content({ title: 'La segunda' }), ctx()));
    expectErr(await world.courses.save(second), ConcurrencyError);
    expect((await load(courseId)).toSnapshot().content.title).toBe('La primera');
    expect(await world.events()).toHaveLength(2);
  });

  it('lists the courses of the product, the last changed first, archived ones included', async () => {
    const first = await stored({ title: 'Uno' }, publish);
    clock.advance({ seconds: 1 });
    const second = await stored({ title: 'Dos' }, (course) => expectOk(course.archive(ctx())));
    await stored({ title: 'De otro' }, undefined, OTHER_PRODUCT);
    expect(await world.courses.listByProduct(PRODUCT.toUpperCase())).toEqual([
      { id: second, version: 1, productId: PRODUCT, status: 'ARCHIVED', content: content({ title: 'Dos' }), createdAt: clock.now(), createdBy: ANA, updatedAt: clock.now(), updatedBy: ANA },
      expect.objectContaining({ id: first, status: 'PUBLISHED', content: content({ title: 'Uno' }) }),
    ]);
    expect(await world.courses.countByProduct(PRODUCT)).toBe(2);
    expect([await world.courses.listByProduct('nada'), await world.courses.countByProduct('nada')]).toEqual([[], 0]);
  });

  it('lists what the customers of these products see now', async () => {
    const [mine, others] = [await stored({}, publish), await stored({ title: 'De otro' }, publish, OTHER_PRODUCT)];
    await stored({ title: 'Borrador' });
    await stored({ title: 'Archivada' }, (course) => {
      publish(course);
      expectOk(course.archive(ctx()));
    });
    expect(await world.courses.listPublished([PRODUCT])).toEqual([{ id: mine, productId: PRODUCT, ...content() }]);
    expect(new Set((await world.courses.listPublished([PRODUCT, OTHER_PRODUCT])).map((course) => course.id))).toEqual(new Set([mine, others]));
    expect(await world.courses.listPublished([])).toEqual([]);
  });

  it('finds nothing for an unknown id, a value that is not an id, or the course of another organization', async () => {
    const courseId = await stored({}, publish);
    for (const unknown of [PRODUCT, 'nada', '']) expect((await world.courses.findById(unknown)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.courses.findById(courseId)).isNone()).toBe(true);
      expect([await world.courses.listByProduct(PRODUCT), await world.courses.countByProduct(PRODUCT), await world.courses.listPublished([PRODUCT])]).toEqual([[], 0, []]);
    });
  });
}
