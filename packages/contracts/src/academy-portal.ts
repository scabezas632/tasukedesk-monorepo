import { z } from 'zod';
import { MAX_ACADEMY_NAME } from './knowledge.js';
import { hexColor, hexColorInput } from './widget-appearance.js';

/** ADR-0176 §3: what a portal of the academy lets its administrator write. */
export const MAX_PORTAL_LINKS = 3;
export const MAX_PORTAL_ACCOUNT_NAME = 40;
export const MAX_PORTAL_LINK_LABEL = 40;
export const MAX_PORTAL_WELCOME_TITLE = 100;
export const MAX_PORTAL_WELCOME_TEXT = 500;
export const MAX_PORTAL_URL = 500;

/** The language of a portal: one of the two, or that of the browser of who opens it. */
export const academyPortalLanguageSchema = z.enum(['es', 'en', 'browser']).meta({ id: 'AcademyPortalLanguage' });
export type AcademyPortalLanguage = z.infer<typeof academyPortalLanguageSchema>;

const text = z.object({ es: z.string(), en: z.string() }).meta({ id: 'AcademyPortalText' });

/**
 * `GET` of the portal of the academy of a product or of a group (ADR-0176 §1-§3), for who administers the identity of its customers. `on`: it answers in its domain. `name`: only of a group, which
 * has no «Nombre de la academia»; always `null` for a product. `title`: what heads it: the name of the academy, or that of the product or the group while it has none. `accountName`: the account of
 * its button, «Entrar con …». `signInUrl`: the page of the product that says who its customer is (§4). `welcome`: plain text for who has not signed in; `''` in a language shows the other one, in
 * its links too. `domains`: those that who runs the installation has for the portals (`ACADEMY_PUBLIC_URLS` and the address for the customers); `taken`: another portal is on there; `returnUrl`: where the page of `signInUrl` hands the customer back (§4). `url`: where it
 * is, or would be once it is on; `null` without a domain, or with one that the installation no longer has. `identified`: its owner says how it signs its customers, without which it is not turned on. `headerColor` (ADR-0183): the background of
 * its header, only here; `null` for `inheritedHeaderColor`, that of the look of its owner.
 */
export const academyPortalSchema = z
  .object({
    on: z.boolean(),
    name: z.string().nullable(),
    title: z.string(),
    domain: z.string().nullable(),
    url: z.string().nullable(),
    accountName: z.string().nullable(),
    signInUrl: z.string().nullable(),
    language: academyPortalLanguageSchema,
    welcome: z.object({ title: text, text }).meta({ id: 'AcademyPortalWelcome' }),
    links: z.array(z.object({ label: text, url: z.string() }).meta({ id: 'AcademyPortalLink' })),
    headerColor: hexColor.nullable(),
    inheritedHeaderColor: hexColor,
    identified: z.boolean(),
    domains: z.array(z.object({ name: z.string(), url: z.string(), returnUrl: z.string(), taken: z.boolean() }).meta({ id: 'AcademyPortalDomain' })),
  })
  .meta({ id: 'AcademyPortal' });
export type AcademyPortal = z.infer<typeof academyPortalSchema>;

/** The API counts what is left once it is trimmed; this only bounds what is sent. */
const written = (max: number) => z.string().max(4 * max);
const writtenIn = (max: number) => z.strictObject({ es: written(max), en: written(max) });
const changes = {
  on: z.boolean().optional(),
  domain: z.string().max(253).nullable().optional(),
  accountName: written(MAX_PORTAL_ACCOUNT_NAME).nullable().optional(),
  signInUrl: written(MAX_PORTAL_URL).nullable().optional(),
  language: academyPortalLanguageSchema.optional(),
  welcome: z.strictObject({ title: writtenIn(MAX_PORTAL_WELCOME_TITLE), text: writtenIn(MAX_PORTAL_WELCOME_TEXT) }).optional(),
  links: z.array(z.strictObject({ label: writtenIn(MAX_PORTAL_LINK_LABEL), url: written(MAX_PORTAL_URL) })).max(MAX_PORTAL_LINKS).optional(),
  headerColor: hexColorInput.nullable().optional(),
};

const groupName = written(MAX_ACADEMY_NAME).nullable().optional();

/** `PATCH` of that of a product: only what is sent changes, and the welcome and the links are replaced whole. An address is an `https` one, and a link says something in some language. STRICT. */
export const changeAcademyPortalRequestSchema = z.strictObject(changes).meta({ id: 'ChangeAcademyPortalRequest' });
export type ChangeAcademyPortalRequest = z.infer<typeof changeAcademyPortalRequestSchema>;

/** The same for that of a group, which is named here too; left blank, it has no name of its own. STRICT. */
export const changeGroupAcademyPortalRequestSchema = z.strictObject({ ...changes, name: groupName }).meta({ id: 'ChangeGroupAcademyPortalRequest' });
export type ChangeGroupAcademyPortalRequest = z.infer<typeof changeGroupAcademyPortalRequestSchema>;

/** `POST` of the preview of that of a product (ADR-0176 §3): what is being written, before it is kept. `locale`: the language to see it in, whatever the portal is in. STRICT. */
const shown = { locale: z.enum(['es', 'en']), accountName: changes.accountName, welcome: changes.welcome, links: changes.links, headerColor: changes.headerColor };
export const previewAcademyPortalRequestSchema = z.strictObject(shown).meta({ id: 'PreviewAcademyPortalRequest' });
export type PreviewAcademyPortalRequest = z.infer<typeof previewAcademyPortalRequestSchema>;

/** The same for that of a group, with its name. STRICT. */
export const previewGroupAcademyPortalRequestSchema = z.strictObject({ ...shown, name: groupName }).meta({ id: 'PreviewGroupAcademyPortalRequest' });
export type PreviewGroupAcademyPortalRequest = z.infer<typeof previewGroupAcademyPortalRequestSchema>;
