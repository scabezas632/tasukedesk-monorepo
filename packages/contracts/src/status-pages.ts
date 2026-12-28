import { z } from 'zod';
import { componentStateSchema } from './bulletins.js';

/** `GET /v1/public/status/:slug` (ADR-0173 §8): a public status page, by what its address ends in. What is no address gets a page too. */
export const statusPagePathSchema = z.object({ slug: z.string().min(1) });
/** `GET /v1/public/status/:organization/:slug`: the same where several organizations share the installation. */
export const organizationStatusPagePathSchema = statusPagePathSchema.extend({ organization: z.string().min(1) });

const timeZone = z.string().min(1).max(64);
/** How a page tells the last 90 days: as a list by month, or with a bar of a day each for every component and that list folded below. */
export const statusPageHistorySchema = z.enum(['LIST', 'BARS']);
export type StatusPageHistory = z.infer<typeof statusPageHistorySchema>;

const statusPageFields = {
  /** Whether anybody who has the link sees it. */
  on: z.boolean(),
  /** The domain it answers at, one of `domains`, or will when it is turned on; `null`: the address begins with `baseUrl`. */
  domain: z.string().nullable(),
  /** Whether it has that domain for itself: its address is the domain, without an ending. */
  alone: z.boolean(),
  /** What its address ends in, or would if it did not have a domain for itself. */
  slug: z.string(),
  /** The whole address. */
  url: z.string(),
  /** The names of the components it shows, or would. Without any there is no page, on or not. */
  components: z.array(z.string()),
  /** The worst of them, by what the page tells: what is for some companies only does not count. */
  state: componentStateSchema,
  /** How many bulletins it shows that are open, the maintenances to come too. */
  openCount: z.number().int().nonnegative(),
  /** How many it shows of those that were closed in the last 90 days. */
  closedCount: z.number().int().nonnegative(),
};

/** `GET /v1/status-pages` (ADR-0173 §8): the general page, that of each group in the order of the components, and the settings of all of them. A response schema is an allowlist. */
export const statusPagesSchema = z
  .object({
    /** What the address of a page without a domain begins with. */
    baseUrl: z.string(),
    /** The names of the domains that whoever operates the installation keeps for these pages, in their order: a page may have one for itself, or share it. */
    domains: z.array(z.string()),
    /** The IANA zone their hours are written in; `null` while nobody turned one on, and then they are in UTC. */
    timeZone: z.string().nullable(),
    /** How all of them tell the last 90 days. */
    history: statusPageHistorySchema,
    /** Whether a monitoring is connected, one that nobody revoked: that is when the bars are recommended. */
    monitored: z.boolean(),
    general: z.object(statusPageFields),
    groups: z.array(z.object({ id: z.uuid(), name: z.string(), ...statusPageFields })),
    /** The components without a group, which only the general page shows, and only when `shown`. */
    ungrouped: z.object({ shown: z.boolean(), components: z.array(z.string()) }),
  })
  .meta({ id: 'StatusPages' });
export type StatusPages = z.infer<typeof statusPagesSchema>;

/** `PUT /v1/status-pages/:page/switch`. `timeZone`: that of whoever turns one on, which all the pages take when they have none. STRICT. */
export const switchStatusPageRequestSchema = z.strictObject({ on: z.boolean(), timeZone: timeZone.optional() }).meta({ id: 'SwitchStatusPageRequest' });
export type SwitchStatusPageRequest = z.infer<typeof switchStatusPageRequestSchema>;

/** `PUT /v1/status-pages/:page/address`: one of the `domains`, or none (`null`), and what it ends in, which is `null` for a domain that the page has for itself. STRICT. */
export const changeStatusPageAddressRequestSchema = z.strictObject({ domain: z.string().min(1).max(253).nullable(), slug: z.string().min(1).max(200).nullable() }).meta({ id: 'ChangeStatusPageAddressRequest' });
export type ChangeStatusPageAddressRequest = z.infer<typeof changeStatusPageAddressRequestSchema>;

/** `PATCH /v1/status-pages/settings`: what is left out stays as it is. STRICT. */
export const configureStatusPagesRequestSchema = z.strictObject({ timeZone: timeZone.optional(), showsUngrouped: z.boolean().optional(), history: statusPageHistorySchema.optional() }).meta({ id: 'ConfigureStatusPagesRequest' });
export type ConfigureStatusPagesRequest = z.infer<typeof configureStatusPagesRequestSchema>;
