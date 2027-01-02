import { computed } from 'vue';
import type { ComputedRef } from 'vue';
import type { EscalationSummary } from '@tasuke/sdk';
import { cellText } from '../utils/directory';
import type { Lookup } from '../utils/directory';
import type { QueueTicket } from '../utils/escalations';
import { ticketTitle } from '../utils/ticket-people';

export interface EscalationItemSources {
  readonly item: EscalationSummary;
  readonly tickets: Readonly<Record<string, QueueTicket | null>>;
  readonly lookup: Lookup;
}

/** What the row and the card of an escalation say the same way: its first ticket (`null` when the API does not name it) with its number and what it says without a subject, how many more it is about, and the team it is at. */
export function useEscalationItem(sources: () => EscalationItemSources): {
  readonly first: ComputedRef<QueueTicket | null>;
  readonly number: ComputedRef<string>;
  readonly title: ComputedRef<string | undefined>;
  readonly others: ComputedRef<number>;
  readonly team: ComputedRef<string>;
} {
  const { t } = useI18n();
  const first = computed(() => sources().tickets[sources().item.ticketIds[0] ?? ''] ?? null);
  return {
    first,
    number: computed(() => first.value?.number ?? t('escalations.queue.unknownTicket')),
    title: computed(() => (first.value === null ? undefined : ticketTitle(first.value, t))),
    others: computed(() => Math.max(sources().item.ticketIds.length - 1, 0)),
    team: computed(() => cellText(sources().item.teamId, sources().lookup.teamName(sources().item.teamId))),
  };
}
