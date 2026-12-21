import { listTicketsQuerySchema } from '@tasuke/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TicketsController } from '../tickets.controller.js';

const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [], teamIds: [] } as AgentActorRef;
const FIELD = '00000000-0000-7000-8000-00000000f201';

// ADR-0161 §9: the wire parameters `direction` and `sortCustomFieldId` reach the use case as they came; the use case judges them.
describe('GET /v1/tickets: the order by a column on the wire (ADR-0161 §9)', () => {
  const asked = async (raw: Record<string, string>): Promise<Record<string, unknown>> => {
    const execute = vi.fn(() => Promise.resolve(Ok({ items: [], nextCursor: null })));
    const query = listTicketsQuerySchema.parse(raw);
    await TicketsController.prototype.list.call({ listTickets: { execute } } as never, query, actor);
    return (execute.mock.calls[0] as unknown as [Record<string, unknown>])[0];
  };

  it('hands the use case the order, the direction and the field', async () => {
    expect(await asked({ sort: 'customField', direction: 'desc', productId: '00000000-0000-7000-8000-0000000000aa', sortCustomFieldId: FIELD })).toMatchObject({ sort: 'customField', direction: 'desc', sortCustomFieldId: FIELD });
  });

  it('hands over nothing it was not given, so the lists of before are asked as before', async () => {
    const query = await asked({ sort: 'triage' });
    expect(query).toMatchObject({ sort: 'triage' });
    expect('direction' in query || 'sortCustomFieldId' in query).toBe(false);
  });

  it('refuses at the contract a direction that is neither asc nor desc', () => {
    expect(listTicketsQuerySchema.safeParse({ sort: 'subject', direction: 'up' }).success).toBe(false);
  });
});
