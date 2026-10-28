import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { DEFAULT_SATISFACTION_SURVEY_TEMPLATES } from '../../shared/kernel/satisfaction-survey-template.js';
import type { SatisfactionSurveySettings } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { SatisfactionSurveySettingsInput } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type {
  CustomerIssuerTakenError,
  InvalidSatisfactionSurveySettingsError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
  SatisfactionReasonRemovalNotAllowedError,
} from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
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

/** ADR-0086 §1: the PRODUCT_ADMIN turns the satisfaction survey on or off and writes its settings; policy first; audited without the template text. */
export class ConfigureSatisfactionSurvey {
  constructor(
    private readonly products: ProductRepository,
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
      const configured = product.configureSatisfactionSurvey(command, ctx);
      if (configured.isErr()) return configured;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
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
