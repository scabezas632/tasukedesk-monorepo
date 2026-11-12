import type { IconName } from '../components/ui/icons';
import type { SourceName } from './ticket-query';

/**
 * The icon of each source of a ticket: a chat bubble for the widget, an envelope for an e-mail, code for the API of a product, a link for an internal request
 * opened from another ticket (ADR-0110 §2). Its words are `tickets.source.<SOURCE>`.
 */
export const SOURCE_ICONS: Readonly<Record<SourceName, IconName>> = { WEB: 'message', EMAIL: 'mail', API: 'code', INTERNAL: 'link' };
