import type { BulletinPublishers } from '../../bulletins/application/ports/bulletin-publishers.js';
import type { AgentReader } from '../application/ports/agent.reader.js';

const PAGE = 100;

/**
 * Implements the bulletins port `BulletinPublishers` (ADR-0173 §9) over the list of «Personas» in Shirase, whose rule of who counts it shares. That list keeps the deactivated ones;
 * nobody of them publishes.
 */
export class ActiveBulletinPublishers implements BulletinPublishers {
  constructor(private readonly agents: Pick<AgentReader, 'page'>) {}

  async publisherIds(): Promise<readonly string[]> {
    const ids: string[] = [];
    for (let after: string | undefined, more = true; more; ) {
      const page = await this.agents.page({ holding: { application: 'BULLETINS' }, limit: PAGE, ...(after === undefined ? {} : { after }) });
      ids.push(...page.filter((row) => row.active).map((row) => row.id));
      after = page.at(-1)?.id;
      more = page.length === PAGE;
    }
    return ids;
  }
}
