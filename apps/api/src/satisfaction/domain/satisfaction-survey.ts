import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { isLowRating, isRatingValidForScale, type SatisfactionScale } from '../../shared/kernel/satisfaction-scale.js';
const SURVEY_SOURCES = new Set(['EMAIL', 'WEB', 'API']);
export type SatisfactionSurveySource = 'EMAIL' | 'WEB' | 'API';

export const SATISFACTION_SURVEY_SENT = 'satisfaction.survey-sent';
export const SATISFACTION_SURVEY_SKIPPED = 'satisfaction.survey-skipped';
export const SATISFACTION_RATED = 'satisfaction.rated';

/** ADR-0086 §4: why a survey was not sent (closed set on the skip event). */
export const SurveySkipReason = {
  DISABLED: 'DISABLED',
  TICKET_DISCARDED: 'TICKET_DISCARDED',
  NOT_CUSTOMER_REQUESTER: 'NOT_CUSTOMER_REQUESTER',
  SURVEY_SUPPRESSED: 'SURVEY_SUPPRESSED',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  CHANNEL_WITHOUT_SURVEY: 'CHANNEL_WITHOUT_SURVEY',
  FREQUENCY_CAP: 'FREQUENCY_CAP',
  CYCLE_STALE: 'CYCLE_STALE',
  TICKET_NOT_RESOLVED: 'TICKET_NOT_RESOLVED',
  /** Sealing key missing: a signed survey link cannot be built (ADR-0086 §3). */
  SURVEY_LINK_UNAVAILABLE: 'SURVEY_LINK_UNAVAILABLE',
  /** The survey notice settled without leaving (skipped by a recipient condition, or failed for good); its own reason stays on the notice record. */
  NOTICE_NOT_SENT: 'NOTICE_NOT_SENT',
  /** ADR-0086 §11: the company of the ticket's contact is on the product's exclusion list. */
  EXCLUDED_COMPANY: 'EXCLUDED_COMPANY',
  /** ADR-0086 §11: the ticket's topic is on the product's exclusion list. */
  EXCLUDED_TOPIC: 'EXCLUDED_TOPIC',
} as const;
export type SurveySkipReason = (typeof SurveySkipReason)[keyof typeof SurveySkipReason];

const MAX_COMMENT = 1000;

/** ADR-0089 §1: survey-sent and rated carry scale, source, owner team and topic from version 2 on (the contract still parses version 1). */
export const SATISFACTION_EVENTS_SCHEMA_VERSION = 2;

export interface CapturedLowRatingReason {
  readonly id: string;
  readonly text: string;
}

export interface SatisfactionSurveySnapshot {
  readonly id: string;
  readonly version: number;
  readonly ticketId: string;
  readonly productId: string;
  readonly contactId: string;
  readonly resolutionCycle: number;
  readonly source: SatisfactionSurveySource;
  readonly scale: SatisfactionScale;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string;
  /** The ticket's topic when the survey was opened (ADR-0089 §1); null without one, and on surveys stored before it. */
  readonly topicId: string | null;
  /** ADR-0116 §15: the group the ticket entered through; null without one, and on surveys stored before groups. */
  readonly groupId: string | null;
  /** The alias of that group the customer chose (an id, never its label); null exactly when `groupId` is. */
  readonly aliasId: string | null;
  readonly sentAt: Date | null;
  readonly expiresAt: Date | null;
  readonly rating: number | null;
  readonly reasonIds: readonly string[];
  readonly reasons: readonly CapturedLowRatingReason[];
  readonly comment: string | null;
  readonly ratedAt: Date | null;
}

export interface OpenSatisfactionSurveyInput {
  readonly ticketId: string;
  readonly productId: string;
  readonly contactId: string;
  readonly resolutionCycle: number;
  readonly source: string;
  readonly scale: SatisfactionScale;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string;
  readonly topicId: string | null;
  /** ADR-0116 §15: the group and the alias the ticket entered through; both null (or left out) when it entered through no group. */
  readonly groupId?: string | null;
  readonly aliasId?: string | null;
  readonly expiresAt: Date;
}

export interface RateSatisfactionSurveyInput {
  readonly rating: number;
  readonly reasonIds: readonly string[];
  readonly allowedReasons: readonly { readonly id: string; readonly text: string }[];
  readonly comment: string | null;
}

