import type { ReportEntryFilter } from './report-entry-filter.js';
import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';

/** The channel of the ticket a survey was sent for (the survey's source, ADR-0086 §3). */
export type CsatSurveySource = 'EMAIL' | 'WEB' | 'API';

/**
 * What a survey event says about the survey itself: facts fixed when the survey was opened, so any event may write them. `undefined` means the event did
 * not carry the fact (schemaVersion 1, ADR-0089 §1): the store keeps what it already has instead of erasing it.
 */
export interface CsatSurveyFacts {
  readonly surveyId: string;
  readonly productId: string;
  readonly ticketId: string;
  readonly resolutionCycle: number;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string | undefined;
  readonly scale: SatisfactionScale | undefined;
  readonly source: CsatSurveySource | undefined;
  readonly topicId: string | null | undefined;
  /** ADR-0116 §15: the group and the alias the ticket entered through, ids only; `undefined` on events written before groups. */
  readonly groupId: string | null | undefined;
  readonly aliasId: string | null | undefined;
}

export interface CsatSurveySent extends CsatSurveyFacts {
  readonly sentAt: Date;
}

export interface CsatSurveyRating extends CsatSurveyFacts {
  readonly rating: number;
  readonly ratedAt: Date;
  readonly reasonIds: readonly string[];
  /** The survey's version after the rating (the event's `aggregateVersion`): a rating with a version not above the stored one is older and changes nothing. */
  readonly version: number;
}

/** One row of `csat_survey_facts`: a survey (one resolution cycle of a ticket), sent or not yet known to be sent, with its last rating. */
export interface CsatSurveyFact {
  readonly surveyId: string;
  readonly productId: string;
  readonly ticketId: string;
  readonly resolutionCycle: number;
  readonly sentAt: Date | null;
  readonly scale: SatisfactionScale | null;
  readonly source: CsatSurveySource | null;
  readonly assigneeId: string | null;
  readonly ownerTeamId: string | null;
  readonly topicId: string | null;
  /** Null without one, and on rows stored before groups (ADR-0116 §15). */
  readonly groupId: string | null;
  readonly aliasId: string | null;
  readonly rating: number | null;
  readonly ratedAt: Date | null;
  readonly reasonIds: readonly string[];
  /** 0 until a rating is stored. */
  readonly ratingVersion: number;
}

/** What the CSAT report can be broken down by: a fact of the row (`channel` is its `source`). */
export type CsatBreakdownDimension = 'assignee' | 'ownerTeam' | 'topic' | 'channel';

/**
 * The surveys of a sent cohort that share a key of the dimension and a rating: `key` is the id (or the channel code), null when the row has none; `rating` is null
 * for the surveys not rated. Bounded by the keys times the ratings of the scales, never by the number of surveys.
 */
export interface CsatSurveyTally {
  readonly key: string | null;
  readonly scale: SatisfactionScale | null;
  readonly rating: number | null;
  readonly count: number;
}

/**
 * ADR-0089 §1: the CSAT projection of `analytics`, one row per survey, in the tenant of the context (ADR-0030). Fed by the survey events, which arrive at
 * least once and in any order: every write is idempotent, a rating that arrives before its sending is kept, and an older rating never replaces a newer
 * one. Writes join the ambient transaction (the inbox's of the projection handler).
 */
export interface CsatSurveyFactStore {
  recordSent(sent: CsatSurveySent): Promise<void>;
  recordRating(rating: CsatSurveyRating): Promise<void>;
  /**
   * The surveys of the product sent in `[from, to)` (the sent cohort of ADR-0086 §7), rated or not, narrowed by the filter. A product that is not an id answers
   * nothing.
   */
  listSentBetween(productId: string, from: Date, to: Date, filter?: ReportEntryFilter): Promise<readonly CsatSurveyFact[]>;
  /** The same cohort counted by a key of the dimension and a rating, in the store: the rows themselves never reach the caller. A product that is not an id answers nothing. */
  tallySentBetween(productId: string, from: Date, to: Date, dimension: CsatBreakdownDimension, filter?: ReportEntryFilter): Promise<readonly CsatSurveyTally[]>;
}
