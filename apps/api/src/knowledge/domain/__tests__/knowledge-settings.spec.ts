import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidKnowledgeSettingsError } from '../article.errors.js';
import { KNOWLEDGE_SETTINGS_CHANGED, KnowledgeSettings, MAX_ACADEMY_NAME } from '../knowledge-settings.js';
import type { KnowledgeSettingsValues } from '../knowledge-settings.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const ctx = () => new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-24T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } });

const values = (overrides: Partial<KnowledgeSettingsValues> = {}): KnowledgeSettingsValues => ({ suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, ...overrides });

/** ADR-0170 §4, §7, §8: «Sugerir artículos en el widget», «Nombre de la academia», «Dirección de la academia» and «Certificados con enlace público», for each product. */
describe('the settings of the academy of a product', () => {
  it('suggest nothing and make no certificate public until somebody turns it on, and the academy has neither name nor page', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expect(settings.values).toEqual(values());
    expect(settings.version).toBe(0);
  });

  it('are changed with an event that says which product and what it is now', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    const all = { suggestsArticles: true, academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia', sharesCertificates: true };
    expectOk(settings.change(all, ctx()));
    expect(settings.toSnapshot()).toMatchObject({ productId: PRODUCT, ...all, updatedBy: ANA, updatedAt: new Date('2026-12-24T12:00:00.000Z') });
    const [event] = settings.pullEvents();
    expect(event).toMatchObject({ type: KNOWLEDGE_SETTINGS_CHANGED, aggregateType: 'KnowledgeSettings', aggregateId: PRODUCT, productId: PRODUCT, payload: { productId: PRODUCT, keys: ['suggestsArticles', 'academyName', 'academyUrl', 'sharesCertificates'], suggestsArticles: true, sharesCertificates: true } });
    expect(knowledgeEventSchemas['knowledge.settings-changed'].safeParse(event?.payload).success).toBe(true);
  });

  it('record nothing when they stay as they were', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expectOk(settings.change(values(), ctx()));
    expectOk(settings.change({}, ctx()));
    expectOk(settings.change({ academyName: '  ', academyUrl: ' ' }, ctx())); // nothing but spaces is no name and no page
    expect(settings.pullEvents()).toEqual([]);
    expect(settings.values).toEqual(values());
  });

  it('change one by one: who sends one leaves the others as somebody else left them', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expectOk(settings.change({ academyName: 'Academia iBuilder' }, ctx()));
    expectOk(settings.change({ suggestsArticles: true }, ctx()));
    expectOk(settings.change({ academyUrl: ' https://app.example.com ' }, ctx()));
    expectOk(settings.change({ sharesCertificates: true }, ctx()));
    expect(settings.values).toEqual({ suggestsArticles: true, academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/', sharesCertificates: true });
    expect(settings.pullEvents().map(({ payload }) => payload)).toEqual([
      { productId: PRODUCT, keys: ['academyName'], suggestsArticles: false, sharesCertificates: false },
      { productId: PRODUCT, keys: ['suggestsArticles'], suggestsArticles: true, sharesCertificates: false },
      { productId: PRODUCT, keys: ['academyUrl'], suggestsArticles: true, sharesCertificates: false },
      { productId: PRODUCT, keys: ['sharesCertificates'], suggestsArticles: true, sharesCertificates: true },
    ]);
  });

  it('change all or nothing', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expect(expectErr(settings.change({ suggestsArticles: true, academyName: 'Academia', academyUrl: 'http://app.example.com' }, ctx()), InvalidKnowledgeSettingsError)).toMatchObject({ field: 'academyUrl', reason: 'INVALID' });
    expect(settings.values).toEqual(values());
    expect(settings.pullEvents()).toEqual([]);
  });

  it('keep the name of the academy on one line, in one Unicode form and with a bounded length', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expectOk(settings.change({ academyName: ' Capacitacio\u0301n ' }, ctx()));
    expect(settings.values.academyName).toBe('Capacitaci\u00f3n');
    expectOk(settings.change({ academyName: '👋'.repeat(MAX_ACADEMY_NAME) }, ctx()));
    for (const [academyName, reason] of [['x'.repeat(MAX_ACADEMY_NAME + 1), 'TOO_LONG'], ['Academia\niBuilder', 'INVALID']] as const) {
      expect(expectErr(settings.change({ academyName }, ctx()), InvalidKnowledgeSettingsError)).toMatchObject({ field: 'academyName', reason });
    }
    expect(settings.values.academyName).toBe('👋'.repeat(MAX_ACADEMY_NAME));
  });
});
