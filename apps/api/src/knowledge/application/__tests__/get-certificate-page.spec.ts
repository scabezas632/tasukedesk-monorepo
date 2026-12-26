import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Certificate } from '../../domain/certificate.js';
import type { KnowledgeSettingsChanges } from '../../domain/knowledge-settings.js';
import { GetCertificatePage } from '../get-certificate-page.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, OTHER, EDITH, ANA, ARTICLE] = [id('aa'), id('ab'), id('e0'), id('e1'), id('a1')];
const CODE = 'c'.repeat(43);
const ana: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const edith: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], teamIds: [] };

/** ADR-0170 §7: what anybody with the link reads, while both keys are on. */
describe('the public page of a certificate', () => {
  let certificates: InMemoryCertificateRepository;
  let settings: InMemoryKnowledgeSettingsRepository;
  let page: GetCertificatePage;
  let active: boolean;
  const [clock, ids] = [new FakeClock(new Date('2027-01-05T12:00:00.000Z')), new FakeIdGenerator()];
  const ctx = (actor: ActorRef = ana) => new DefaultDomainContextFactory(clock, ids).create({ actor });
  const look = (productId: string) => ({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, logo: { light: `https://academia.example/${productId}.png`, dark: null } });

  beforeEach(async () => {
    [certificates, settings, active] = [new InMemoryCertificateRepository(), new InMemoryKnowledgeSettingsRepository(), true];
    page = new GetCertificatePage({
      certificates,
      settings,
      products: { findMany: (productIds) => Promise.resolve(productIds.map((productId) => ({ id: productId, name: 'Libro de Obra', active }))) },
      appearances: { appearanceOf: (productId) => Promise.resolve(look(productId)) },
      links: { urlOf: (code) => `https://academia.example/${code}` },
    });
    await decide({ sharesCertificates: true });
    const certificate = expectOk(
      Certificate.issue({ productId: PRODUCT, contactId: ANA, kind: 'ARTICLE', subjectId: ARTICLE, name: 'Ana Pérez', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', signature: null, examNumber: 2, earnedAt: clock.now(), earnedOn: '2027-01-03' }, ctx()),
    );
    expectOk(certificate.share(() => CODE, ctx()));
    expectOk(await certificates.save(certificate));
  });

  const decide = async (changes: KnowledgeSettingsChanges): Promise<void> => {
    const current = await settings.of(PRODUCT);
    expectOk(current.change(changes, ctx(edith)));
    expectOk(await settings.save(current));
  };
  const change = async (how: (certificate: Certificate) => void): Promise<void> => {
    const found = (await certificates.findByCode(CODE)).unwrap();
    how(found);
    expectOk(await certificates.save(found));
  };
  const shown = (code: string | undefined = CODE, acceptLanguage?: string) => page.execute({ code, acceptLanguage });
  const NONE = { certificate: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE };

  it('says what the certificate says, in the look of the product it is of', async () => {
    await decide({ academyName: 'Otra academia' }); // it stays as it was issued
    expect(await shown()).toEqual({
      locale: 'es',
      certificate: { kind: 'ARTICLE', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedOn: '2027-01-03', name: 'Ana Pérez', annulledAt: null, url: `https://academia.example/${CODE}`, design: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } }, signature: null },
      appearance: look(PRODUCT),
    });
  });

  it('takes the design the product has now and the signature the certificate was issued with, and none once annulled', async () => {
    const signed = expectOk(Certificate.issue({ productId: PRODUCT, contactId: ANA, kind: 'ARTICLE', subjectId: id('a2'), name: 'Ana Pérez', title: 'Salir', academyName: 'Academia', signature: { name: 'Elena Prado', role: 'Dirección' }, examNumber: null, earnedAt: clock.now(), earnedOn: '2027-01-03' }, ctx()));
    expectOk(signed.share(() => OTHER, ctx()));
    expectOk(await certificates.save(signed));
    await decide({ certificate: { header: 'name', frame: 'none', medal: false, title: { es: 'Diploma', en: '' }, signature: { name: 'Otra persona', role: '' } } });
    const design = { header: 'name', frame: 'none', medal: false, title: { es: 'Diploma', en: 'Certificate' } };
    expect((await shown(OTHER)).certificate).toMatchObject({ design, signature: { name: 'Elena Prado', role: 'Dirección' } });
    expect((await shown()).certificate).toMatchObject({ design, signature: null });
    const found = (await certificates.findByCode(OTHER)).unwrap();
    expectOk(found.annul('Error.', ctx(edith)));
    expectOk(await certificates.save(found));
    expect((await shown(OTHER)).certificate).toMatchObject({ design, signature: null });
  });

  it('says it was annulled, when, and neither whose it is nor why', async () => {
    clock.advance({ minutes: 5 });
    await change((certificate) => expectOk(certificate.annul('Se emitió por error.', ctx(edith))));
    const view = await shown();
    expect(view.certificate).toMatchObject({ title: 'Entrar a la obra', name: null, annulledAt: clock.now() });
    for (const secret of ['Ana', 'por error', ANA, EDITH]) expect(JSON.stringify(view)).not.toContain(secret);
  });

  it.each<[string, () => Promise<unknown>, string | undefined]>([
    ['of a link that is not one', () => Promise.resolve(), undefined],
    ['of a link nobody was given', () => Promise.resolve(), 'C'.repeat(43)],
    ['of one its person made private', () => change((certificate) => expectOk(certificate.unshare(ctx()))), CODE],
    ['once the product keeps them private', () => decide({ sharesCertificates: false }), CODE],
    ['of one that was erased', () => certificates.erase(ANA, PRODUCT), CODE],
    ['while its product is not active, because its person cannot come in to make it private', () => Promise.resolve((active = false)), CODE],
  ])('is none, and it does not say why, %s', async (_, before, code) => {
    await before();
    expect(await page.execute({ code, acceptLanguage: undefined })).toEqual({ locale: 'es', ...NONE });
  });

  it('answers again when both keys are on again', async () => {
    await change((certificate) => expectOk(certificate.unshare(ctx())));
    await decide({ sharesCertificates: false });
    await change((certificate) => expectOk(certificate.share(() => OTHER, ctx())));
    expect((await shown()).certificate).toBeNull();
    await decide({ sharesCertificates: true });
    expect((await shown()).certificate).toMatchObject({ name: 'Ana Pérez' });
  });

  it('is in the language the browser asks for first, English or Spanish', async () => {
    expect([(await shown(CODE, 'en-US,en;q=0.9')).locale, (await shown(CODE, 'pt-BR')).locale, (await shown(CODE)).locale]).toEqual(['en', 'es', 'es']);
  });
});
