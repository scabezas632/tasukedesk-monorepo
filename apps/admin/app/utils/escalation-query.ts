import type { EscalationState } from '@tasuke/sdk';
import { isEscalationSort } from './escalation-order';
import type { EscalationSort } from './escalation-order';
import { ESCALATION_STATES, isOpenEscalation } from './escalations';

/** The two screens of escalations: the queue of the agent's teams, and those of the tickets of their help desk. */
export type EscalationScreen = 'queue' | 'mine';

/** ADR-0161 §3: the tabs of the table: the open ones, then one per state in the order of the lifecycle. */
export const ESCALATION_TABS = ['open', ...ESCALATION_STATES] as const;
export type EscalationTab = 'open' | EscalationState;
/** What a list shows: a tab, or both closed states together, which only an old address asks for. */
export type EscalationStateFilter = EscalationTab | 'closed';
export type EscalationSlaFilter = 'breached' | 'atRisk';

/**
 * What an escalation screen lists (ADR-0161 §3, §4, §5). `sla` is «Vencidas» or «En riesgo», one at a time: no escalation is both. `teamId` and `assignee` («Asignadas a mí», ADR-0134 §1) are the
 * queue's; `scope` is the view of «Mis derivaciones»: the tickets assigned to the agent, or what the agent escalated (ADR-0062). `sort` is absent while the list has the order of its screen.
 */
export interface EscalationFilters {
  readonly state: EscalationStateFilter;
  readonly sla?: EscalationSlaFilter;
  readonly teamId?: string;
  readonly assignee?: 'me';
  readonly scope?: 'assigned' | 'opened';
  readonly sort?: EscalationSort;
}

const OPEN_STATES = ESCALATION_STATES.filter(isOpenEscalation);
const CLOSED_STATES = ESCALATION_STATES.filter((state) => !isOpenEscalation(state));

export const tabStates = (state: EscalationStateFilter): readonly EscalationState[] => (state === 'open' ? OPEN_STATES : state === 'closed' ? CLOSED_STATES : [state]);
/** The closed states grow without a bound, so nothing of them is counted. */
export const countedStates = (state: EscalationStateFilter): readonly EscalationState[] => tabStates(state).filter(isOpenEscalation);

const isStateFilter = (value: unknown): value is EscalationStateFilter => value === 'closed' || (ESCALATION_TABS as readonly unknown[]).includes(value);

/** The filters an address names; anything it does not know falls back to the default of the screen. */
export function escalationFiltersOf(query: Readonly<Record<string, unknown>>, screen: EscalationScreen): EscalationFilters {
  const sla = query.breached === 'true' ? 'breached' : query.atRisk === 'true' ? 'atRisk' : undefined;
  return {
    state: isStateFilter(query.state) ? query.state : 'open',
    ...(sla === undefined ? {} : { sla }),
    ...(screen === 'queue' && typeof query.teamId === 'string' && query.teamId !== '' ? { teamId: query.teamId } : {}),
    ...(screen === 'queue' && query.assignee === 'me' ? { assignee: 'me' } : {}),
    ...(screen === 'mine' && (query.scope === 'assigned' || query.scope === 'opened') ? { scope: query.scope } : {}),
    ...(isEscalationSort(query.sort) ? { sort: query.sort } : {}),
  };
}

const people = ({ teamId, assignee, scope }: EscalationFilters): Record<string, string> => ({
  ...(teamId === undefined ? {} : { teamId }),
  ...(assignee === undefined ? {} : { assignee }),
  ...(scope === undefined ? {} : { scope }),
});

/** The address of the filters: only what is not a default. */
export const escalationFiltersToRoute = (filters: EscalationFilters): Record<string, string> => ({
  ...(filters.state === 'open' ? {} : { state: filters.state }),
  ...(filters.sla === undefined ? {} : { [filters.sla]: 'true' }),
  ...people(filters),
  ...(filters.sort === undefined ? {} : { sort: filters.sort }),
});

/** The filters without one of them; without `sort` the list has the order of its screen. */
export const withoutFilter = (filters: EscalationFilters, key: Exclude<keyof EscalationFilters, 'state'>): EscalationFilters =>
  ({ state: filters.state, ...Object.fromEntries(Object.entries(filters).filter(([name]) => name !== key)) });

/** What the API is asked of the filters. The state and the order go apart: a column of the board and a count name their own state, and a count has no order. */
export const escalationApiFilters = (filters: EscalationFilters): Record<string, string> => ({
  ...(filters.sla === undefined ? {} : { [filters.sla === 'breached' ? 'breached' : 'slaAtRiskOnly']: 'true' }),
  ...people(filters),
});

/** «Limpiar»: the tab and the order stay. The closed group is a filter, so it goes too. */
export const onlyState = ({ state, sort }: EscalationFilters): EscalationFilters => ({ state: state === 'closed' ? 'open' : state, ...(sort === undefined ? {} : { sort }) });

/** Whether something other than the tab limits the list. */
export const isFiltered = (filters: EscalationFilters): boolean => filters.state === 'closed' || Object.keys(escalationApiFilters(filters)).length > 0;
