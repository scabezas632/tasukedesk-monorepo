import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { Ok } from '../../../../shared/kernel/result.js';
import type { GetLinearTicketIssue, RequestLinearIssue } from '../../../application/linear-ticket-issue-requests.js';
import { LinearTicketIssueController } from '../linear-ticket-issue.controller.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const LINEAR_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const actor: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [], teamIds: [] };
const issue = { id: LINEAR_ID, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' };

/** Review R3-post-issue-passthrough: POST projects the same `{ identifier, url }` as GET, whatever the use case's issue carries (never Linear's id). */
describe('LinearTicketIssueController', () => {
  it.each([true, false])('answers exactly the identifier and the url on POST (created: %s), never the Linear id', async (created) => {
    const statuses: number[] = [];
    const previous = { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' };
    const request = { execute: () => Promise.resolve(Ok({ created, issue, previous })) } as unknown as RequestLinearIssue;
    // Review t9a: POST never reads the ticket a second time after creating its issue (a failure there would turn a created issue into a 5xx).
    const read = { execute: () => Promise.reject(new Error('POST must not read again')) } as unknown as GetLinearTicketIssue;
    const controller = new LinearTicketIssueController(read, request);

    const body = await controller.create({ ticketId: TICKET }, actor, { status: (code: number) => statuses.push(code) });

    expect(body).toStrictEqual({ linked: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, previous: { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' }, creatable: false });
    expect(JSON.stringify(body)).not.toContain(LINEAR_ID);
    expect(statuses).toEqual(created ? [] : [200]);
  });
});
