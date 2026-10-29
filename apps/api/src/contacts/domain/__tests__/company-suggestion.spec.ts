import { contactsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { COMPANY_SUGGESTION_DISMISSED, COMPANY_SUGGESTION_RESTORED, companySuggestionDecisionOf, suggestedContactCount } from '../company-suggestion.js';

const SUGGESTION = '00000000-0000-7000-8000-0000000000ee';
const ADMIN = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const;

/** ADR-0092 §3: when a domain is a suggestion, and the fact of the admin's decision about one. */
describe('company suggestions', () => {
  it.each([
    ['a domain of nobody with contacts without company', { free: false, owned: false, withoutCompany: 12 }, 12],
    ['a domain with no contact without company', { free: false, owned: false, withoutCompany: 0 }, 0],
    ['a free mailbox provider, however many use it', { free: true, owned: false, withoutCompany: 900 }, 0],
    ['a domain a company owns (its contacts are linked to it)', { free: false, owned: true, withoutCompany: 3 }, 0],
  ])('counts %s', (_, facts, expected) => {
    expect(suggestedContactCount(facts)).toBe(expected);
  });

  it.each([
    ['DISMISSED', COMPANY_SUGGESTION_DISMISSED],
    ['RESTORED', COMPANY_SUGGESTION_RESTORED],
  ] as const)('records the decision %s in the admin\'s name, by the id of the suggestion and never its domain', (decision, type) => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-29T10:00:00.000Z')), new FakeIdGenerator()).create({ actor: ADMIN, correlationId: 'corr' });
    const event = companySuggestionDecisionOf(decision, SUGGESTION, ctx);
    expect(event).toMatchObject({ type, aggregateType: 'CompanySuggestion', aggregateId: SUGGESTION, productId: null, schemaVersion: 1, payload: { suggestionId: SUGGESTION }, tenantId: TEST_TENANT_ID, correlationId: 'corr' });
    expect(event.actor).toEqual({ type: 'AGENT', id: ADMIN.agentId });
    expect(contactsEventSchemas[type].safeParse(event.payload).success).toBe(true);
  });
});
