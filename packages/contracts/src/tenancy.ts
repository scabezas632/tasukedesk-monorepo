import { z } from 'zod';

/**
 * Answer of `GET /v1/tenants/by-slug/{slug}` (S9): an ACTIVE organization as anyone may learn it from its panel subdomain, the slug and the name its sign-in page shows.
 * Nothing else of it (no id, no status, no location).
 */
export const publicTenantSchema = z.object({ slug: z.string(), name: z.string() }).meta({ id: 'PublicTenant' });
export type PublicTenant = z.infer<typeof publicTenantSchema>;
