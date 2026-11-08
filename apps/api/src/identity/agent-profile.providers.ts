import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit, Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { AgentAvatarBytes } from './application/agent-avatar-bytes.js';
import { AgentProfilePolicy } from './application/agent-profile.policy.js';
import { ChangeOwnAvatar } from './application/change-own-avatar.js';
import { EraseDeactivatedAgentProfile } from './application/erase-deactivated-agent-profile.js';
import type { AgentAvatarCleanups, AgentAvatarStore, AvatarImageNormalizer, ProviderPictureFetcher } from './application/ports/agent-avatars.js';
import type { AgentSignIns } from './application/ports/agent-sign-ins.js';
import { RemoveAgentAvatar, RemoveOwnAvatar } from './application/remove-avatar.js';
import { SweepOrphanAgentAvatars } from './application/sweep-orphan-agent-avatars.js';
import { GetAgentAvatar } from './application/get-agent-avatar.js';
import { GetOwnProfile } from './application/get-own-profile.js';
import { LinkOwnIdentity } from './application/link-own-identity.js';
import { TenantProfileDirectory } from './infrastructure/tenant-profile.directory.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import { UnlinkOwnIdentity } from './application/unlink-own-identity.js';
import { UpdateOwnPreferences } from './application/update-own-preferences.js';
import type { AgentSessionRepository } from './domain/agent-session.repository.js';
import type { AgentIdentityProviderRepository } from './domain/agent-identity-provider.repository.js';
import type { AgentRepository } from './domain/agent.repository.js';
import {
  AGENT_AVATAR_CLEANUPS,
  AGENT_AVATAR_STORE,
  AGENT_IDENTITY_PROVIDER_REPOSITORY,
  AGENT_REPOSITORY,
  AGENT_SESSION_REPOSITORY,
  AGENT_SIGN_INS,
  AVATAR_IMAGE_NORMALIZER,
  PROVIDER_PICTURE_FETCHER,
} from './identity.tokens.js';
import { GridFsAgentAvatarStore } from './infrastructure/avatars/gridfs-agent-avatar.store.js';
import { GuardedProviderPictureFetcher } from './infrastructure/avatars/guarded-provider-picture.fetcher.js';
import { S3AgentAvatarStore } from './infrastructure/avatars/s3-agent-avatar.store.js';
import { SharpAvatarImageNormalizer } from './infrastructure/avatars/sharp-avatar-image.normalizer.js';
import { EraseDeactivatedAgentProfileHandler } from './infrastructure/messaging/erase-deactivated-agent-profile.handler.js';
import { AgentAvatarCleanupSchema } from './infrastructure/persistence/agent-avatar-cleanup.schema.js';
import type { AgentAvatarCleanupDoc } from './infrastructure/persistence/agent-avatar-cleanup.schema.js';
import { MongoAgentAvatarCleanups } from './infrastructure/persistence/mongo-agent-avatar-cleanups.js';
import { AgentSignInSchema } from './infrastructure/persistence/agent-sign-in.schema.js';
import type { AgentSignInDoc } from './infrastructure/persistence/agent-sign-in.schema.js';
import { MongoAgentSignIns } from './infrastructure/persistence/mongo-agent-sign-ins.js';
import { SweepOrphanAvatarsTaskHandler } from './infrastructure/scheduling/sweep-orphan-avatars.task-handler.js';

/**
 * ADR-0102 §2.4: the avatars live where `ATTACHMENT_STORE` puts the attachments, in a space of their own. S3 reuses the attachments' bucket, region, prefix, KMS
 * key and endpoint (the same IRSA role reaches `<prefix>/*`); GridFS uses the `agent_avatars` bucket of the organization's database.
 */
export function agentAvatarStoreOf(config: ConfigType<typeof attachmentsConfig>, models: TenantModels): AgentAvatarStore {
  if (config.store !== 's3' || config.s3 === undefined) return new GridFsAgentAvatarStore(models);
  const s3 = config.s3;
  const client = new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }) });
  return new S3AgentAvatarStore(client, { bucket: s3.bucket, prefix: s3.prefix, ...(s3.kmsKeyId === undefined ? {} : { kmsKeyId: s3.kmsKeyId }) });
}

/** Registers the deactivation consumer and the orphan sweep before the dispatcher and the scheduler start (their registries seal then). */
@Injectable()
export class AgentProfileRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(EraseDeactivatedAgentProfile) private readonly erase: EraseDeactivatedAgentProfile,
    @Inject(SweepOrphanAgentAvatars) private readonly sweep: SweepOrphanAgentAvatars,
  ) {}

  onModuleInit(): void {
    this.events.register(new EraseDeactivatedAgentProfileHandler(this.erase));
    this.tasks.register(new SweepOrphanAvatarsTaskHandler(this.sweep));
  }
}

type AvatarUseCase = typeof RemoveOwnAvatar | typeof RemoveAgentAvatar;

