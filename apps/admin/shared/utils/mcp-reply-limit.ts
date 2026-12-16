/**
 * ADR-0153 §7: the replies per agent per hour while the organization never set it, and the range it may be set to, shared by the «Asistentes de IA» page and the
 * BFF so both refuse the same input. They copy the contracts' `MCP_REPLY_LIMIT` constants (`packages/contracts`, which the panel may not import); the API checks the
 * range again.
 */
export const DEFAULT_REPLY_LIMIT_PER_HOUR = 20;
export const MIN_REPLY_LIMIT_PER_HOUR = 1;
export const MAX_REPLY_LIMIT_PER_HOUR = 100;
