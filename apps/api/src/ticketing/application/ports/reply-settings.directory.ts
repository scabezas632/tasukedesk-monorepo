import type { Option } from '../../../shared/kernel/result.js';
import type { ReplySettings } from '../../../shared/kernel/reply-settings.js';
import type { AcknowledgementSettings } from '../../../shared/kernel/acknowledgement-template.js';
import type { EscalationNoticeSettings } from '../../../shared/kernel/escalation-notice-template.js';

/**
 * What ticketing needs of the product of a ticket: how its replies leave and its name for the signature and the sender (`ReplyToCustomer`), and the
 * acknowledgement of its new e-mail tickets (ADR-0050) and the notice of its escalated tickets (ADR-0053), both for `SendSystemNotice`.
 */
export interface ProductReplySettings extends ReplySettings {
  readonly productName: string;
  readonly acknowledgement: AcknowledgementSettings;
  readonly escalationNotice: EscalationNoticeSettings;
}

/**
 * Asked of the products context (ADR-0048 §8): the reply settings of a product, its defaults when an admin never set them. `None` for a product that does not
 * exist. Products implements it; ticketing never imports its domain.
 */
export interface ReplySettingsDirectory {
  replySettingsFor(productId: string): Promise<Option<ProductReplySettings>>;
}
