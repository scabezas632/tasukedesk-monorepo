import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { InvalidKnowledgeSettingsError } from '../domain/article.errors.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeSettingsChanges, KnowledgeSettingsValues } from '../domain/knowledge-settings.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

/** ADR-0170 §9: what a product decided of its academy, for who administers it. */
export class GetKnowledgeSettings {
  constructor(private readonly deps: { readonly settings: KnowledgeSettingsRepository; readonly policy: KnowledgeAccessPolicy }) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<KnowledgeSettingsValues, ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'ADMIN')) return Err(new ArticleNotAllowedError());
    return Ok((await this.deps.settings.of(productId)).values);
  }
}

export interface ChangeKnowledgeSettingsCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly changes: KnowledgeSettingsChanges;
  readonly correlationId?: string | undefined;
}

/** ADR-0170 §4, §8, §9: who administers the product turns its suggestions on and off, names its academy and says where it is. Left as they were, nothing is written. */
export class ChangeKnowledgeSettings {
  constructor(
    private readonly deps: {
      readonly settings: KnowledgeSettingsRepository;
      /** Whether the product exists in the organization: a role naming a product is not proof of it. */
      readonly products: KnowledgeProductDirectory;
      readonly policy: KnowledgeAccessPolicy;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute({ actor, productId: named, changes, correlationId }: ChangeKnowledgeSettingsCommand): Promise<Result<void, ArticleNotAllowedError | InvalidKnowledgeSettingsError | ConcurrencyError>> {
    const productId = canonicalUuid(named) ?? named;
    if (!this.deps.policy.allows(actor, productId, 'ADMIN') || (await this.deps.products.findMany([productId])).length === 0) return Err(new ArticleNotAllowedError());
    const settings = await this.deps.settings.of(productId);
    const changed = settings.change(changes, this.deps.contexts.create({ actor, correlationId }));
    if (changed.isErr()) return changed;
    return settings.peekEvents().length === 0 ? Ok(undefined) : this.deps.settings.save(settings);
  }
}
