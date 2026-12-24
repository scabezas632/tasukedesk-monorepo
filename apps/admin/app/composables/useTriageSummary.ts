import type { TriageSummary } from '@tasuke/sdk';
import { applicationsOf } from '../utils/applications';

/**
 * What the panel knows of triage for the agent of this window (ADR-0018): whether the organization has a triage team, whether this agent works the queue and how many tickets wait. One
 * keyed fetch shared by the rail and the triage pages; `forgetAgentData` clears it with the rest when the agent changes, and a page that changes the queue refreshes it. Triage is of
 * Desk: nothing is asked for who only has Dojo (ADR-0170 §9).
 */
export function useTriageSummary() {
  const api = useApi();
  const { agent } = useWorkspace();
  return useAsyncData<TriageSummary | null>('triage-summary', () => (agent.value === undefined || !applicationsOf(agent.value).includes('desk') ? Promise.resolve(null) : api<TriageSummary>('/api/triage')), { watch: [() => agent.value?.id] });
}
