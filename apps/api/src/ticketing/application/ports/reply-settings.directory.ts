import type { Option } from '../../../shared/kernel/result.js';
import { DEFAULT_REPLY_SETTINGS, type ReplySettings } from '../../../shared/kernel/reply-settings.js';
import type { AcknowledgementSettings } from '../../../shared/kernel/acknowledgement-template.js';
import type { EscalationNoticeSettings } from '../../../shared/kernel/escalation-notice-template.js';
import type { SatisfactionSurveySettings } from '../../../shared/kernel/satisfaction-survey-settings.js';
import { DEFAULT_SATISFACTION_SURVEY_SETTINGS } from '../../../shared/kernel/satisfaction-survey-settings.js';

/**
 * What ticketing needs of the product of a ticket: how its replies leave and its name for the signature and the sender (`ReplyToCustomer`), and the
 * acknowledgement of its new e-mail tickets (ADR-0050) and the notice of its escalated tickets (ADR-0053), both for `SendSystemNotice`.
 */
export interface ProductReplySettings extends ReplySettings {
  readonly productName: string;
  readonly acknowledgement: AcknowledgementSettings;
  readonly escalationNotice: EscalationNoticeSettings;
  /** ADR-0086 §1: CSAT settings; defaults when never configured. */
  readonly satisfactionSurvey: SatisfactionSurveySettings;
  /** ADR-0087 §5: the files the signature may show and their sizes, which count toward the total of a reply that shows them (ADR-0049 §2). */
  readonly signatureFiles: ReadonlyArray<{ readonly id: string; readonly size: number }>;
}

export const DEFAULT_PRODUCT_REPLY_SETTINGS = (productName: string): ProductReplySettings => ({
  ...DEFAULT_REPLY_SETTINGS,
  productName,
  acknowledgement: { enabled: false, template: null },
  escalationNotice: { enabled: false, template: null },
  satisfactionSurvey: DEFAULT_SATISFACTION_SURVEY_SETTINGS,
  signatureFiles: [],
});

/**
 * Asked of the products context (ADR-0048 §8): the reply settings of a product, its defaults when an admin never set them. `None` for a product that does not
 * exist. Products implements it; ticketing never imports its domain.
 */
export interface ReplySettingsDirectory {
  replySettingsFor(productId: string): Promise<Option<ProductReplySettings>>;
}
