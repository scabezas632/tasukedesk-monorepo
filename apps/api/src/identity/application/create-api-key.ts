import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ApiKey } from '../domain/api-key.js';
import type { InvalidApiKeyDataError } from '../domain/api-key.errors.js';
import type { ApiKeyRepository } from '../domain/api-key.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { ApiKeyAdministrationPolicy } from './api-key-administration.policy.js';
import type { ApiKeySecrets } from './ports/api-key-secrets.js';

export interface CreateApiKeyCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly label: string;
  readonly scopes: readonly string[];
  readonly correlationId?: string;
}

export interface CreatedApiKey {
  readonly apiKeyId: string;
  /** The plaintext key, `tsk_<prefix>_<secret>`. This is the only time it exists: it is never stored or logged. */
  readonly key: string;
}

export type CreateApiKeyError = InsufficientRoleError | InvalidApiKeyDataError | ConcurrencyError;

/** ADR-0017: PLATFORM_ADMIN only. The creation is audited by its event, which carries no secret nor hash. */
export class CreateApiKey {
  constructor(
    private readonly keys: ApiKeyRepository,
    private readonly secrets: ApiKeySecrets,
    private readonly policy: ApiKeyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateApiKeyCommand): Promise<Result<CreatedApiKey, CreateApiKeyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const { actor } = command;
    const createdBy = actor.type === 'AGENT' ? actor.agentId : ''; // the policy guarantees an agent; '' fails the aggregate's own check
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    // The driver may re-run the callback after a transient error: a fresh secret and aggregate per attempt, and only
    // the attempt that commits reaches the caller.
    return this.unitOfWork.run(async (): Promise<Result<CreatedApiKey, CreateApiKeyError>> => {
      const generated = this.secrets.generate();
      const issued = ApiKey.issue({ productId: command.productId, label: command.label, scopes: command.scopes, prefix: generated.prefix, secretHash: generated.secretHash, createdBy }, ctx);
      if (issued.isErr()) return issued;
      const key = issued.unwrap();
      const saved = await this.keys.save(key);
      if (saved.isErr()) return saved;
      return Ok({ apiKeyId: key.id, key: generated.plaintext });
    });
  }
}
