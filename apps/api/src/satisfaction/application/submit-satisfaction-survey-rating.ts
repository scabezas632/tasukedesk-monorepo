import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import { InvalidSurveyRatingError, SurveyNotOpenError } from '../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../domain/satisfaction-survey.repository.js';
import type { SatisfactionSurveyTokenClaims } from './ports/satisfaction-survey-token.js';
import { activeLowRatingReasons } from '../../shared/kernel/satisfaction-survey-settings.js';
import { isLowRating } from '../../shared/kernel/satisfaction-scale.js';

/** How many times a rating is decided again after losing its save to a concurrent write. */
export const SUBMIT_RATING_ATTEMPTS = 3;

/** `ASK_REASONS`: a low rating was recorded and the confirmation page offers the optional reasons (ADR-0086 §5). */
export type SubmitSatisfactionSurveyOutcome = 'THANKS' | 'ASK_REASONS' | 'EXPIRED' | 'INVALID';

export interface SubmitSatisfactionSurveyRatingCommand {
  readonly claims: SatisfactionSurveyTokenClaims | undefined;
  readonly tokenStatus: 'active' | 'expired' | undefined;
  readonly rating: number;
  readonly reasonIds: readonly string[];
  readonly comment: string | null;
  /** The page that sent the rating already listed the reasons: a low rating without any is not asked for them again. */
  readonly reasonsOffered: boolean;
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
    const claims = command.claims;
    // ADR-0086 §5: last POST wins. A concurrent write (another POST, the survey's own send or expiry) makes the save stale: read the survey again
    // and decide again, so a rating is never reported as saved when it was not; after SUBMIT_RATING_ATTEMPTS losses the fault surfaces.
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.attempt(command, claims);
      if (outcome.isErr() && outcome.unwrapErr() instanceof ConcurrencyError) {
        if (attempt >= SUBMIT_RATING_ATTEMPTS) throw outcome.unwrapErr();
        continue;
      }
      return outcome as Result<SubmitSatisfactionSurveyOutcome, InvalidSurveyRatingError>;
    }
  }

  private async attempt(
    command: SubmitSatisfactionSurveyRatingCommand,
    claims: SatisfactionSurveyTokenClaims,
  ): Promise<Result<SubmitSatisfactionSurveyOutcome, InvalidSurveyRatingError | ConcurrencyError>> {
    const found = await this.surveys.findById(claims.surveyId);
    if (found.isNone()) return Ok('INVALID');
    const survey = found.unwrap();
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: claims.tenantId, reason: 'satisfaction-survey-rating' } });
    if (survey.toSnapshot().sentAt === null || survey.isExpired(ctx.now)) return Ok('EXPIRED');
    const settings = await this.products.replySettingsFor(survey.toSnapshot().productId);
    // ADR-0089 §2: the page offers only active reasons, but one opened before a reason was archived still shows it, so an archived reason is accepted;
    // an id the product never had is refused.
    const allowedReasons = settings.isNone() ? [] : settings.unwrap().satisfactionSurvey.lowRatingReasons.map(({ id, text }) => ({ id, text }));
    const offersReasons = settings.isSome() && activeLowRatingReasons(settings.unwrap().satisfactionSurvey).length > 0;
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
    if (saved.isErr()) return saved;
    const askReasons = offersReasons && !command.reasonsOffered && command.reasonIds.length === 0 && isLowRating(survey.toSnapshot().scale, command.rating);
    return Ok(askReasons ? 'ASK_REASONS' : 'THANKS');
  }
}
