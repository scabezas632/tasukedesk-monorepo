import { z } from 'zod';

/** Liveness response of GET /v1/health. */
export const healthStatusSchema = z.object({ status: z.literal('ok') }).meta({ id: 'HealthStatus' });
export type HealthStatus = z.infer<typeof healthStatusSchema>;
