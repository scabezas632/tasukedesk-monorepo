import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { ArticleNotAllowedError, InvalidKnowledgeSettingsError } from '../../domain/article.errors.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { KNOWLEDGE_SETTINGS_CHANGED } from '../../domain/knowledge-settings.js';
import type { KnowledgeSettingsValues } from '../../domain/knowledge-settings.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { ChangeKnowledgeSettings, GetKnowledgeSettings } from '../knowledge-settings.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000af';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const dojo = (role: KnowledgeRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: true, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role }], teamIds: [] });
const desk = (role: ProductRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };

const values = (overrides: Partial<KnowledgeSettingsValues> = {}): KnowledgeSettingsValues => ({ suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false, ...overrides });
const PORTAL = { url: 'https://portal.example', ofGroup: false };
const ADDRESS = { url: 'https://academia.example', forCustomers: true };
const DESIGN = { header: 'logo', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null } as const;

/** ADR-0170 §4, §7, §8, §9, §10: «Sugerir artículos en el widget», «Nombre de la academia», «Dirección de la academia», «Certificados con enlace público» and «Las empresas ven el avance de su gente» are decided by who administers the product. */
describe('the settings of the academy of a product', () => {
  let settings: InMemoryKnowledgeSettingsRepository;
  let change: ChangeKnowledgeSettings;
  let read: GetKnowledgeSettings;

  beforeEach(() => {
    settings = new InMemoryKnowledgeSettingsRepository();
    const policy = new KnowledgeAccessPolicy();
    const products = { findMany: (ids: readonly string[]) => Promise.resolve(ids.includes(PRODUCT) ? [{ id: PRODUCT, name: 'Mesa de ayuda', active: true }] : []) };
    const appearances = { appearanceOf: () => Promise.resolve({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, header: 'logo' as const }) };
    change = new ChangeKnowledgeSettings({ settings, products, appearances, policy, contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()) });
    read = new GetKnowledgeSettings({ settings, appearances, policy, links: { address: ADDRESS }, pages: { portalOf: (productId) => Promise.resolve(productId === PRODUCT ? PORTAL : null) } });
  });

  it('are off until the administrator of the product turns them on, and back', async () => {
    const admin = desk('PRODUCT_ADMIN');
    expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT }))).toEqual({ ...values(), certificate: DESIGN, certificateBrand: certificateBrandOf(DEFAULT_PUBLIC_PAGE_APPEARANCE), certificateAddress: ADDRESS, portal: PORTAL });
    expectOk(await change.execute({ actor: admin, productId: PRODUCT.toUpperCase(), changes: { suggestsArticles: true } }));
    expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT }))).toMatchObject(values({ suggestsArticles: true }));
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { suggestsArticles: true } })); // as it was: nothing is written
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { suggestsArticles: false } }));
    expect(settings.outbox.map((event) => [event.type, event.payload])).toEqual([
      [KNOWLEDGE_SETTINGS_CHANGED, { productId: PRODUCT, keys: ['suggestsArticles'], suggestsArticles: true, sharesCertificates: false, showsCompanyProgress: false }],
      [KNOWLEDGE_SETTINGS_CHANGED, { productId: PRODUCT, keys: ['suggestsArticles'], suggestsArticles: false, sharesCertificates: false, showsCompanyProgress: false }],
    ]);
  });

  it('name the academy and say where it is, which the trail tells without either', async () => {
    const admin = desk('PRODUCT_ADMIN');
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { academyName: '  Academia iBuilder ' } }));
    expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT })).academyName).toBe('Academia iBuilder');
    expectErr(await change.execute({ actor: admin, productId: PRODUCT, changes: { academyName: 'x'.repeat(81) } }), InvalidKnowledgeSettingsError);
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { academyUrl: 'https://app.example.com/academia' } }));
    expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT }))).toMatchObject(values({ academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia' }));
    expect(settings.outbox.map((event) => event.payload)).toEqual([
      { productId: PRODUCT, keys: ['academyName'], suggestsArticles: false, sharesCertificates: false, showsCompanyProgress: false },
      { productId: PRODUCT, keys: ['academyUrl'], suggestsArticles: false, sharesCertificates: false, showsCompanyProgress: false },
    ]);
  });

  it('let the people make their certificates public, or keep them all private', async () => {
    const admin = desk('PRODUCT_ADMIN');
    for (const sharesCertificates of [true, false]) {
      expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { sharesCertificates } }));
      expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT }))).toMatchObject(values({ sharesCertificates }));
    }
    expect(settings.outbox.map((event) => event.payload)).toEqual([true, false].map((sharesCertificates) => ({ productId: PRODUCT, keys: ['sharesCertificates'], suggestsArticles: false, sharesCertificates, showsCompanyProgress: false })));
  });

  it('let the companies see the progress of their people, or keep it from all of them', async () => {
    const admin = desk('PRODUCT_ADMIN');
    for (const showsCompanyProgress of [true, false]) {
      expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { showsCompanyProgress } }));
      expect(expectOk(await read.execute({ actor: admin, productId: PRODUCT }))).toMatchObject(values({ showsCompanyProgress }));
    }
    expect(settings.outbox.map((event) => event.payload)).toEqual([true, false].map((showsCompanyProgress) => ({ productId: PRODUCT, keys: ['showsCompanyProgress'], suggestsArticles: false, sharesCertificates: false, showsCompanyProgress })));
  });

  it('answer the design of the certificates resolved, with the header of the public pages until somebody customises it, and replace it whole', async () => {
    const admin = desk('PRODUCT_ADMIN');
    const view = async () => expectOk(await read.execute({ actor: admin, productId: PRODUCT })).certificate;
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { certificate: { ...DESIGN, title: { es: '', en: '' } } } }));
    expect([settings.outbox, await view()]).toEqual([[], DESIGN]);
    const own = { header: 'band', frame: 'none', medal: false, title: { es: 'Diploma', en: '' }, signature: { name: 'Elena Prado', role: '' } } as const;
    expectOk(await change.execute({ actor: admin, productId: PRODUCT, changes: { certificate: own } }));
    expect(await view()).toEqual({ ...own, title: { es: 'Diploma', en: 'Certificate' } });
    expect(settings.outbox.map((event) => event.payload)).toEqual([expect.objectContaining({ keys: ['certificate'] })]);
  });

  it.each<[string, ActorRef]>([['an editor', dojo('EDITOR')], ['an author', dojo('AUTHOR')], ['a supervisor', desk('SUPERVISOR')], ['the administrator of another product', desk('PRODUCT_ADMIN', GHOST)], ['a customer', customer]])(
    'are neither read nor changed by %s',
    async (_name, actor) => {
      expectErr(await read.execute({ actor, productId: PRODUCT }), ArticleNotAllowedError);
      expectErr(await change.execute({ actor, productId: PRODUCT, changes: { suggestsArticles: true } }), ArticleNotAllowedError);
      expect(settings.outbox).toEqual([]);
    },
  );

  it('are kept for no product that does not exist', async () => {
    expectErr(await change.execute({ actor: desk('PRODUCT_ADMIN', GHOST), productId: GHOST, changes: { suggestsArticles: true } }), ArticleNotAllowedError);
    expect(settings.outbox).toEqual([]);
  });
});
