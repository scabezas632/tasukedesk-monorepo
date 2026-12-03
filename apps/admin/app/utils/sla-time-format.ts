import { ref } from 'vue';
import type { AgentPreferences } from '@tasuke/sdk';

/**
 * ADR-0139: how the SLA badge writes the due moment, the agent's preference (set from the preferences by `followAgentPreferences`): the time left (`relative`, the default),
 * the date and time (`dateTime`), the time left under 24 h and the date and time from then on (`auto`), or both (`both`). A ref, so every badge reads it again when it changes.
 */
export type SlaTimeFormat = AgentPreferences['slaTimeFormat'];
export const SLA_TIME_FORMATS = ['relative', 'dateTime', 'auto', 'both'] as const satisfies readonly SlaTimeFormat[];
export const DEFAULT_SLA_TIME_FORMAT: SlaTimeFormat = 'relative';

const chosen = ref<SlaTimeFormat>(DEFAULT_SLA_TIME_FORMAT);

const isSlaTimeFormat = (value: unknown): value is SlaTimeFormat => typeof value === 'string' && (SLA_TIME_FORMATS as readonly string[]).includes(value);

/** Sets the format every SLA badge follows; none, or one this panel does not know (a newer API), is the default. */
export function setSlaTimeFormat(format: string | null | undefined): void {
  chosen.value = isSlaTimeFormat(format) ? format : DEFAULT_SLA_TIME_FORMAT;
}

/** The format the SLA badges follow. */
export const slaTimeFormat = (): SlaTimeFormat => chosen.value;
