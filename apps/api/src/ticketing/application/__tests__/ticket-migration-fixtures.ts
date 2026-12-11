import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { MigrationStatus, WorkflowMigrationSource } from '../ports/workflow-migration.directory.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
export const ADMIN = '00000000-0000-7000-8000-0000000000e1';
export const TEAM = '00000000-0000-7000-8000-0000000000b1';

/** The statuses of the product as the current version (3) leaves them. */
export const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1'; // NEW, has a way out
export const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2'; // OPEN, has a way out
export const ARCHIVED_STATUS = '00000000-0000-7000-8000-0000000000c3'; // OPEN, archived: needs a destination
export const DEAD_END = '00000000-0000-7000-8000-0000000000c4'; // WAITING_CUSTOMER, active, no way out: needs a destination
export const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c5'; // SOLVED, has a way out
export const SOLVED_DEAD_END = '00000000-0000-7000-8000-0000000000c6'; // SOLVED, no way out: needs a destination
export const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c7'; // CLOSED
export const UNKNOWN_STATUS = '00000000-0000-7000-8000-0000000000c8'; // not a status of the product

const status = (statusId: string, category: StatusCategory, hasExit: boolean, archived = false): MigrationStatus => ({ statusId, category, archived, hasExit });

export const currentSource = (currentVersion = 3): WorkflowMigrationSource => ({
  currentVersion,
  statuses: [
    status(NEW_STATUS, StatusCategory.NEW, true),
    status(OPEN_STATUS, StatusCategory.OPEN, true),
    status(ARCHIVED_STATUS, StatusCategory.OPEN, false, true),
    status(DEAD_END, StatusCategory.WAITING_CUSTOMER, false),
    status(SOLVED_STATUS, StatusCategory.SOLVED, true),
    status(SOLVED_DEAD_END, StatusCategory.SOLVED, false),
    status(CLOSED_STATUS, StatusCategory.CLOSED, true),
  ],
});

export const adminOf = (productId = PRODUCT, role: 'PRODUCT_ADMIN' | 'AGENT' = 'PRODUCT_ADMIN'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADMIN,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds: [TEAM],
});

let sequence = 0;
const ids = new FakeIdGenerator();

/** A ticket of the product in `statusId`/`category` on workflow `version`, as stored. */
export const aTicketIn = (ctx: DomainContext, statusId: string, category: StatusCategory, version: number, productId = PRODUCT): Ticket => {
  sequence += 1;
  const ticket = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', sequence)),
        productId,
        ownerTeamId: TEAM,
        statusId: NEW_STATUS,
        workflowVersion: version,
        source: 'WEB',
        contactId: '00000000-0000-7000-8000-0000000000cc',
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: ids.next(),
        firstMessageBody: 'Help',
      },
      ctx,
    ),
  );
  if (statusId !== NEW_STATUS) expectOk(ticket.transitionTo({ statusId, statusCategory: category }, ctx));
  return ticket;
};
