import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../shared/kernel/domain-event.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { AgentInactiveError, InsufficientRoleError, InvitationProviderNotAllowedError } from '../domain/identity.errors.js';
import type { AgentNotFoundError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import { loadAgent } from './load-agent.js';
import type { AgentInvitation, AgentInvitationStore } from './ports/agent-invitations.js';
import type { SignInSecrets } from './ports/oidc-sign-in.js';

/** ADR-0069 §4: an invitation is delivered by hand, so it lives 72 hours: the next working day, or after a weekend. */
export const AGENT_INVITATION_TTL_SECONDS = 72 * 3600;

export const AGENT_INVITATION_ISSUED = 'identity.agent-invitation-issued';
export const AGENT_INVITATION_REVOKED = 'identity.agent-invitation-revoked';
export const AGENT_INVITATION_REDEEMED = 'identity.agent-invitation-redeemed';

/** Why a live invitation stopped working before it was redeemed (ADR-0069 §5, §9). */
export type InvitationRevocationReason = 'REVOKED' | 'REPLACED' | 'IDENTITY_LINKED' | 'AGENT_DEACTIVATED';

/** Invitations change no aggregate: their facts are recorded on the agent they are for (`EventRecorder`), ids only, never the value or its digest (ADR-0069 §9). */
const onAgent = (agentId: string) => ({ type: 'Agent', id: agentId, productId: null });

function revokedEvent(invitation: AgentInvitation, reason: InvitationRevocationReason, ctx: DomainContext): DomainEvent {
  return eventOf(AGENT_INVITATION_REVOKED, onAgent(invitation.agentId), { agentId: invitation.agentId, invitationId: invitation.id, reason }, ctx);
}

/**
 * ADR-0069 §5: a link by hand, a deactivation or a revocation burns the live invitation of the agent. Called inside the unit of work of that change, so the invitation stays
 * when the change rolls back; the revocation is recorded only when one was still live.
 */
export async function burnInvitationOf(
  invitations: Pick<AgentInvitationStore, 'removeOf'>,
  events: EventRecorder,
  agentId: string,
  reason: InvitationRevocationReason,
  ctx: DomainContext,
): Promise<void> {
  const removed = await invitations.removeOf(agentId, ctx.now);
  if (removed.isSome()) await events.record([revokedEvent(removed.unwrap(), reason, ctx)]);
}

export interface IssueAgentInvitationCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly agentId: string;
  /** The slug of a code-flow provider of the organization. */
  readonly provider: string;
  readonly correlationId?: string;
}

/** What the admin gets once: the link value (the panel builds `<origin>/invitation#<value>`, ADR-0069 §3) and when it expires. Never answered again. */
export interface IssuedAgentInvitation {
  readonly invitation: string;
  readonly expiresAt: Date;
}

export type IssueAgentInvitationError = InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError | AgentInactiveError | InvitationProviderNotAllowedError | ConcurrencyError;

/**
 * ADR-0069: a TENANT_ADMIN issues a single-use link for an ACTIVE agent, bound to a usable code-flow provider of the organization (never a bridge). The value has 256 random
 * bits; only its SHA-256 is kept, for 72 hours. Issuing replaces the agent's live invitation, which stops working at once (recorded as `REPLACED`). The value leaves here once
 * and never reaches a log or an event. A concurrent issue for the same agent that won the race is a 409.
 */
export class IssueAgentInvitation {
  constructor(
    private readonly agents: AgentRepository,
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlug'>,
    private readonly invitations: AgentInvitationStore,
    private readonly secrets: Pick<SignInSecrets, 'random' | 'digestOf'>,
    private readonly events: EventRecorder,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: IssueAgentInvitationCommand): Promise<Result<IssuedAgentInvitation, IssueAgentInvitationError>> {
    const { actor } = command;
    const allowed = this.policy.check(actor, 'INVITE_IDENTITY', command.agentId);
    if (allowed.isErr()) return allowed;
    if (actor.type !== 'AGENT') return Err(new InsufficientRoleError('TENANT_ADMIN')); // the policy refused it already: this narrows the type for `issuedBy`
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<IssuedAgentInvitation, IssueAgentInvitationError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      const agent = loaded.unwrap();
      if (!agent.toSnapshot().active) return Err(new AgentInactiveError(agent.id));
      const found = await this.providers.findBySlug(command.provider);
      const provider = found.isSome() && found.unwrap().isUsable() && found.unwrap().oidc() !== undefined ? found.unwrap() : undefined;
      if (provider === undefined) return Err(new InvitationProviderNotAllowedError());
      const value = this.secrets.random();
      const expiresAt = new Date(ctx.now.getTime() + AGENT_INVITATION_TTL_SECONDS * 1000);
      const invitation: AgentInvitation = {
        digest: this.secrets.digestOf(value), id: ctx.nextId(), agentId: agent.id, providerId: provider.id, issuedBy: actor.agentId, createdAt: ctx.now, expiresAt,
      };
      const issued = await this.invitations.issue(invitation);
      if (issued.isErr()) return issued;
      const replaced = issued.unwrap();
      await this.events.record([
        ...(replaced.isSome() ? [revokedEvent(replaced.unwrap(), 'REPLACED', ctx)] : []),
        eventOf(AGENT_INVITATION_ISSUED, onAgent(agent.id), { agentId: agent.id, invitationId: invitation.id, provider: provider.slug, expiresAt: expiresAt.toISOString() }, ctx),
      ]);
      return Ok({ invitation: value, expiresAt });
    });
  }
}

/** `SelfAdministrationNotAllowedError` is the policy's own: inviting is not a self-banned action (ADR-0069 §1), so it is never answered here. */
export type RevokeAgentInvitationError = InsufficientRoleError | SelfAdministrationNotAllowedError | AgentNotFoundError;

export interface RevokeAgentInvitationCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly agentId: string;
  readonly correlationId?: string;
}

/**
 * ADR-0069 §5: the admin takes back the live invitation of an agent without issuing another. Idempotent: an agent with none live is no error and records nothing. An agent
 * that does not exist is a 404, as on every other route of an agent (the id is the caller's text: `loadAgent`).
 */
export class RevokeAgentInvitation {
  constructor(
    private readonly agents: AgentRepository,
    private readonly invitations: Pick<AgentInvitationStore, 'removeOf'>,
    private readonly events: EventRecorder,
    private readonly policy: AgentAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokeAgentInvitationCommand): Promise<Result<void, RevokeAgentInvitationError>> {
    const allowed = this.policy.check(command.actor, 'INVITE_IDENTITY', command.agentId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RevokeAgentInvitationError>> => {
      const loaded = await loadAgent(this.agents, command.agentId);
      if (loaded.isErr()) return loaded;
      await burnInvitationOf(this.invitations, this.events, loaded.unwrap().id, 'REVOKED', ctx);
      return Ok(undefined);
    });
  }
}