export class SurveyNotOpenError extends Error {
  readonly code = 'SURVEY_NOT_OPEN';
  constructor() {
    super('The satisfaction survey is not open for a response');
  }
}

export class InvalidSurveyRatingError extends Error {
  readonly code = 'INVALID_SURVEY_RATING';
  constructor() {
    super('The rating is not valid for this survey scale');
  }
}

export class InvalidSatisfactionSurveyDataError extends Error {
  readonly code = 'INVALID_SATISFACTION_SURVEY_DATA';
  constructor() {
    super('The satisfaction survey input is invalid');
  }
}

export class SatisfactionSurvey extends AggregateRoot<string> {
  private constructor(private state: SatisfactionSurveySnapshot) {
    super(state.id, state.version);
  }

  static open(input: OpenSatisfactionSurveyInput, ctx: DomainContext): Result<SatisfactionSurvey, InvalidSatisfactionSurveyDataError> {
    if (!validateOpenSurveyInput(input)) return Err(new InvalidSatisfactionSurveyDataError());
    const survey = new SatisfactionSurvey({
      id: ctx.nextId(),
      version: 0,
      ticketId: input.ticketId,
      productId: input.productId,
      contactId: input.contactId,
      resolutionCycle: input.resolutionCycle,
      source: input.source as SatisfactionSurveySource,
      scale: input.scale,
      assigneeId: input.assigneeId,
      ownerTeamId: input.ownerTeamId,
      topicId: input.topicId,
      ...entryOf(input.groupId ?? null, input.aliasId ?? null),
      sentAt: null,
      expiresAt: input.expiresAt,
      rating: null,
      reasonIds: [],
      reasons: [],
      comment: null,
      ratedAt: null,
    });
    return Ok(survey);
  }

  static fromSnapshot(snapshot: SatisfactionSurveySnapshot): SatisfactionSurvey {
    return new SatisfactionSurvey(snapshot);
  }

  get resolutionCycle(): number {
    return this.state.resolutionCycle;
  }

  get sentAt(): Date | null {
    return this.state.sentAt;
  }

  isExpired(now: Date): boolean {
    return this.state.expiresAt !== null && now >= this.state.expiresAt;
  }

  /** Records that the notice left (ADR-0086 §9); idempotent once sent (retries must not emit again). */
  markSent(ctx: DomainContext): Result<void, never> {
    if (this.state.sentAt !== null) return Ok(undefined);
    const sentAt = ctx.now;
    this.state = { ...this.state, sentAt };
    this.record(
      eventOf(
        SATISFACTION_SURVEY_SENT,
        { type: 'SatisfactionSurvey', id: this.id, productId: this.state.productId },
        {
          ticketId: this.state.ticketId,
          surveyId: this.id,
          productId: this.state.productId,
          resolutionCycle: this.state.resolutionCycle,
          assigneeId: this.state.assigneeId,
          ownerTeamId: this.state.ownerTeamId,
          ...this.projectionFacts(),
        },
        ctx,
        SATISFACTION_EVENTS_SCHEMA_VERSION,
      ),
    );
    return Ok(undefined);
  }

  /** What the CSAT projection of `analytics` needs on every survey event, so it never reads this context's store (ADR-0089 §1). */
  private projectionFacts(): {
    readonly scale: SatisfactionScale;
    readonly source: SatisfactionSurveySource;
    readonly topicId: string | null;
    readonly groupId: string | null;
    readonly aliasId: string | null;
  } {
    return { scale: this.state.scale, source: this.state.source, topicId: this.state.topicId, groupId: this.state.groupId, aliasId: this.state.aliasId };
  }

  static recordSkipped(
    input: { readonly ticketId: string; readonly productId: string; readonly resolutionCycle: number; readonly reason: SurveySkipReason },
    ctx: DomainContext,
  ): Result<ReturnType<typeof eventOf>, InvalidSatisfactionSurveyDataError> {
    if (!isCanonicalUuid(input.ticketId) || !isCanonicalUuid(input.productId)) return Err(new InvalidSatisfactionSurveyDataError());
    if (!Number.isInteger(input.resolutionCycle) || input.resolutionCycle < 1) return Err(new InvalidSatisfactionSurveyDataError());
    if (!(Object.values(SurveySkipReason) as readonly string[]).includes(input.reason)) return Err(new InvalidSatisfactionSurveyDataError());
    const id = ctx.nextId();
    return Ok(
      eventOf(
      SATISFACTION_SURVEY_SKIPPED,
      { type: 'SatisfactionSurvey', id, productId: input.productId },
        { ticketId: input.ticketId, productId: input.productId, resolutionCycle: input.resolutionCycle, reason: input.reason },
        ctx,
      ),
    );
  }

