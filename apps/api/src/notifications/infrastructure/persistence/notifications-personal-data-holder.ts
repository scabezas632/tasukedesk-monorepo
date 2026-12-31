import { ContactDocumentsHolder } from '../../../shared/infrastructure/persistence/contact-documents-holder.js';
import type { ContactScopedCollection } from '../../../shared/infrastructure/persistence/contact-documents-holder.js';
import type { SubscriptionTarget } from '../../domain/customer-subscription.js';

const CONTACT: SubscriptionTarget = 'CONTACT';

/** The privacy port `PersonalDataHolder` for the notifications (ADR-0191 §4): nobody follows the person any more. The notices of the agents name tickets, never a customer. */
export const notificationsPersonalDataHolder = (subscriptions: ContactScopedCollection['collection']): ContactDocumentsHolder<'notifications'> =>
  new ContactDocumentsHolder('notifications', [{ collection: subscriptions, filter: (targetId) => ({ target: CONTACT, targetId }) }]);
