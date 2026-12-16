/**
 * ADR-0156 §10: the modifications per agent per hour while the organization never set it, and the range it may be set to, shared by the «Asistentes de IA» page and
 * the BFF so both refuse the same input. They copy the contracts' `MCP_ACTION_LIMIT` constants (`packages/contracts`, which the panel may not import); the API
 * checks the range again.
 */
export const DEFAULT_ACTION_LIMIT_PER_HOUR = 60;
export const MIN_ACTION_LIMIT_PER_HOUR = 1;
export const MAX_ACTION_LIMIT_PER_HOUR = 500;
