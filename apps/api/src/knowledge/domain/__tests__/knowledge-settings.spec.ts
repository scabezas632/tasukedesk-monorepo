import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { KNOWLEDGE_SETTINGS_CHANGED, KnowledgeSettings } from '../knowledge-settings.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ANA = '00000000-0000-7000-8000-0000000000e1';
const ctx = () => new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-24T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } });

/** ADR-0170 §4: «Sugerir artículos en el widget», for each product. */
describe('the settings of the academy of a product', () => {
  it('suggest nothing until somebody turns it on', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    expect(settings.suggestsArticles).toBe(false);
    expect(settings.version).toBe(0);
  });

  it('are changed with an event that says which product and what it is now', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    settings.suggestArticles(true, ctx());
    expect(settings.toSnapshot()).toMatchObject({ productId: PRODUCT, suggestsArticles: true, updatedBy: ANA, updatedAt: new Date('2026-12-24T12:00:00.000Z') });
    const [event] = settings.pullEvents();
    expect(event).toMatchObject({ type: KNOWLEDGE_SETTINGS_CHANGED, aggregateType: 'KnowledgeSettings', aggregateId: PRODUCT, productId: PRODUCT, payload: { productId: PRODUCT, suggestsArticles: true } });
    expect(knowledgeEventSchemas['knowledge.settings-changed'].safeParse(event?.payload).success).toBe(true);
  });

  it('record nothing when they stay as they were', () => {
    const settings = KnowledgeSettings.initial(PRODUCT);
    settings.suggestArticles(false, ctx());
    expect(settings.pullEvents()).toEqual([]);
  });
});
