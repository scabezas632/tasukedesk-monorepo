import { z } from 'zod';

/** `GET /v1/public/status/:slug` (ADR-0173 §8): a public status page, by what its address ends in. What is no address gets a page too. */
export const statusPagePathSchema = z.object({ slug: z.string().min(1) });
/** `GET /v1/public/status/:organization/:slug`: the same where several organizations share the installation. */
export const organizationStatusPagePathSchema = statusPagePathSchema.extend({ organization: z.string().min(1) });
