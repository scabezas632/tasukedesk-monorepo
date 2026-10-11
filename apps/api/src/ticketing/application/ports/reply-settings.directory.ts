import type { Option } from '../../../shared/kernel/result.js';
import type { ReplySettings } from '../../../shared/kernel/reply-settings.js';

/** What `ReplyToCustomer` needs of the product of a ticket: how its replies leave, and its name for the signature and the sender. */
export interface ProductReplySettings extends ReplySettings {
  readonly productName: string;
}

/**
 * Asked of the products context (ADR-0048 §8): the reply settings of a product, its defaults when an admin never set them. `None` for a product that does not
 * exist. Products implements it; ticketing never imports its domain.
 */
export interface ReplySettingsDirectory {
  replySettingsFor(productId: string): Promise<Option<ProductReplySettings>>;
}
