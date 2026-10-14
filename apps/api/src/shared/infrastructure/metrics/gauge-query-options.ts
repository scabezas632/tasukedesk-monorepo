import { GAUGE_QUERY_MAX_MS } from '../../application/metrics.js';

/**
 * The options of every query a gauge makes (docs/14). `maxTimeMS` has the database abandon a slow query; `timeoutMS` (the driver's client-side limit) also
 * settles a query whose connection stops answering (half-open: a peer gone without closing, a firewall that drops), which `maxTimeMS` cannot. Without it
 * such a read never settles, and its location stays out of every later scrape (F-MET1). On that timeout the driver closes the connection.
 */
export const GAUGE_QUERY_OPTIONS = { maxTimeMS: GAUGE_QUERY_MAX_MS, timeoutMS: GAUGE_QUERY_MAX_MS } as const;
