/**
 * Header that carries the key of a monitoring tool (ADR-0173 §6). A header of its own: a key of a tool is never taken for an API key or the token of a person, nor the other way
 * round. The panel tells who connects a tool this same name.
 */
export const MONITORING_KEY_HEADER = 'X-Monitoring-Key';
