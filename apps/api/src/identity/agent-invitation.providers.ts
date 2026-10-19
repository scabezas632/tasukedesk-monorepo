import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AgentAdministrationPolicy } from './application/agent-administration.policy.js';
import { IssueAgentInvitation, RevokeAgentInvitation } from './application/agent-invitations.js';
import type { AgentInvitationStore } from './application/ports/agent-invitations.js';
import type { SignInSecrets } from './application/ports/oidc-sign-in.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import type { AgentRepository } from './domain/agent.repository.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_INVITATION_MODEL, AGENT_INVITATION_STORE, AGENT_REPOSITORY, SIGN_IN_SECRETS } from './identity.tokens.js';
import { AgentInvitationSchema } from './infrastructure/persistence/agent-invitation.schema.js';
import type { AgentInvitationDoc } from './infrastructure/persistence/agent-invitation.schema.js';
import { MongoAgentInvitationStore } from './infrastructure/persistence/mongo-agent-invitation.store.js';

/**
 * The invitations to link an identity to an agent (ADR-0069), kept out of the identity module to keep it readable: the tenant-scoped store (its model in the location of
 * each organization, through `TenantModels`) and the use cases of the administration. The secrets are those of the sign-in (256 random bits, SHA-256).
 */
export const AGENT_INVITATION_PROVIDERS: readonly Provider[] = [
  { provide: AGENT_INVITATION_MODEL, useFactory: (models: TenantModels) => models.model<AgentInvitationDoc>('AgentInvitation', AgentInvitationSchema), inject: [TENANT_MODELS] },
  {
    provide: AGENT_INVITATION_STORE,
    useFactory: (model: Model<AgentInvitationDoc>, tenants: TenantContext) => new MongoAgentInvitationStore(new TenantScopedCollection(model, tenants)),
    inject: [AGENT_INVITATION_MODEL, TENANT_CONTEXT],
  },
  {
    provide: IssueAgentInvitation,
    useFactory: (
      agents: AgentRepository,
      providers: AgentIdentityProviderRepository,
      invitations: AgentInvitationStore,
      secrets: SignInSecrets,
      events: EventRecorder,
      policy: AgentAdministrationPolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
    ) => new IssueAgentInvitation(agents, providers, invitations, secrets, events, policy, uow, contexts),
    inject: [AGENT_REPOSITORY, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_INVITATION_STORE, SIGN_IN_SECRETS, EVENT_RECORDER, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: RevokeAgentInvitation,
    useFactory: (agents: AgentRepository, invitations: AgentInvitationStore, events: EventRecorder, policy: AgentAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
      new RevokeAgentInvitation(agents, invitations, events, policy, uow, contexts),
    inject: [AGENT_REPOSITORY, AGENT_INVITATION_STORE, EVENT_RECORDER, AgentAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
];