export const AGENT_PROFILE_PROVIDERS: Provider[] = [
  { provide: AGENT_AVATAR_STORE, useFactory: agentAvatarStoreOf, inject: [attachmentsConfig.KEY, TENANT_MODELS] },
  { provide: AVATAR_IMAGE_NORMALIZER, useFactory: (): AvatarImageNormalizer => new SharpAvatarImageNormalizer() },
  { provide: PROVIDER_PICTURE_FETCHER, useFactory: (): ProviderPictureFetcher => new GuardedProviderPictureFetcher(new NestAppLogger('ProviderPictureFetcher')) },
  {
    provide: AGENT_AVATAR_CLEANUPS,
    useFactory: (models: TenantModels, tenants: TenantContext): AgentAvatarCleanups =>
      new MongoAgentAvatarCleanups(new TenantScopedCollection(models.model<AgentAvatarCleanupDoc>('AgentAvatarCleanup', AgentAvatarCleanupSchema), tenants)),
    inject: [TENANT_MODELS, TENANT_CONTEXT],
  },
  {
    // ADR-0102 §4.2: written by the session opener (OIDC_SIGN_IN_PROVIDERS), read by the profile and forgotten by the unlink.
    provide: AGENT_SIGN_INS,
    useFactory: (models: TenantModels, tenants: TenantContext): AgentSignIns =>
      new MongoAgentSignIns(new TenantScopedCollection(models.model<AgentSignInDoc>('AgentSignIn', AgentSignInSchema), tenants)),
    inject: [TENANT_MODELS, TENANT_CONTEXT],
  },
  {
    provide: AgentAvatarBytes,
    useFactory: (store: AgentAvatarStore, cleanups: AgentAvatarCleanups, scheduler: Scheduler, clock: Clock) =>
      new AgentAvatarBytes(store, cleanups, scheduler, clock, new NestAppLogger(AgentAvatarBytes.name)),
    inject: [AGENT_AVATAR_STORE, AGENT_AVATAR_CLEANUPS, SCHEDULER, CLOCK],
  },
  { provide: AgentProfilePolicy, useFactory: () => new AgentProfilePolicy() },
  {
    provide: ChangeOwnAvatar,
    useFactory: (
      agents: AgentRepository,
      policy: AgentProfilePolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      store: AgentAvatarStore,
      normalizer: AvatarImageNormalizer,
      pictures: ProviderPictureFetcher,
      providers: AgentIdentityProviderRepository,
      bytes: AgentAvatarBytes,
    ) => new ChangeOwnAvatar(agents, policy, uow, contexts, store, normalizer, pictures, providers, bytes),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_AVATAR_STORE, AVATAR_IMAGE_NORMALIZER, PROVIDER_PICTURE_FETCHER, AGENT_IDENTITY_PROVIDER_REPOSITORY, AgentAvatarBytes],
  },
  ...([RemoveOwnAvatar, RemoveAgentAvatar] as readonly AvatarUseCase[]).map((useCase) => ({
    provide: useCase,
    useFactory: (agents: AgentRepository, policy: AgentProfilePolicy, uow: UnitOfWork, contexts: DomainContextFactory, bytes: AgentAvatarBytes) => new useCase(agents, policy, uow, contexts, bytes),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AgentAvatarBytes],
  })),
  {
    provide: UpdateOwnPreferences,
    useFactory: (agents: AgentRepository, policy: AgentProfilePolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new UpdateOwnPreferences(agents, policy, uow, contexts),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: UnlinkOwnIdentity,
    useFactory: (
      agents: AgentRepository,
      policy: AgentProfilePolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
      sessions: AgentSessionRepository,
      providers: AgentIdentityProviderRepository,
      signIns: AgentSignIns,
    ) => new UnlinkOwnIdentity(agents, policy, uow, contexts, sessions, providers, signIns),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_SESSION_REPOSITORY, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_SIGN_INS],
  },
  {
    provide: LinkOwnIdentity,
    useFactory: (agents: AgentRepository, policy: AgentProfilePolicy, uow: UnitOfWork, contexts: DomainContextFactory, providers: AgentIdentityProviderRepository) => new LinkOwnIdentity(agents, policy, uow, contexts, providers),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AGENT_IDENTITY_PROVIDER_REPOSITORY],
  },
  { provide: TenantProfileDirectory, useFactory: (tenants: TenantRepository) => new TenantProfileDirectory(tenants), inject: [TENANT_REPOSITORY] },
  {
    provide: GetOwnProfile,
    useFactory: (agents: AgentRepository, policy: AgentProfilePolicy, providers: AgentIdentityProviderRepository, signIns: AgentSignIns) =>
      new GetOwnProfile(agents, policy, providers, signIns, new NestAppLogger(GetOwnProfile.name)),
    inject: [AGENT_REPOSITORY, AgentProfilePolicy, AGENT_IDENTITY_PROVIDER_REPOSITORY, AGENT_SIGN_INS],
  },
  {
    provide: GetAgentAvatar,
    useFactory: (agents: AgentRepository, store: AgentAvatarStore) => new GetAgentAvatar(agents, store),
    inject: [AGENT_REPOSITORY, AGENT_AVATAR_STORE],
  },
  {
    provide: EraseDeactivatedAgentProfile,
    useFactory: (agents: AgentRepository, uow: UnitOfWork, contexts: DomainContextFactory, bytes: AgentAvatarBytes) => new EraseDeactivatedAgentProfile(agents, uow, contexts, bytes),
    inject: [AGENT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, AgentAvatarBytes],
  },
  {
    provide: SweepOrphanAgentAvatars,
    useFactory: (agents: AgentRepository, cleanups: AgentAvatarCleanups, store: AgentAvatarStore, clock: Clock) =>
      new SweepOrphanAgentAvatars({ agents, cleanups, store, clock, logger: new NestAppLogger(SweepOrphanAgentAvatars.name) }),
    inject: [AGENT_REPOSITORY, AGENT_AVATAR_CLEANUPS, AGENT_AVATAR_STORE, CLOCK],
  },
  AgentProfileRegistration,
];

/** What other modules may use: the avatar use cases and their store. The profile controllers live in this module. */
export const AGENT_PROFILE_EXPORTS = [ChangeOwnAvatar, RemoveOwnAvatar, RemoveAgentAvatar, AGENT_AVATAR_STORE] as const;
