import type { KnowledgeAuthor, KnowledgeAuthorDirectory } from '../../knowledge/application/ports/knowledge-author.directory.js';
import type { AgentReader, AgentRow } from '../application/ports/agent.reader.js';

const PAGE = 100;

/**
 * Implements the knowledge port `KnowledgeAuthorDirectory` (ADR-0170 §3) over the list of «Personas» in Dojo, whose rule of who counts it shares: a role of its own, or PRODUCT_ADMIN in Desk.
 * That list keeps the deactivated ones; nobody of them is in charge of an article.
 */
export class KnowledgeAuthors implements KnowledgeAuthorDirectory {
  constructor(private readonly agents: AgentReader) {}

  async authorsOf(productId: string): Promise<readonly KnowledgeAuthor[]> {
    const rows: AgentRow[] = [];
    for (let after: string | undefined, more = true; more; after = rows.at(-1)?.id) {
      const page = await this.agents.page({ productId, application: 'KNOWLEDGE', limit: PAGE, ...(after === undefined ? {} : { after }) });
      rows.push(...page);
      more = page.length === PAGE;
    }
    return rows
      .filter((row) => row.active)
      .map(({ id, displayName }) => ({ agentId: id, displayName }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'es') || (a.agentId < b.agentId ? -1 : 1));
  }
}
