import { computed, shallowRef } from 'vue';
import type { ComputedRef } from 'vue';
import type { ColumnCount } from './kanban';
import { countedStates } from './escalation-query';
import type { EscalationStateFilter, EscalationTab } from './escalation-query';
import { sumCounts } from './status-tabs';

/** What is counted: the tabs of the table (the filters on, whatever the tab), and the breached and the at-risk ones among the states on screen. */
export type EscalationCountedList = 'tabs' | 'breached' | 'atRisk';
export interface EscalationStateCount extends ColumnCount {
  readonly state: string;
}
type Counts = Parameters<typeof sumCounts>[1];

export interface EscalationCountsOptions {
  /** What the table lists; the board, which shows every state, counts as «Abiertas». */
  readonly state: EscalationStateFilter;
  /** The board has no tabs to count: its columns carry their own. */
  readonly withTabs: boolean;
  readonly fetchCounts: (list: EscalationCountedList, states: readonly string[]) => Promise<readonly EscalationStateCount[]>;
}

export interface EscalationCounts {
  /** Reads every count again. A failure keeps the last numbers (the list itself says when it is old), and the answer a newer refresh replaced is dropped. */
  readonly refresh: () => Promise<void>;
  readonly tab: (tab: EscalationTab) => ColumnCount | undefined;
  readonly breached: ComputedRef<ColumnCount | undefined>;
  readonly atRisk: ComputedRef<ColumnCount | undefined>;
  /** The breached ones of one state, for the head of its column on the board. */
  readonly breachedOf: (state: string) => ColumnCount | undefined;
}

/** ADR-0161 §3, §4: the numbers beside the tabs, «Vencidas» and «En riesgo», from the counts by state of ADR-0129 §6. */
export function createEscalationCounts(options: EscalationCountsOptions): EscalationCounts {
  const counts = shallowRef<Readonly<Partial<Record<EscalationCountedList, Counts>>>>({});
  let generation = 0;

  async function read(list: EscalationCountedList, states: readonly string[]): Promise<Counts> {
    const answer = await options.fetchCounts(list, states);
    return Object.fromEntries(answer.map(({ state, count, capped }) => [state, { statusId: state, count, capped }]));
  }

  async function refresh(): Promise<void> {
    const mine = ++generation;
    const shown = countedStates(options.state);
    const asked: readonly (readonly [EscalationCountedList, readonly string[]])[] = [
      ...(options.withTabs ? [['tabs', countedStates('open')] as const] : []),
      ...(shown.length === 0 ? [] : [['breached', shown] as const, ['atRisk', shown] as const]),
    ];
    try {
      const answers = await Promise.all(asked.map(async ([list, states]) => [list, await read(list, states)] as const));
      if (mine === generation) counts.value = Object.fromEntries(answers);
    } catch {
      // The numbers are an aid: the last ones stay, and the list on screen has its own notice when it could not be read.
    }
  }

  const total = (list: EscalationCountedList) => computed(() => (counts.value[list] === undefined ? undefined : sumCounts(countedStates(options.state), counts.value[list])));

  return {
    refresh,
    tab: (tab) => {
      const states = countedStates(tab);
      return states.length === 0 || counts.value.tabs === undefined ? undefined : sumCounts(states, counts.value.tabs);
    },
    breached: total('breached'),
    atRisk: total('atRisk'),
    breachedOf: (state) => counts.value.breached?.[state],
  };
}

/** How a count reads: the number, with a «+» when the API stopped counting, and the whole phrase for a screen reader. Nothing while it is not known. */
export function countWords(counted: ColumnCount | undefined, t: (key: string, named: Record<string, unknown>, plural: number) => string): { readonly count?: string; readonly said?: string } {
  if (counted === undefined) return {};
  const count = counted.capped ? t('escalations.kanban.capped', { count: counted.count }, counted.count) : String(counted.count);
  return { count, said: t('escalations.kanban.tickets', { count }, counted.count) };
}
