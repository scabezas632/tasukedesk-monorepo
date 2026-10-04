/** Optional source of the request trace id. Not provided yet: OpenTelemetry arrives with observability. */
export const TRACE_ID_SOURCE = Symbol('TRACE_ID_SOURCE');
export type TraceIdSource = () => string | undefined;