  /** ADR-0086 §5: editable until expiry; last POST wins. Comment is plain text up to 1,000 characters. */
  rate(input: RateSatisfactionSurveyInput, ctx: DomainContext): Result<void, SurveyNotOpenError | InvalidSurveyRatingError> {
    if (this.state.sentAt === null || this.isExpired(ctx.now)) return Err(new SurveyNotOpenError());
    if (!isRatingValidForScale(this.state.scale, input.rating)) return Err(new InvalidSurveyRatingError());
    let comment = input.comment === null ? null : input.comment.trim();
    if (comment === '') comment = null;
    if (comment !== null && characterCount(comment) > MAX_COMMENT) return Err(new InvalidSurveyRatingError());
    // ADR-0163 §7: only a low rating has reasons. One marked before the rating went up still comes with it: it is discarded, never a reason to lose the vote.
    const reasonIds = isLowRating(this.state.scale, input.rating) ? [...new Set(input.reasonIds)] : [];
    const allowed = new Map(input.allowedReasons.map((r) => [r.id, r.text]));
    const reasons: CapturedLowRatingReason[] = [];
    for (const reasonId of reasonIds) {
      if (!isCanonicalUuid(reasonId)) return Err(new InvalidSurveyRatingError());
      const text = allowed.get(reasonId);
      if (text === undefined) return Err(new InvalidSurveyRatingError());
      reasons.push({ id: reasonId, text });
    }
    this.state = {
      ...this.state,
      rating: input.rating,
      reasonIds: reasons.map((r) => r.id),
      reasons,
      comment,
      ratedAt: ctx.now,
    };
    this.record(
      eventOf(
        SATISFACTION_RATED,
        { type: 'SatisfactionSurvey', id: this.id, productId: this.state.productId },
        {
          ticketId: this.state.ticketId,
          surveyId: this.id,
          productId: this.state.productId,
          resolutionCycle: this.state.resolutionCycle,
          assigneeId: this.state.assigneeId,
          rating: input.rating,
          reasonIds: reasons.map((r) => r.id),
          hasComment: comment !== null && comment !== '',
          ownerTeamId: this.state.ownerTeamId,
          ...this.projectionFacts(),
        },
        ctx,
        SATISFACTION_EVENTS_SCHEMA_VERSION,
      ),
    );
    return Ok(undefined);
  }

  toSnapshot(): SatisfactionSurveySnapshot {
    return {
      ...this.state,
      sentAt: this.state.sentAt === null ? null : new Date(this.state.sentAt),
      expiresAt: this.state.expiresAt === null ? null : new Date(this.state.expiresAt),
      ratedAt: this.state.ratedAt === null ? null : new Date(this.state.ratedAt),
      reasonIds: [...this.state.reasonIds],
      reasons: this.state.reasons.map((r) => ({ ...r })),
    };
  }
}

export function validateOpenSurveyInput(input: OpenSatisfactionSurveyInput): boolean {
  return (
    isCanonicalUuid(input.ticketId) &&
    isCanonicalUuid(input.productId) &&
    isCanonicalUuid(input.contactId) &&
    isCanonicalUuid(input.ownerTeamId) &&
    (input.topicId === null || isCanonicalUuid(input.topicId)) &&
    Number.isInteger(input.resolutionCycle) &&
    input.resolutionCycle >= 1 &&
    SURVEY_SOURCES.has(input.source) &&
    (input.assigneeId === null || isCanonicalUuid(input.assigneeId))
  );
}

/**
 * ADR-0116 §15: the group and the alias the ticket entered through, as ids, or neither. Group bookkeeping never blocks a survey: a partial pair, or one
 * that is not ids, opens the survey with no entry instead of refusing it.
 */
const entryOf = (groupId: string | null, aliasId: string | null): { readonly groupId: string | null; readonly aliasId: string | null } =>
  groupId !== null && aliasId !== null && isCanonicalUuid(groupId) && isCanonicalUuid(aliasId) ? { groupId, aliasId } : { groupId: null, aliasId: null };
