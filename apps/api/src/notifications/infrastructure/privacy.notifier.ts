import type { PrivacyNotifier, RequestDueNotice } from '../../privacy/application/ports/privacy.notifier.js';
import { NotificationKind } from '../domain/agent-notification.js';
import { tellEach } from './tell-each.js';
import type { TellEachDeps } from './tell-each.js';

/** Implements the privacy port `PrivacyNotifier` (ADR-0191 §1). */
export class NotificationsPrivacyNotifier implements PrivacyNotifier {
  constructor(private readonly deps: TellEachDeps) {}

  remind({ requestId, number, dueOn, ...notice }: RequestDueNotice): Promise<void> {
    return tellEach(this.deps, notice, 'personal-data-request-reminder', { kind: NotificationKind.PERSONAL_DATA_REQUEST_DUE, personalDataRequest: { requestId, number, dueOn } });
  }
}
