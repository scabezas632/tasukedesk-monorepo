import { z } from 'zod';

/** Liveness response of GET /v1/health. */
export const healthStatusSchema = z.object({ status: z.literal('ok') }).meta({ id: 'HealthStatus' });
export type HealthStatus = z.infer<typeof healthStatusSchema>;

/** Readiness response of GET /v1/health/ready: the process can serve traffic (its dependencies answer). */
export const readinessStatusSchema = z.object({ status: z.literal('ready') }).meta({ id: 'ReadinessStatus' });
export type ReadinessStatus = z.infer<typeof readinessStatusSchema>;
