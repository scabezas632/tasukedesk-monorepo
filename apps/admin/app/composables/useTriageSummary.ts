import type { TriageSummary } from '@tasuke/sdk';

/**
 * What the panel knows of triage for the agent of this window (ADR-0018): whether the organization has a triage team, whether this agent works the queue and how many tickets wait. One
 * keyed fetch shared by the rail and the triage pages; `forgetAgentData` clears it with the rest when the agent changes, and a page that changes the queue refreshes it.
 */
export function useTriageSummary() {
  const api = useApi();
  const { agent } = useWorkspace();
  return useAsyncData<TriageSummary | null>('triage-summary', () => (agent.value === undefined ? Promise.resolve(null) : api<TriageSummary>('/api/triage')), { watch: [() => agent.value?.id] });
}
