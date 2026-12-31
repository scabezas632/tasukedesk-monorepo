import type { BulletinPublishers } from '../../bulletins/application/ports/bulletin-publishers.js';
import type { AgentReader } from '../application/ports/agent.reader.js';
import { activeIdsOf } from './active-ids.js';

/**
 * Implements the bulletins port `BulletinPublishers` (ADR-0173 §9) over the list of «Personas» in Shirase, whose rule of who counts it shares. That list keeps the deactivated ones;
 * nobody of them publishes.
 */
export class ActiveBulletinPublishers implements BulletinPublishers {
  constructor(private readonly agents: Pick<AgentReader, 'page'>) {}

  publisherIds(): Promise<readonly string[]> {
    return activeIdsOf(this.agents, { holding: { application: 'BULLETINS' } });
  }
}
