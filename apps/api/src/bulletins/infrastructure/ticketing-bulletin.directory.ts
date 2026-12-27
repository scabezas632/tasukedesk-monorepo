import type { AppLogger } from '../../shared/application/app-logger.js';
import type { BulletinDirectory } from '../../ticketing/application/ports/bulletin.directory.js';
import type { ListCustomerBulletins } from '../application/customer-bulletins.js';
import { findBulletin } from '../application/find-bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';

/** What the ticketing context asks of the bulletins (ADR-0173 §4, §5). What a customer is shown is asked of the reading of their widget, never decided again here. */
export class TicketingBulletinDirectory implements BulletinDirectory {
  constructor(
    private readonly bulletins: Pick<BulletinRepository, 'findById'>,
    private readonly shown: Pick<ListCustomerBulletins, 'execute'>,
    private readonly logger: AppLogger,
  ) {}

  async isPublished(bulletinId: string): Promise<boolean> {
    const found = await findBulletin(this.bulletins, bulletinId);
    return found.isOk() && found.unwrap().toSnapshot().publishedAt !== null;
  }

  async isShownTo(actor: Parameters<BulletinDirectory['isShownTo']>[0], bulletinId: string): Promise<boolean> {
    try {
      return (await this.shown.execute({ actor })).some(({ id }) => id === bulletinId);
    } catch (error) {
      this.logger.warn('ticket_bulletin_reading_failed', { bulletinId, errorName: error instanceof Error ? error.name : typeof error });
      return false;
    }
  }
}
