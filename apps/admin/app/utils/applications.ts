import type { AgentMe } from '@tasuke/sdk';
import type { ComputedRef, InjectionKey } from 'vue';
import type { IconName } from '../components/ui/icons';
import { initialViewPath } from './initial-view';
import { onlyPrivacy, pagePath, sharedWith } from './navigation';

/**
 * ADR-0170 §8, ADR-0173 §1: the panel is three applications over one system: Desk, the tickets; Dojo, what the team writes for its customers; and Shirase, incidents and
 * maintenances. «Dojo» and «Shirase» are names of the panel only: the API calls them `knowledge` and `bulletins`.
 */
export type ApplicationId = 'desk' | 'dojo' | 'shirase';

/** Every application, in the order the panel lists them. */
export const APPLICATIONS: readonly ApplicationId[] = ['desk', 'dojo', 'shirase'];

export const APPLICATION_ICONS: Readonly<Record<ApplicationId, IconName>> = { desk: 'inbox', dojo: 'book', shirase: 'horn' };

/** How the API names each one. */
export const APPLICATION_API_CODES: Readonly<Record<ApplicationId, 'DESK' | 'KNOWLEDGE' | 'BULLETINS'>> = { desk: 'DESK', dojo: 'KNOWLEDGE', shirase: 'BULLETINS' };

/** Where each application starts. Desk starts at the root, which lands on the agent's initial view. */
export const APPLICATION_HOME: Readonly<Record<ApplicationId, string>> = { desk: '/', dojo: '/dojo', shirase: '/shirase/bulletins' };

/** The page of the personal data requests (ADR-0191 §2), where Desk starts for who has nothing else in it. */
export const PRIVACY_HOME = '/platform/privacy';

/** The applications with addresses of their own, by where those start; every other address is Desk's. */
const OWN_ADDRESSES = [['dojo', '/dojo'], ['shirase', '/shirase']] as const;

/** The application whose menu shows, for what a page says of its place in it. */
export const PANEL_APPLICATION: InjectionKey<ComputedRef<ApplicationId>> = Symbol('panel application');

/** The pages of the agent, whichever applications they have. */
const AGENT_PAGES: ReadonlySet<string> = new Set(['/', '/profile', '/changelog']);

/**
 * ADR-0170 §9, ADR-0173 §1, §9: with a role in Desk, every application (every member reads what is published); with a role only in Dojo, never Desk. Shirase also comes with the role
 * Publicador, which opens nothing else. The mark of the organization's administrator opens its pages, which are in Desk, and Shirase, and no product. Who has no role yet sees Desk, as
 * always, and so does who attends the personal data requests, whatever else they have: that page is of Desk (ADR-0191 §2). The API decides what each one reads; this only decides what the panel offers.
 */
export function applicationsOf(me: AgentMe): readonly ApplicationId[] {
  if (me.memberships.length > 0) return APPLICATIONS;
  const dojo = (me.knowledgeMemberships ?? []).length > 0;
  const publisher = me.bulletinPublisher === true;
  const has: Readonly<Record<ApplicationId, boolean>> = { desk: me.platformAdmin || me.privacyOfficer === true || (!dojo && !publisher), dojo, shirase: me.platformAdmin || publisher };
  return APPLICATIONS.filter((application) => has[application]);
}

/** The application an agent needs to open an address; none for their own pages. */
function neededAt(path: string): ApplicationId | undefined {
  const page = pagePath(path);
  if (AGENT_PAGES.has(page)) return undefined;
  return OWN_ADDRESSES.find(([, start]) => page === start || page.startsWith(`${start}/`))?.[0] ?? 'desk';
}

/**
 * The applications where an address is read, with their menu beside it: any of them for the agent's own pages, and for the configuration that is Desk's to give, Desk and those that use it
 * too (`sharedWith`). The root is Desk's: it lands on one of its views.
 */
export function applicationsAt(path: string): readonly ApplicationId[] {
  const owner = pagePath(path) === APPLICATION_HOME.desk ? 'desk' : neededAt(path);
  if (owner === undefined) return APPLICATIONS;
  return APPLICATIONS.filter((application) => application === owner || (application !== 'desk' && sharedWith(application, path)));
}

/** The application whose menu shows: the last one used where the address is read in it, or the one of the address; always one the agent has, once it is known who they are. */
export function applicationInUse(path: string, last: ApplicationId, applications: readonly ApplicationId[]): ApplicationId {
  const where = applicationsAt(path);
  const wanted = where.includes(last) ? last : (where[0] ?? last);
  return applications.length === 0 || applications.includes(wanted) ? wanted : (applications[0] ?? wanted);
}

/** Where to take an agent who opened a page of an application they do not have; `undefined` when they may stay. */
export function redirectFor(me: AgentMe, path: string): string | undefined {
  const needed = neededAt(path);
  const applications = applicationsOf(me);
  if (needed === undefined || applications.includes(needed)) return undefined;
  return APPLICATION_HOME[applications[0] ?? 'desk'];
}

/**
 * Where to take an agent who, in Dojo, is on the configuration of a product that is not the one the menu names; `undefined` when they may stay. Those pages are about Desk's product in
 * use, and Dojo's can be one where the agent has no role in Desk. Nobody is taken anywhere until both are known.
 */
export function productDetour({ application, path, productId, deskProductId }: { application: ApplicationId; path: string; productId: string | undefined; deskProductId: string | undefined }): string | undefined {
  if (application !== 'dojo' || !pagePath(path).startsWith('/product/')) return undefined;
  return productId === undefined || deskProductId === undefined || productId === deskProductId ? undefined : APPLICATION_HOME.dojo;
}

/**
 * Whether going to the other application leaves the agent in the product they are in: what the switcher may promise. Dojo opens every product the agent has a role in, of either
 * application; Desk opens the one `useWorkspace` resolves (`deskProductId`), which is another when the one in use in Dojo is not of Desk. Shirase has no product (ADR-0173 §1): coming
 * back from it keeps the one that was open, in the Desk that opens it, or in Dojo for who has no Desk.
 */
export function staysInProduct({ me, from, productId, deskProductId }: { me: AgentMe | undefined; from: ApplicationId; productId: string | undefined; deskProductId: string | undefined }): boolean {
  if (me === undefined || productId === undefined) return false;
  if (from === 'dojo' || (from === 'shirase' && deskProductId !== undefined)) return productId === deskProductId;
  if (from === 'shirase') return (me.knowledgeMemberships ?? []).some((membership) => membership.productId === productId);
  return [...me.memberships, ...(me.knowledgeMemberships ?? [])].some((membership) => membership.productId === productId);
}

/**
 * Where a visit to `/` lands: the agent's initial view (ADR-0102 §5.2), the personal data requests for who has nothing else in Desk, or their first application for who has no Desk. An
 * agent not known (the read failed) lands on the inbox.
 */
export function landingPath(me: AgentMe | undefined): string {
  if (me !== undefined && onlyPrivacy(me)) return PRIVACY_HOME;
  return me === undefined || applicationsOf(me).includes('desk') ? initialViewPath(me?.preferences?.initialView) : APPLICATION_HOME[applicationsOf(me)[0] ?? 'desk'];
}
