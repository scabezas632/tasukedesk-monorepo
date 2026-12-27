import type { BulletinHelpDesk } from '../../bulletins/application/ports/bulletin-help-desk.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { contactReadScopeOf } from '../application/contact-read-scope.js';
import type { ContactReadPolicy } from '../application/contact-read.policy.js';
import type { HelpDeskDirectory } from '../application/ports/help-desk.directory.js';

/** Where an agent is help desk, by the rule that decides who reads the address of a contact (ADR-0057 §3): Shirase shows who a customer is to nobody else (ADR-0173 §10). */
export class ContactsBulletinHelpDesk implements BulletinHelpDesk {
  constructor(
    private readonly helpDesks: HelpDeskDirectory,
    private readonly policy: ContactReadPolicy,
  ) {}

  async productsOf(actor: ActorRef): Promise<readonly string[]> {
    return (await contactReadScopeOf(actor, this.policy, this.helpDesks)).helpDeskProductIds;
  }
}
