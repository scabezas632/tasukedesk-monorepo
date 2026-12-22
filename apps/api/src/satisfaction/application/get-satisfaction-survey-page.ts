import { isLowRating, isRatingValidForScale, SatisfactionScale, type SatisfactionScale as SatisfactionScaleType } from '../../shared/kernel/satisfaction-scale.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearanceDirectory } from '../../ticketing/application/ports/public-page-appearance.directory.js';
import type { ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import type { SatisfactionSurveyTokenClaims } from './ports/satisfaction-survey-token.js';
import type { TicketNumberReader } from './ports/ticket-number.reader.js';
import type { SatisfactionSurveyRepository } from '../domain/satisfaction-survey.repository.js';
import { pickSurveyLocale, type SatisfactionSurveyLocale } from './satisfaction-survey-locale.js';
import { activeLowRatingReasons } from '../../shared/kernel/satisfaction-survey-settings.js';

/** `reasons`: a low rating was recorded and the page offers the optional reasons and comment (ADR-0086 §5). */
export type SatisfactionSurveyPageState = 'form' | 'reasons' | 'thanks' | 'expired' | 'invalid';

export interface SatisfactionSurveyPageView {
  readonly state: SatisfactionSurveyPageState;
  readonly locale: SatisfactionSurveyLocale;
  readonly productName: string;
  readonly ticketNumber: string | null;
  /** The brand of the product (ADR-0163 §2). */
  readonly appearance: PublicPageAppearance;
  readonly scale: SatisfactionScaleType;
  readonly selectedRating: number | null;
  readonly lowRatingReasons: readonly { readonly id: string; readonly text: string }[];
  readonly showReasons: boolean;
  readonly invalidRating: boolean;
  /** The customer's own comment, written back into the reasons form so the next POST (the last one wins) keeps it. */
  readonly comment: string | null;
}

export interface GetSatisfactionSurveyPageQuery {
  readonly claims: SatisfactionSurveyTokenClaims | undefined;
  readonly tokenStatus: 'active' | 'expired' | undefined;
  readonly acceptLanguage: string | undefined;
  readonly selectedRating: number | undefined;
  readonly thanks: boolean;
  readonly now: Date;
}

/** ADR-0086 §3: data for the server-rendered confirmation page (GET never records a vote). */
export class GetSatisfactionSurveyPage {
  constructor(
    private readonly surveys: SatisfactionSurveyRepository,
    private readonly tickets: TicketNumberReader,
    private readonly replySettings: ReplySettingsDirectory,
    private readonly appearances: PublicPageAppearanceDirectory,
  ) {}

  async execute(query: GetSatisfactionSurveyPageQuery): Promise<SatisfactionSurveyPageView> {
    const locale = pickSurveyLocale(query.acceptLanguage);
    const empty = this.emptyView(locale, SatisfactionScale.THUMBS);
    if (query.claims === undefined) return { ...empty, state: 'invalid' };
    if (query.tokenStatus === 'expired') return this.loadedView(query, locale, 'expired', null, false, false);
    if (query.thanks) return this.loadedView(query, locale, 'thanks', null, false, false);
    const found = await this.surveys.findById(query.claims.surveyId);
    if (found.isNone()) return { ...empty, state: 'invalid' };
    const snapshot = found.unwrap().toSnapshot();
    if (snapshot.sentAt === null || (snapshot.expiresAt !== null && query.now >= snapshot.expiresAt)) {
      return this.loadedView(query, locale, 'expired', null, false, false);
    }
    const selected = query.selectedRating;
    const invalidRating = selected !== undefined && !isRatingValidForScale(snapshot.scale, selected);
    const rating = invalidRating ? null : selected ?? null;
    const showReasons = rating !== null && isLowRating(snapshot.scale, rating);
    return this.loadedView(query, locale, 'form', rating, showReasons, invalidRating);
  }

  private emptyView(locale: SatisfactionSurveyLocale, scale: SatisfactionScaleType): SatisfactionSurveyPageView {
    return { state: 'invalid', locale, productName: '', ticketNumber: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, scale, selectedRating: null, lowRatingReasons: [], showReasons: false, invalidRating: false, comment: null };
  }

  private async loadedView(
    query: GetSatisfactionSurveyPageQuery,
    locale: SatisfactionSurveyLocale,
    state: SatisfactionSurveyPageState,
    selectedRating: number | null,
    showReasons: boolean,
    invalidRating: boolean,
  ): Promise<SatisfactionSurveyPageView> {
    const claims = query.claims as SatisfactionSurveyTokenClaims;
    const found = await this.surveys.findById(claims.surveyId);
    if (found.isNone()) return this.emptyView(locale, SatisfactionScale.THUMBS);
    const snapshot = found.unwrap().toSnapshot();
    const ticketNumber = (await this.tickets.numberOf(snapshot.ticketId)) ?? null;
    const settings = await this.replySettings.replySettingsFor(snapshot.productId);
    const productName = settings.isNone() ? '' : settings.unwrap().productName;
    // ADR-0089 §2: an archived reason is no longer offered.
    const lowRatingReasons = settings.isNone() ? [] : activeLowRatingReasons(settings.unwrap().satisfactionSurvey).map(({ id, text }) => ({ id, text }));
    return {
      state,
      locale,
      productName,
      ticketNumber,
      appearance: await this.appearances.appearanceOf(snapshot.productId),
      scale: snapshot.scale,
      selectedRating,
      lowRatingReasons,
      showReasons,
      invalidRating,
      comment: null,
    };
  }
}
