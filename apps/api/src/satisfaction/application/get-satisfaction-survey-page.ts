import { isRatingValidForScale, SatisfactionScale, type SatisfactionScale as SatisfactionScaleType } from '../../shared/kernel/satisfaction-scale.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearanceDirectory } from '../../ticketing/application/ports/public-page-appearance.directory.js';
import type { ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import type { SatisfactionSurveyTokenClaims } from './ports/satisfaction-survey-token.js';
import type { TicketNumberReader } from './ports/ticket-number.reader.js';
import type { SatisfactionSurveySnapshot } from '../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../domain/satisfaction-survey.repository.js';
import { pickSurveyLocale, type SatisfactionSurveyLocale } from './satisfaction-survey-locale.js';
import { activeLowRatingReasons } from '../../shared/kernel/satisfaction-survey-settings.js';

/** `reasons`: a low rating came from a form that did not offer the optional reasons, one opened before ADR-0163 §7, and the page offers them (ADR-0086 §5). */
export type SatisfactionSurveyPageState = 'form' | 'reasons' | 'thanks' | 'expired' | 'invalid';

export interface SatisfactionSurveyPageView {
  readonly state: SatisfactionSurveyPageState;
  readonly locale: SatisfactionSurveyLocale;
  readonly productName: string;
  readonly ticketNumber: string | null;
  /** The look and the texts of the public pages of the product (ADR-0163 §5). */
  readonly appearance: PublicPageAppearance;
  readonly scale: SatisfactionScaleType;
  readonly selectedRating: number | null;
  readonly lowRatingReasons: readonly { readonly id: string; readonly text: string }[];
  readonly invalidRating: boolean;
  /** The customer's own comment, written back into the reasons form so the next POST (the last one wins) keeps it. */
  readonly comment: string | null;
  /** ADR-0163 §7: until when a recorded answer may be changed; `null` when it may not, or when there is none to speak of. */
  readonly changeableUntil: Date | null;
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
    if (query.claims === undefined) return invalidView(locale);
    const found = await this.surveys.findById(query.claims.surveyId);
    if (found.isNone()) return invalidView(locale);
    const survey = found.unwrap().toSnapshot();
    const open = query.tokenStatus !== 'expired' && survey.sentAt !== null && (survey.expiresAt === null || query.now < survey.expiresAt);
    if (query.thanks && query.tokenStatus !== 'expired') return this.viewOf(survey, locale, { state: 'thanks', changeableUntil: open ? survey.expiresAt : null });
    if (!open) return this.viewOf(survey, locale, { state: 'expired' });
    const selected = query.selectedRating;
    const invalidRating = selected !== undefined && !isRatingValidForScale(survey.scale, selected);
    return this.viewOf(survey, locale, { state: 'form', selectedRating: invalidRating ? null : (selected ?? null), invalidRating });
  }

  private async viewOf(
    survey: SatisfactionSurveySnapshot,
    locale: SatisfactionSurveyLocale,
    shown: Pick<SatisfactionSurveyPageView, 'state'> & Partial<Pick<SatisfactionSurveyPageView, 'selectedRating' | 'invalidRating' | 'changeableUntil'>>,
  ): Promise<SatisfactionSurveyPageView> {
    const settings = await this.replySettings.replySettingsFor(survey.productId);
    return {
      ...invalidView(locale),
      productName: settings.isNone() ? '' : settings.unwrap().productName,
      ticketNumber: (await this.tickets.numberOf(survey.ticketId)) ?? null,
      appearance: await this.appearances.appearanceOf(survey.productId),
      scale: survey.scale,
      // ADR-0089 §2: an archived reason is no longer offered.
      lowRatingReasons: settings.isNone() ? [] : activeLowRatingReasons(settings.unwrap().satisfactionSurvey).map(({ id, text }) => ({ id, text })),
      ...shown,
    };
  }
}

/** A link that names no survey: the Tasuke look, and nothing of a product. */
const invalidView = (locale: SatisfactionSurveyLocale): SatisfactionSurveyPageView => ({
  state: 'invalid', locale, productName: '', ticketNumber: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, scale: SatisfactionScale.THUMBS,
  selectedRating: null, lowRatingReasons: [], invalidRating: false, comment: null, changeableUntil: null,
});
