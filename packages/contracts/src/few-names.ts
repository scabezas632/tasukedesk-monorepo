import { z } from 'zod';

/** Up to four names to read at a glance, and how many more there are. */
export const fewNamesSchema = z.object({ names: z.array(z.string()).max(4), more: z.int().min(0) }).meta({ id: 'FewNames' });
export type FewNames = z.infer<typeof fewNamesSchema>;
