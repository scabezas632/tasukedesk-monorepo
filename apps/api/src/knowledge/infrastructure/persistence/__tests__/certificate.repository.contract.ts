import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { CertificateRepository } from '../../../domain/certificate.repository.js';
import { Certificate, CERTIFICATE_ANNULLED, CERTIFICATE_ISSUED, CERTIFICATE_REISSUED, CERTIFICATE_SHARED, CERTIFICATE_UNSHARED } from '../../../domain/certificate.js';
import type { CertificateFacts } from '../../../domain/certificate.js';

export interface CertificateWorld {
  readonly certificates: CertificateRepository;
  reset(): Promise<void>;
  /** The events written with the certificates, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER_PRODUCT, EDITH, ANA, BETO, ARTICLE, COURSE] = [id('aa'), id('ab'), id('e0'), id('e1'), id('e2'), id('a1'), id('b1')];

/** The suite the in-memory and the Mongo store of the certificates must pass (ADR-0170 §7). */
export function certificateRepositoryContract(make: () => Promise<CertificateWorld>): void {
  let world: CertificateWorld;
  const [ids, clock] = [new FakeIdGenerator(), new FakeClock(new Date('2027-01-05T12:00:00.000Z'))];
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const byCustomer = (contactId = ANA) => contextOfCurrentTenant(contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: false } }));
  const byEditor = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  const facts = (overrides: Partial<CertificateFacts> = {}): CertificateFacts => ({
    productId: PRODUCT, contactId: ANA, kind: 'ARTICLE', subjectId: ARTICLE, name: 'Ana Pérez', title: 'Entrar', academyName: 'Academia', examNumber: 2, earnedAt: new Date('2027-01-03T12:00:00.000Z'), earnedOn: '2027-01-03', signature: null, ...overrides,
  });
  const issued = (overrides: Partial<CertificateFacts> = {}): Certificate => expectOk(Certificate.issue(facts(overrides), byCustomer(overrides.contactId)));
  const stored = async (overrides: Partial<CertificateFacts> = {}): Promise<string> => {
    const certificate = issued(overrides);
    expectOk(await world.certificates.save(certificate));
    return certificate.id;
  };
  const load = async (certificateId: string): Promise<Certificate> => (await world.certificates.findById(certificateId)).unwrap();

  it('stores one with its event and reads it back, by its id and by whose and of what it is', async () => {
    for (const overrides of [{ signature: { name: 'Elena Prado', role: '' } }, { kind: 'COURSE', subjectId: COURSE, examNumber: null }] as const) {
      const certificate = issued(overrides);
      expectOk(await world.certificates.save(certificate));
      const kept = { ...certificate.toSnapshot(), version: 1 };
      expect((await load(certificate.id.toUpperCase())).toSnapshot()).toEqual(kept);
      expect((await world.certificates.findOf(ANA, certificate.toSnapshot().subjectId.toUpperCase())).unwrap().toSnapshot()).toEqual(kept);
    }
    expect((await world.events()).map(({ type }) => type)).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_ISSUED]);
  });

  it('keeps a name that was corrected, and that it was annulled', async () => {
    const certificateId = await stored();
    const corrected = await load(certificateId);
    expectOk(corrected.correctName('Ana María Pérez', byCustomer()));
    expectOk(await world.certificates.save(corrected));
    const annulled = await load(certificateId);
    expectOk(annulled.annul('Se emitió por error.', byEditor()));
    expectOk(await world.certificates.save(annulled));
    expect((await load(certificateId)).toSnapshot()).toEqual({ ...annulled.toSnapshot(), version: 3 });
    expect((await world.events()).map(({ type }) => type).toSorted()).toEqual([CERTIFICATE_ANNULLED, CERTIFICATE_ISSUED, CERTIFICATE_REISSUED]);
  });

  it('keeps the link of one, public or not, and finds it by its code in its organization only', async () => {
    const [mine, others] = [await stored(), await stored({ contactId: BETO })];
    const change = async (certificateId: string, how: (certificate: Certificate) => void): Promise<void> => {
      const certificate = await load(certificateId);
      how(certificate);
      expectOk(await world.certificates.save(certificate));
    };
    const [code, another] = ['c'.repeat(43), 'C'.repeat(43)]; // their case tells them apart
    await change(mine, (certificate) => expectOk(certificate.share(() => code, byCustomer())));
    await change(others, (certificate) => expectOk(certificate.share(() => another, byCustomer(BETO))));
    expect((await load(mine)).toSnapshot().link).toEqual({ code, shared: true });
    expect([(await world.certificates.findByCode(code)).unwrap().id, (await world.certificates.findByCode(another)).unwrap().id]).toEqual([mine, others]);
    await change(mine, (certificate) => expectOk(certificate.unshare(byCustomer())));
    expect((await world.certificates.findByCode(code)).unwrap().toSnapshot()).toMatchObject({ id: mine, version: 3, link: { code, shared: false } });
    for (const unknown of ['', 'nada', `${code}c`]) expect((await world.certificates.findByCode(unknown)).isNone()).toBe(true);
    expect(await inTenant(OTHER_TENANT_ID, async () => (await world.certificates.findByCode(code)).isNone())).toBe(true);
    expect((await world.events()).map(({ type }) => type).toSorted()).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_ISSUED, CERTIFICATE_SHARED, CERTIFICATE_SHARED, CERTIFICATE_UNSHARED]);
    expect(JSON.stringify(await world.events())).not.toContain(code);
    await world.certificates.erase(ANA, PRODUCT);
    expect((await world.certificates.findByCode(code)).isNone()).toBe(true);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const certificateId = await stored();
    const [first, second] = [await load(certificateId), await load(certificateId)];
    expectOk(first.annul('Se emitió por error.', byEditor()));
    expectOk(await world.certificates.save(first));
    expectOk(second.correctName('Ana María Pérez', byCustomer()));
    expectErr(await world.certificates.save(second), ConcurrencyError);
    expect([(await load(certificateId)).toSnapshot().name, (await world.events()).length]).toEqual(['Ana Pérez', 2]);
  });

  it('keeps one of each thing per person: a second one is refused and writes nothing', async () => {
    const certificateId = await stored();
    expectErr(await world.certificates.save(issued({ title: 'Otro título' })), ConcurrencyError);
    expect([(await world.certificates.findOf(ANA, ARTICLE)).unwrap().id, (await world.events()).length]).toEqual([certificateId, 1]);
    await stored({ subjectId: COURSE });
    await stored({ contactId: BETO });
  });

  it('tells those of a person in these products, and those of an article that these people have', async () => {
    const [entered, walked, elsewhere, another] = [await stored(), await stored({ kind: 'COURSE', subjectId: COURSE }), await stored({ productId: OTHER_PRODUCT, subjectId: id('a2') }), await stored({ contactId: BETO })];
    const idsOf = async (productIds: readonly string[]): Promise<ReadonlySet<string>> => new Set((await world.certificates.listOf(ANA, productIds)).map((row) => row.id));
    expect([await idsOf([PRODUCT]), await idsOf([PRODUCT, OTHER_PRODUCT]), await idsOf([])]).toEqual([new Set([entered, walked]), new Set([entered, walked, elsewhere]), new Set()]);
    const people = await world.certificates.ofPeople(ARTICLE, [ANA, BETO, id('e3')]);
    expect(people).toEqual(new Map([[ANA, (await load(entered)).toSnapshot()], [BETO, (await load(another)).toSnapshot()]]));
    expect(await world.certificates.ofPeople(ARTICLE, [])).toEqual(new Map());
  });

  it('counts those of a person in each product, and erases them', async () => {
    const [mine, others] = [await stored(), await stored({ contactId: BETO })];
    await stored({ subjectId: COURSE });
    await stored({ productId: OTHER_PRODUCT, subjectId: id('a2') });
    expect(await world.certificates.countByProduct(ANA.toUpperCase(), [PRODUCT, OTHER_PRODUCT, id('ac')])).toEqual(new Map([[PRODUCT, 2], [OTHER_PRODUCT, 1]]));
    expect(await world.certificates.countByProduct('nada', [PRODUCT])).toEqual(new Map());
    expect(await inTenant(OTHER_TENANT_ID, () => world.certificates.erase(ANA, PRODUCT))).toBe(0);
    expect([await world.certificates.erase('nada', PRODUCT), await world.certificates.erase(ANA.toUpperCase(), PRODUCT), await world.certificates.erase(ANA, PRODUCT)]).toEqual([0, 2, 0]);
    expect([(await world.certificates.findById(mine)).isNone(), (await world.certificates.findById(others)).isSome()]).toEqual([true, true]);
    expect(await world.certificates.countByProduct(ANA, [PRODUCT, OTHER_PRODUCT])).toEqual(new Map([[OTHER_PRODUCT, 1]]));
  });

  it('finds nothing for an unknown id, a value that is not an id, or that of another organization', async () => {
    const certificateId = await stored();
    for (const unknown of [PRODUCT, 'nada', '']) expect([(await world.certificates.findById(unknown)).isNone(), (await world.certificates.findOf(ANA, unknown)).isNone()]).toEqual([true, true]);
    expect((await world.certificates.findOf(BETO, ARTICLE)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect([(await world.certificates.findById(certificateId)).isNone(), (await world.certificates.findOf(ANA, ARTICLE)).isNone()]).toEqual([true, true]);
      expect([await world.certificates.listOf(ANA, [PRODUCT]), await world.certificates.ofPeople(ARTICLE, [ANA]), await world.certificates.countByProduct(ANA, [PRODUCT])]).toEqual([[], new Map(), new Map()]);
    });
  });
}
