import type { AgentPreferences as WireAgentPreferences } from '@tasuke/contracts';
import type { AgentPreferences } from '../../domain/agent-preferences.js';

/** ADR-0102 §5: the preferences of an agent on the wire, as `GET /v1/me`, `GET /v1/me/profile` and `PATCH /v1/me/preferences` answer them (a plain copy of the frozen domain value). */
export const preferencesWireOf = (preferences: AgentPreferences): WireAgentPreferences => JSON.parse(JSON.stringify(preferences)) as WireAgentPreferences;
