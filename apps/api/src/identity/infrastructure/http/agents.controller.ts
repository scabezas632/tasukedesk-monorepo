import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  agentCreatedSchema,
  agentInvitationIssuedSchema,
  agentListSchema,
  agentSchema,
  grantKnowledgeRoleRequestSchema,
  grantProductRoleRequestSchema,
  issueAgentInvitationRequestSchema,
  linkIdentityRequestSchema,
  listAgentsQuerySchema,
  registerAgentRequestSchema,
  searchAgentsRequestSchema,
} from '@tasuke/contracts';
import type { Agent, AgentCreated, AgentInvitationIssued, AgentList, GrantKnowledgeRoleRequest, GrantProductRoleRequest, IssueAgentInvitationRequest, LinkIdentityRequest, ListAgentsQuery, RegisterAgentRequest, SearchAgentsRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { GetAgent } from '../../application/get-agent.js';
import { DeactivateAgent } from '../../application/deactivate-agent.js';
import { ReactivateAgent } from '../../application/reactivate-agent.js';
import { GrantKnowledgeRole } from '../../application/grant-knowledge-role.js';
import { GrantProductRole } from '../../application/grant-product-role.js';
import { IssueAgentInvitation, RevokeAgentInvitation } from '../../application/agent-invitations.js';
import { LinkAgentIdentity } from '../../application/link-agent-identity.js';
import { ListAgents } from '../../application/list-agents.js';
import type { AdministeredAgentRow } from '../../application/ports/agent.reader.js';
import { RegisterAgent } from '../../application/register-agent.js';
import { RevokeKnowledgeRole } from '../../application/revoke-knowledge-role.js';
import { RevokeProductRole } from '../../application/revoke-product-role.js';
import { SetBulletinPublisher } from '../../application/set-bulletin-publisher.js';
import { SetPrivacyOfficer } from '../../application/set-privacy-officer.js';
import { SetTenantAdmin } from '../../application/set-tenant-admin.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';
import { avatarWireOf } from './agent-avatar.wire.js';

/** The id of an agent in a path. Any text up to a bound: what is not an agent's id is "not found" (404), the same as an id that does not exist. */
const agentPath = z.object({ id: z.string().min(1).max(100) });
type AgentPath = z.infer<typeof agentPath>;
/**
 * The ids of an agent and of a product in a path: any text up to a bound, and what is not an id is refused by the use case, never repeated. For an agent that is a 404
 * AGENT_NOT_FOUND (checked first on both routes); for a product it is a 422 INVALID_AGENT_DATA naming `productId` when granting (a product that does not exist is the same
 * 422) and a 404 MEMBERSHIP_NOT_FOUND when revoking (no membership can be in it).
 */
const rolePath = z.object({ id: z.string().min(1).max(100), productId: z.string().min(1).max(100) });
type RolePath = z.infer<typeof rolePath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
// ADR-0030: the tenant admin mark keeps its published name on the wire.
const toWire = ({ tenantAdmin, invitation, avatar, ...row }: AdministeredAgentRow): Agent => ({
  ...row,
  avatar: avatarWireOf(row.id, avatar),
  platformAdmin: tenantAdmin,
  memberships: row.memberships.map((m) => ({ ...m })),
  knowledgeMemberships: row.knowledgeMemberships.map((m) => ({ ...m })),
  identities: row.identities.map((i) => ({ ...i })),
  invitation: invitation === null ? null : { expiresAt: invitation.expiresAt.toISOString() },
});

/**
 * The administration of agents over HTTP (ADR-0016, ADR-0017): tenant administration (reading is open to a PRODUCT_ADMIN for the agents of their product, ADR-0036), so every route is an agent's (a Tasuke access token) and the use case decides
 * who may (golden rule 9): the guard only authenticates. An adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem (`orProblem`); nothing here knows a rule of the domain. What is read has no personal data: see `agentSchema`.
 */
@Controller({ path: 'agents', version: '1' })
export class AgentsController {
  constructor(
    private readonly listAgents: ListAgents,
    private readonly getAgent: GetAgent,
    private readonly registerAgent: RegisterAgent,
    private readonly linkAgentIdentity: LinkAgentIdentity,
    private readonly grantProductRole: GrantProductRole,
    private readonly revokeProductRole: RevokeProductRole,
    private readonly grantPersonKnowledgeRole: GrantKnowledgeRole,
    private readonly revokePersonKnowledgeRole: RevokeKnowledgeRole,
    private readonly setBulletinPublisher: SetBulletinPublisher,
    private readonly setPrivacyOfficer: SetPrivacyOfficer,
    private readonly setTenantAdmin: SetTenantAdmin,
    private readonly deactivateAgent: DeactivateAgent,
    private readonly reactivateAgent: ReactivateAgent,
    private readonly issueAgentInvitation: IssueAgentInvitation,
    private readonly revokeAgentInvitation: RevokeAgentInvitation,
  ) {}

  /**
   * ADR-0017: a tenant admin creates an agent (no auto-provisioning); it starts active, with no role and not a tenant admin, and has no identity until one is linked.
   * 201 answers its id. The e-mail goes to the aggregate only (it maps Slack users): it is not answered, audited or logged. 403 to any other agent.
   */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentCreatedSchema, { status: 201, description: 'The agent was registered' })
  @ApiProblems(401, 403, 422, 500)
  async register(@Body({ schema: registerAgentRequestSchema }) body: RegisterAgentRequest, @CurrentActor() actor: AgentActorRef): Promise<AgentCreated> {
    const { agentId } = orProblem(await this.registerAgent.execute({ actor, displayName: body.displayName, ...(body.email === undefined ? {} : { email: body.email }) }));
    return { id: agentId };
  }

  /**
   * ADR-0016: links who the agent is at an identity provider, so that its token exchange and its guards find it. An identity belongs to one agent only: 409 when it is
   * taken, by the agent itself or by another. The subject is opaque and possibly personal, so it goes in and never comes out (not in a response, an event or a log).
   * Linking another identity to one's own account is allowed (it adds no privilege, ADR-0026).
   */
  @Post(':id/identities')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The identity is linked to the agent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async linkIdentity(@Param({ schema: agentPath }) path: AgentPath, @Body({ schema: linkIdentityRequestSchema }) body: LinkIdentityRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.linkAgentIdentity.execute({ actor, agentId: path.id, provider: body.provider, subject: body.subject }));
  }

  /**
   * ADR-0069: a single-use link that lets the person behind the agent sign in with the named code-flow provider and links the identity they prove. 201 answers the link value
   * ONCE (the client builds `<panel origin>/invitation#<value>`) and when it expires (72 hours); only its digest is kept. It replaces the agent's live invitation. Tenant admins
   * only (403), also for themselves; 404 for an agent that does not exist, 409 for a deactivated one, 422 for a provider that is not a usable code-flow one (never a bridge).
   */
  @Post(':id/invitations')
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentInvitationIssuedSchema, { status: 201, description: 'The invitation was issued; its value is never answered again' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async issueInvitation(@Param({ schema: agentPath }) path: AgentPath, @Body({ schema: issueAgentInvitationRequestSchema }) body: IssueAgentInvitationRequest, @CurrentActor() actor: AgentActorRef): Promise<AgentInvitationIssued> {
    const issued = orProblem(await this.issueAgentInvitation.execute({ actor, agentId: path.id, provider: body.provider }));
    return { invitation: issued.invitation, expiresAt: issued.expiresAt.toISOString() };
  }

  /** ADR-0069 §5: the agent's live invitation stops working. Idempotent: 204 whether one was live or not; 404 for an agent that does not exist. Tenant admins only (403). */
  @Delete(':id/invitations')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent has no live invitation' })
  @ApiProblems(401, 403, 404, 422, 500)
  async revokeInvitation(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeAgentInvitation.execute({ actor, agentId: path.id }));
  }

  /** The agents, newest first, a page at a time, optionally those that hold a role in a product, in Desk or, with `application=KNOWLEDGE`, in Dojo (ADR-0170 §9). `application=BULLETINS` lists the people of Shirase (role Publicador or tenant admin), takes no `productId` (422) and is a tenant admin's only (ADR-0173 §9). A tenant admin reads them all; a PRODUCT_ADMIN must name a product they administer (422 without one, 403 for another) and reads the agents that hold a role there (ADR-0036). 403 for any other agent. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listAgentsQuerySchema }) query: ListAgentsQuery, @CurrentActor() actor: AgentActorRef): Promise<AgentList> {
    const page = orProblem(
      await this.listAgents.execute({
        actor,
        ...(query.productId === undefined ? {} : { productId: query.productId }),
        ...(query.application === undefined ? {} : { application: query.application }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /**
   * A SEARCH of the agents («Personas»): a read (it writes nothing, 200) whose text travels in the body so that it never reaches a URL, a proxy or an access log. `q`
   * matches the beginning of the words of the display name; `application` and `productId` narrow each on its own. Same rows, pages and authorization as the listing.
   * Nothing logs the text.
   */
  @Post('search')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentListSchema, { description: 'A page of the agents that match (a read: nothing is written)' })
  @ApiProblems(401, 403, 422, 500)
  async search(@Body({ schema: searchAgentsRequestSchema }) body: SearchAgentsRequest, @CurrentActor() actor: AgentActorRef): Promise<AgentList> {
    const page = orProblem(
      await this.listAgents.execute({
        actor,
        search: body.q === undefined ? {} : { q: body.q },
        ...(body.productId === undefined ? {} : { productId: body.productId }),
        ...(body.application === undefined ? {} : { application: body.application }),
        ...(body.limit === undefined ? {} : { limit: body.limit }),
        ...(body.cursor === undefined ? {} : { cursor: body.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /** One agent. A tenant admin reads any; a PRODUCT_ADMIN one that holds a role in a product they administer, and only its roles there (ADR-0036); any other agent is a 404, as is an id that is not an agent's. The id may be spelled in any case. */
  @Get(':id')
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async get(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<Agent> {
    return toWire(orProblem(await this.getAgent.execute({ actor, agentId: path.id })));
  }

  /**
   * ADR-0017: the role the agent holds in a product: granted when it has none there, changed when it has, and a no-op (204, nothing written) when it is the same. The
   * product must exist (422 `INVALID_AGENT_DATA` otherwise). The roles are read from Tasuke at every request, so it applies at once, token or no token. Nobody grants
   * a role to themselves (403 `SELF_ADMINISTRATION_NOT_ALLOWED`, ADR-0026) and a PRODUCT_ADMIN cannot grant either: tenant admins only.
   */
  @Put(':id/roles/:productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent holds that role in the product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async grantRole(@Param({ schema: rolePath }) path: RolePath, @Body({ schema: grantProductRoleRequestSchema }) body: GrantProductRoleRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.grantProductRole.execute({ actor, agentId: path.id, productId: path.productId, role: body.role }));
  }

  /**
   * ADR-0017: the agent holds no role in the product any more. 404 when it held none. The agent leaves the teams of that product when the event is handled (a team member
   * holds at least AGENT in its product). Same rules as the grant: tenant admins only, and never on oneself.
   */
  @Delete(':id/roles/:productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent holds no role in the product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async revokeRole(@Param({ schema: rolePath }) path: RolePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeProductRole.execute({ actor, agentId: path.id, productId: path.productId }));
  }

  /**
   * ADR-0170 §9: the role the person holds in Dojo (the academy) in a product: granted, changed or a no-op as the one in Desk, which it never touches: with a role here and none in
   * Desk they read no ticket. Same rules as `PUT :id/roles/:productId`: tenant admins only, never on oneself, 422 for a product that does not exist.
   */
  @Put(':id/knowledge-roles/:productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The person holds that role in Dojo in the product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async grantKnowledgeRole(@Param({ schema: rolePath }) path: RolePath, @Body({ schema: grantKnowledgeRoleRequestSchema }) body: GrantKnowledgeRoleRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.grantPersonKnowledgeRole.execute({ actor, agentId: path.id, productId: path.productId, role: body.role }));
  }

  /** ADR-0170 §9: the person holds no role in Dojo in the product any more; their role in Desk and their teams stay. 404 when they held none. Same rules as the grant. */
  @Delete(':id/knowledge-roles/:productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The person holds no role in Dojo in the product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async revokeKnowledgeRole(@Param({ schema: rolePath }) path: RolePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokePersonKnowledgeRole.execute({ actor, agentId: path.id, productId: path.productId }));
  }

  /**
   * ADR-0173 §9: the agent is «Publicador» of Shirase: it publishes bulletins for the whole organization, and reads no ticket, contact or configuration by it. Idempotent.
   * Tenant admins only, never on oneself (403).
   */
  @Put(':id/bulletin-publisher')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent holds the role Publicador' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async grantBulletinPublisher(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setBulletinPublisher.execute({ actor, agentId: path.id, bulletinPublisher: true }));
  }

  /** ADR-0173 §9: the agent is not «Publicador» any more. Idempotent: 204 whether it held the role or not. Same rules as the grant. */
  @Delete(':id/bulletin-publisher')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent does not hold the role Publicador' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async revokeBulletinPublisher(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setBulletinPublisher.execute({ actor, agentId: path.id, bulletinPublisher: false }));
  }

  /**
   * ADR-0191 §2: the agent is «Responsable de privacidad»: it attends the requests about personal data of the whole organization, and opens no inbox nor ticket by it.
   * Idempotent. Tenant admins only, never on oneself (403).
   */
  @Put(':id/privacy-officer')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent attends the requests about personal data' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async grantPrivacyOfficer(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setPrivacyOfficer.execute({ actor, agentId: path.id, privacyOfficer: true }));
  }

  /** ADR-0191 §2: the agent does not attend those requests any more. Idempotent: 204 whether it held the permission or not. Same rules as the grant. */
  @Delete(':id/privacy-officer')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent does not attend the requests about personal data' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async revokePrivacyOfficer(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setPrivacyOfficer.execute({ actor, agentId: path.id, privacyOfficer: false }));
  }

  /**
   * ADR-0017: the agent is a tenant admin (creates products, administers agents and API keys; it does NOT see tickets without a membership). Idempotent: a mark that
   * is already there writes nothing. It applies at once, token or no token. Nobody changes their own mark (403 `SELF_ADMINISTRATION_NOT_ALLOWED`, ADR-0026).
   */
  @Put(':id/platform-admin')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is a platform admin' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  // The method name is the published operationId (agentsMarkPlatformAdmin): it keeps the old name.
  async markPlatformAdmin(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setTenantAdmin.execute({ actor, agentId: path.id, tenantAdmin: true }));
  }

  /**
   * The agent is not a tenant admin any more. Idempotent. The last ACTIVE tenant admin keeps the mark (409 `LAST_PLATFORM_ADMIN`, ADR-0026): through this route it is
   * out of reach, because the actor is an active admin and cannot be the target, so the rule guards every other way in. 403 on oneself.
   */
  @Delete(':id/platform-admin')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is not a platform admin' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async unmarkPlatformAdmin(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setTenantAdmin.execute({ actor, agentId: path.id, tenantAdmin: false }));
  }

  /**
   * Offboarding (ADR-0017): the agent is inactive. Its token stops working at once (the agent is loaded at every request) and its identities no longer exchange; it
   * leaves its teams once the event is handled. Idempotent. Nobody deactivates themselves (403, ADR-0026) and the last active tenant admin is protected (409).
   * `POST :id/reactivation` is the way back.
   */
  @Post(':id/deactivation')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is inactive' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async deactivate(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deactivateAgent.execute({ actor, agentId: path.id }));
  }

  /**
   * The way back from offboarding: the agent is active again and signs in through the identities still linked to it. The panel sessions the deactivation revoked stay revoked
   * and the teams it left are not rejoined. Idempotent; audited with the acting admin. Only a tenant admin, never on themselves (403); a sign-in never reactivates (ADR-0046).
   */
  @Post(':id/reactivation')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is active' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reactivate(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reactivateAgent.execute({ actor, agentId: path.id }));
  }
}
