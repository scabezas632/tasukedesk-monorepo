import { describe, expect, it } from 'vitest';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { GetTicketQuery, TicketRead, TicketView } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpTicketReader } from '../mcp-ticket-reader.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [], teamIds: [] };

/** ADR-0191 §5: an assistant reads tickets with the panel's own read, except the ones whose data are frozen, which it never learns of. */
describe('McpTicketReader', () => {
  const readerOf = (view: Record<string, unknown> | undefined) => {
    const asked: GetTicketQuery[] = [];
    const read = (query: GetTicketQuery): Result<TicketRead, TicketNotFoundError> => {
      asked.push(query);
      return view === undefined ? Err(new TicketNotFoundError()) : Ok({ view: { viewer: 'AGENT', id: TICKET, ...view } as unknown as TicketView, thread: [] });
    };
    const reader = new McpTicketReader({
      readWithThread: (query) => Promise.resolve(read(query)),
    });
    return { reader, asked };
  };

  it('answers what the panel reads, to the same agent', async () => {
    const { reader, asked } = readerOf({ number: 'BIL-7' });

    expect(expectOk(await reader.execute({ actor: agent, ticketId: TICKET }))).toMatchObject({ id: TICKET, number: 'BIL-7' });
    expect(expectOk(await reader.readWithThread({ actor: agent, ticketId: TICKET }))).toMatchObject({ view: { number: 'BIL-7' }, thread: [] });
    expect(asked).toEqual([{ actor: agent, ticketId: TICKET }, { actor: agent, ticketId: TICKET }]);
  });

  it('does not find a ticket the agent may not see', async () => {
    const { reader } = readerOf(undefined);

    expectErr(await reader.execute({ actor: agent, ticketId: TICKET }), TicketNotFoundError);
    expectErr(await reader.readWithThread({ actor: agent, ticketId: TICKET }), TicketNotFoundError);
  });

  it.each([
    ['an agent, who reads that they are frozen', agent, { frozenAt: FROZEN_AT, contentWithheld: true }],
    ['the privacy officer, who reads it whole in the panel', officer(agent), { frozenAt: FROZEN_AT }],
  ])('does not find a ticket whose data are frozen, for the assistant of %s', async (_, actor, mark) => {
    const { reader } = readerOf(mark);

    expectErr(await reader.execute({ actor, ticketId: TICKET }), TicketNotFoundError);
    expectErr(await reader.readWithThread({ actor, ticketId: TICKET }), TicketNotFoundError);
  });
});
