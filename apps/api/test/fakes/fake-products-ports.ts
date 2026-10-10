import type { AgentProductAccessQuery } from '../../src/products/application/ports/agent-product-access.query.js';
import type { ProductOwnerGrant } from '../../src/products/application/ports/product-owner-grant.port.js';
import type { TeamTicketOwnershipReader } from '../../src/products/application/ports/team-ticket-ownership.reader.js';
import { ProductOwnerUnavailableError } from '../../src/products/domain/product.errors.js';
import type { ProductRole } from '../../src/shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';

/** Agents and their roles, set by the test. An agent that was never `give`n a role is unknown, inactive or without a role: all `None`. */
export class FakeAgentProductAccess implements AgentProductAccessQuery {
  private readonly roles = new Map<string, ProductRole>();

  give(agentId: string, productId: string, role: ProductRole): void {
    this.roles.set(`${agentId}|${productId}`, role);
  }

  revoke(agentId: string, productId: string): void {
    this.roles.delete(`${agentId}|${productId}`);
  }

  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    const role = this.roles.get(`${agentId}|${productId}`);
    return Promise.resolve(role === undefined ? None : Some(role));
  }
}

/** Teams that own tickets, set by the test (the real reader is the ticketing context's, over the tickets collection). */
export class FakeTeamTicketOwnership implements TeamTicketOwnershipReader {
  readonly owners = new Set<string>();

  ownsTickets(teamId: string): Promise<boolean> {
    return Promise.resolve(this.owners.has(teamId));
  }
}

/** Records the PRODUCT_ADMIN grants CreateProduct asks of identity (ADR-0030); `unavailable` plays a creator deactivated meanwhile. */
export class FakeProductOwnerGrant implements ProductOwnerGrant {
  readonly grants: Array<{ agentId: string; productId: string }> = [];
  unavailable = false;

  grantProductAdmin(agentId: string, productId: string): Promise<Result<void, ProductOwnerUnavailableError>> {
    if (this.unavailable) return Promise.resolve(Err(new ProductOwnerUnavailableError()));
    this.grants.push({ agentId, productId });
    return Promise.resolve(Ok(undefined));
  }
}
