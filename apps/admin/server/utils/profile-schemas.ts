import { z } from 'zod';
import type { UpdateAgentPreferencesRequest } from '@tasuke/sdk';
import { uuid } from './schemas';

/**
 * ADR-0102 §8: the shapes the BFF accepts for the agent's own profile. The BFF checks the SHAPE only (known keys, sizes, the values the SDK names); whether a value is
 * valid for this agent (a time zone, a view), and who may change them, is the API's to decide (`INVALID_AGENT_PREFERENCES` with its field and reason comes back as it is).
 */

/** A provider's slug, as the API names it in a path (`^[a-z][a-z0-9-]{1,31}$`). */
const providerSlug = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);

/** The image of an agent: one of the two sizes the API serves, at the version the URL names (the cache key, ADR-0102 §2.5). */
export const agentAvatarParams = z.object({ id: uuid });
export const agentAvatarQuery = z.object({ size: z.enum(['64', '256']), v: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).strict();

/** The BFF refuses an avatar far over the per-send limit (1 MB, plus room for the multipart envelope) before reading it; the API enforces the real limit. */
export const MAX_AVATAR_REQUEST_BYTES = 1024 * 1024 + 64 * 1024;

type Choice<K extends keyof UpdateAgentPreferencesRequest> = NonNullable<UpdateAgentPreferencesRequest[K]>;
/**
 * The values the SDK names for one preference, listed in full: a value the list leaves out (the SDK gained a theme, a layout…) fails to compile, naming it as `missing`,
 * instead of the BFF refusing it with a 422 before it reaches the API.
 */
const choicesOf =
  <K extends keyof UpdateAgentPreferencesRequest>() =>
  <const L extends readonly [Choice<K>, ...Array<Choice<K>>]>(list: L & ([Exclude<Choice<K>, L[number]>] extends [never] ? unknown : { readonly missing: Exclude<Choice<K>, L[number]> })): L =>
    list;
const THEMES = choicesOf<'theme'>()(['system', 'light', 'dark']);
const LOCALES = choicesOf<'locale'>()(['es', 'en']);
const DENSITIES = choicesOf<'inboxDensity'>()(['comfortable', 'compact']);
const LAYOUTS = choicesOf<'inboxLayout'>()(['table', 'kanban']);
const SLA_TIME_FORMATS = choicesOf<'slaTimeFormat'>()(['relative', 'dateTime', 'auto', 'both']);

/** A partial change of the preferences (ADR-0102 §5): any of the known keys, no other, typed as the SDK's request. The notifications are a sparse matrix of kind × channel. */
export const updatePreferencesBody = z
  .object({
    theme: z.enum(THEMES).optional(),
    locale: z.enum(LOCALES).nullable().optional(),
    timeZone: z.string().min(1).max(64).nullable().optional(),
    inboxDensity: z.enum(DENSITIES).optional(),
    inboxLayout: z.enum(LAYOUTS).optional(),
    initialView: z.string().min(1).max(128).nullable().optional(),
    slaTimeFormat: z.enum(SLA_TIME_FORMATS).optional(),
    notifications: z.record(z.string().max(64), z.record(z.string().max(16), z.boolean())).optional(),
  })
  .strict() satisfies z.ZodType<UpdateAgentPreferencesRequest>;

/** Linking starts with the provider alone: the BFF names its own callback, never the browser (F82). */
export const startLinkBody = z.object({ provider: providerSlug }).strict();
export const identityParams = z.object({ provider: providerSlug });

export const accountNoticeListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(200).optional() }).strict();
export const accountNoticeParams = z.object({ id: uuid });
/** ADR-0103 §7: the grant of «IAs conectadas» a revocation names. */
export const mcpGrantParams = z.object({ grantId: uuid });
