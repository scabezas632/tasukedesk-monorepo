import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { DEFAULT_SATISFACTION_SURVEY_TEMPLATES } from '../../shared/kernel/satisfaction-survey-template.js';
import type { SatisfactionSurveySettings } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { SatisfactionSurveySettingsInput } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidSatisfactionSurveySettingsError } from '../domain/product.errors.js';
import type {
  CustomerIssuerTakenError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
  SatisfactionReasonRemovalNotAllowedError,
} from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadProduct } from './acknowledgement-settings.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ConfigureSatisfactionSurveyCommand extends SatisfactionSurveySettingsInput {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly correlationId?: string;
}

export type ConfigureSatisfactionSurveyError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | InvalidSatisfactionSurveySettingsError
  | SatisfactionReasonRemovalNotAllowedError
  | ConcurrencyError
  | ProductPrefixTakenError
  | CustomerIssuerTakenError;

/** What the panel reads (ADR-0086 §1): the survey settings as configured, and the default text in the language of the product's customer. */
export interface SatisfactionSurveySettingsView extends SatisfactionSurveySettings {
  readonly defaultTemplate: string;
}

/**
 * ADR-0086 §1: the PRODUCT_ADMIN turns the satisfaction survey on or off and writes its settings; policy first; audited without the template text. The exclusion
 * list (§11) names topics of THIS product, archived ones included (a ticket can still carry one), as automation conditions do (ADR-0085); a company is the
 * organization's, so it is only checked to be an id: one the organization no longer has matches no ticket.
 */
export class ConfigureSatisfactionSurvey {
  constructor(
    private readonly products: ProductRepository,
    private readonly topics: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureSatisfactionSurveyCommand): Promise<Result<void, ConfigureSatisfactionSurveyError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ConfigureSatisfactionSurveyError>> => {
      const loaded = await loadProduct(this.products, productId);
      if (loaded.isErr()) return loaded;
      const product = loaded.unwrap();
      const topics = await this.checkTopics(productId, command.excludedTopicIds);
      if (topics.isErr()) return topics;
      const configured = product.configureSatisfactionSurvey(command, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }

  /** Every listed topic that is an id must be a topic of the product; a value that is not an id is left to the settings parser (`INVALID_EXCLUDED_TOPIC`). */
  private async checkTopics(productId: string, listed: readonly string[] | undefined): Promise<Result<void, InvalidSatisfactionSurveySettingsError>> {
    const ids = (listed ?? []).map((value) => canonicalUuid(value)).filter((id): id is string => id !== undefined);
    if (ids.length === 0 || ids.length < (listed ?? []).length) return Ok(undefined);
    const tree = await this.topics.findByProduct(productId);
    const known = tree.isSome() && ids.every((id) => tree.unwrap().topic(id) !== undefined);
    return known ? Ok(undefined) : Err(new InvalidSatisfactionSurveySettingsError('excludedTopicIds', 'UNKNOWN_TOPIC'));
  }
}

/** The satisfaction survey settings of a product, read by every agent with a role in it (ADR-0038) and the tenant admin; off until configured. */
export class GetSatisfactionSurveySettings {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<SatisfactionSurveySettingsView, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadProduct(this.products, productId);
    if (loaded.isErr()) return loaded;
    const product = loaded.unwrap();
    const survey = product.satisfactionSurvey;
    return Ok({
      ...survey,
      lowRatingReasons: [...survey.lowRatingReasons],
      defaultTemplate: DEFAULT_SATISFACTION_SURVEY_TEMPLATES[product.replySettings.customerLanguage],
    });
  }
}
