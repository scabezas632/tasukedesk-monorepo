import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { activeLowRatingReasons } from '../../shared/kernel/satisfaction-survey-settings.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import { InvalidSurveyRatingError, SurveyNotOpenError } from '../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../domain/satisfaction-survey.repository.js';
import type { SatisfactionSurveyTokenClaims } from './ports/satisfaction-survey-token.js';
export type SubmitSatisfactionSurveyOutcome = 'THANKS' | 'EXPIRED' | 'INVALID';

export interface SubmitSatisfactionSurveyRatingCommand {
  readonly claims: SatisfactionSurveyTokenClaims | undefined;
  readonly tokenStatus: 'active' | 'expired' | undefined;
  readonly rating: number;
  readonly reasonIds: readonly string[];
  readonly comment: string | null;
}

/** ADR-0086 §3, §5: records a rating on POST (GET never votes). */
export class SubmitSatisfactionSurveyRating {
  constructor(
    private readonly surveys: SatisfactionSurveyRepository,
    private readonly products: ReplySettingsDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: SubmitSatisfactionSurveyRatingCommand): Promise<Result<SubmitSatisfactionSurveyOutcome, InvalidSurveyRatingError>> {
    if (command.claims === undefined) return Ok('INVALID');
    if (command.tokenStatus === 'expired') return Ok('EXPIRED');
    const found = await this.surveys.findById(command.claims.surveyId);
    if (found.isNone()) return Ok('INVALID');
    const survey = found.unwrap();
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.claims.tenantId, reason: 'satisfaction-survey-rating' } });
    if (survey.toSnapshot().sentAt === null || survey.isExpired(ctx.now)) return Ok('EXPIRED');
    const settings = await this.products.replySettingsFor(survey.toSnapshot().productId);
    // ADR-0089 §2: an archived reason is refused like an unknown one (a page opened before it was archived still offers it).
    const allowedReasons = settings.isNone() ? [] : activeLowRatingReasons(settings.unwrap().satisfactionSurvey);
    const rated = survey.rate(
      { rating: command.rating, reasonIds: command.reasonIds, allowedReasons, comment: command.comment },
      ctx,
    );
    if (rated.isErr()) {
      const error = rated.unwrapErr();
      if (error instanceof SurveyNotOpenError) return Ok('EXPIRED');
      return Err(error);
    }
    const saved = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => await this.surveys.save(survey));
    if (saved.isErr()) {
      if (saved.unwrapErr() instanceof ConcurrencyError) return Ok('THANKS');
      throw saved.unwrapErr();
    }
    return Ok('THANKS');
  }
}
