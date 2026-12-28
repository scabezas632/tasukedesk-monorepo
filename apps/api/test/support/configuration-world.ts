import { beforeEach } from 'vitest';
import { TEST_TENANT_ID } from './tenant.js';
import { GrantProductRole } from '../../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import type { ProductRole } from '../../src/shared/kernel/actor-ref.js';
import { expectOk } from './result.js';
import { admin, ticketingWorld } from './ticketing-world.js';
import type { Headers } from './ticketing-world.js';
import type { TestAppOptions } from './app.js';

/**
 * The world of the e2e tests of the configuration API (products, teams, statuses, workflows, topics, companies): the ticketing world, with a platform admin that holds no
 * membership anywhere (`owner`, the world's `root`, marked) and the real agents each rule needs: a PRODUCT_ADMIN of a product, and everybody who is NOT one. Call it inside
 * a `describe`: it registers the hooks.
 */
export function configurationWorld(options: Pick<TestAppOptions, 'tenancy' | 'gmail' | 'secretSealing' | 'scheduler' | 'openEscalations' | 'slack' | 'imports' | 'zendeskFetch' | 'apiPublicUrl' | 'customerPublicUrl' | 'statusPublicUrls' | 'academyPublicUrls' | 'mcpSlackRateLimiter' | 'monitoringSignalRateLimiter'> = {}) {
  const w = ticketingWorld(options);
  let owner: Headers;

  beforeEach(async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
  });

  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  /** A real agent that holds the role in the product, with its id and the headers of its token. */
  const agentWith = async (productId: string, role: ProductRole, name = `${role} of a product`): Promise<{ readonly id: string; readonly headers: Headers }> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: name }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId, role }));
    return { id: agentId, headers: await tokenOf(agentId) };
  };

  /** A real, active agent that holds no role anywhere and is not a platform admin. */
  const agentWithoutRole = async (): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Nobody' }));
    return tokenOf(agentId);
  };

  return {
    w,
    agentWithoutRole,
    /** A platform admin with no membership: it creates products and registers companies, and runs no product's configuration (ADR-0017). */
    get owner(): Headers {
      return owner;
    },
    agentWith,
    productAdminOf: async (productId: string): Promise<Headers> => (await agentWith(productId, 'PRODUCT_ADMIN', 'Product Admin')).headers,
    /**
     * Everybody who may NOT change the configuration of product A, each as the headers of a real agent: its AGENT, a SUPERVISOR, an agent of product B, a PRODUCT_ADMIN of B
     * and the platform admin without a membership. (The platform mark does not run a product it has no membership in.)
     */
    notAdminsOfA: async (): Promise<Headers[]> => [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob), (await agentWith(w.productB, 'PRODUCT_ADMIN', 'Admin of B')).headers, owner],
    /**
     * Everybody who may NOT even READ the configuration of product A (ADR-0038: any role in A reads it): an AGENT of B, a PRODUCT_ADMIN of B, an active agent that holds no role
     * anywhere and the platform admin without a membership (the mark gives no access to a product, ADR-0017).
     */
    notMembersOfA: async (): Promise<Headers[]> => [w.agent(w.bob), (await agentWith(w.productB, 'PRODUCT_ADMIN', 'Admin of B')).headers, await agentWithoutRole(), owner],
  };
}
