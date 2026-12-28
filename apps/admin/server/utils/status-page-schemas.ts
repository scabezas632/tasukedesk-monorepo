import { z } from 'zod';
import { uuid } from './schemas';

/** ADR-0173 §8: the shape of what the browser sends about the public status pages. What an address or a zone may be, and who changes them, are the API's. */
const timeZone = z.string().min(1).max(64);

/** The general page, or that of a group by its id. */
export const statusPageParams = z.object({ page: z.union([z.literal('general'), uuid]) });
export const statusPageSwitchBody = z.object({ on: z.boolean(), timeZone: timeZone.optional() }).strict();
export const statusPageAddressBody = z.object({ domain: z.string().min(1).max(253).nullable(), slug: z.string().min(1).max(200).nullable() }).strict();
export const statusPagesSettingsBody = z.object({ timeZone: timeZone.optional(), showsUngrouped: z.boolean().optional(), history: z.enum(['LIST', 'BARS']).optional() }).strict();
