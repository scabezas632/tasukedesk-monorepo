import type { AgentListCriteria, AgentReader } from '../application/ports/agent.reader.js';

const PAGE = 100;

/** The ids of every active agent a list has, page by page: the lists of agents keep the deactivated ones. */
export async function activeIdsOf(agents: Pick<AgentReader, 'page'>, criteria: Omit<AgentListCriteria, 'after' | 'limit'>): Promise<readonly string[]> {
  const ids: string[] = [];
  for (let after: string | undefined, more = true; more; ) {
    const page = await agents.page({ ...criteria, limit: PAGE, ...(after === undefined ? {} : { after }) });
    ids.push(...page.filter((row) => row.active).map((row) => row.id));
    after = page.at(-1)?.id;
    more = page.length === PAGE;
  }
  return ids;
}
