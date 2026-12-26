import type { AgentMe } from '@tasuke/sdk';
import type { ComputedRef, InjectionKey } from 'vue';
import type { IconName } from '../components/ui/icons';
import { initialViewPath } from './initial-view';
import { pagePath, sharedByApplications } from './navigation';

/**
 * ADR-0170 §8: the panel is two applications over one system: Desk, the tickets, and Dojo, what the team writes for its customers. «Dojo» is a name of the panel only: the API calls it
 * `knowledge`.
 */
export type ApplicationId = 'desk' | 'dojo';

/** Every application, in the order the panel lists them. */
export const APPLICATIONS: readonly ApplicationId[] = ['desk', 'dojo'];

export const APPLICATION_ICONS: Readonly<Record<ApplicationId, IconName>> = { desk: 'inbox', dojo: 'book' };

/** How the API names each one. */
export const APPLICATION_API_CODES: Readonly<Record<ApplicationId, 'DESK' | 'KNOWLEDGE'>> = { desk: 'DESK', dojo: 'KNOWLEDGE' };

/** Where each application starts. Desk starts at the root, which lands on the agent's initial view. */
export const APPLICATION_HOME: Readonly<Record<ApplicationId, string>> = { desk: '/', dojo: '/dojo' };

/** The application whose menu shows, for what a page says of its place in it. */
export const PANEL_APPLICATION: InjectionKey<ComputedRef<ApplicationId>> = Symbol('panel application');

/** The pages of the agent, whichever applications they have. */
const AGENT_PAGES: ReadonlySet<string> = new Set(['/', '/profile', '/changelog']);

/**
 * ADR-0170 §9: with a role in Desk, both applications (every member reads what is published); with a role only in Dojo, never Desk. The mark of the organization's administrator opens
 * its pages, which are in Desk, and no product. Who has no role yet sees Desk, as always. The API decides what each one reads; this only decides what the panel offers.
 */
export function applicationsOf(me: AgentMe): readonly ApplicationId[] {
  if (me.memberships.length > 0) return ['desk', 'dojo'];
  if ((me.knowledgeMemberships ?? []).length === 0) return ['desk'];
  return me.platformAdmin ? ['desk', 'dojo'] : ['dojo'];
}

/** The application an agent needs to open an address; none for their own pages. */
function neededAt(path: string): ApplicationId | undefined {
  const page = pagePath(path);
  if (AGENT_PAGES.has(page)) return undefined;
  return page === APPLICATION_HOME.dojo || page.startsWith(`${APPLICATION_HOME.dojo}/`) ? 'dojo' : 'desk';
}

/**
 * The application whose menu an address shows; none for the pages read in whichever was open: the agent's own and the configuration both applications use, which is Desk's to give. The
 * root is Desk's: it lands on one of its views.
 */
export function applicationAt(path: string): ApplicationId | undefined {
  if (pagePath(path) === APPLICATION_HOME.desk) return 'desk';
  return sharedByApplications(path) ? undefined : neededAt(path);
}

/** The application whose menu shows: the one of the address, or the last one used on a page read in either; always one the agent has, once it is known who they are. */
export function applicationInUse(path: string, last: ApplicationId, applications: readonly ApplicationId[]): ApplicationId {
  const wanted = applicationAt(path) ?? last;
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
 * application; Desk opens the one `useWorkspace` resolves (`deskProductId`), which is another when the one in use in Dojo is not of Desk.
 */
export function staysInProduct({ me, from, productId, deskProductId }: { me: AgentMe | undefined; from: ApplicationId; productId: string | undefined; deskProductId: string | undefined }): boolean {
  if (me === undefined || productId === undefined) return false;
  if (from === 'dojo') return productId === deskProductId;
  return [...me.memberships, ...(me.knowledgeMemberships ?? [])].some((membership) => membership.productId === productId);
}

/** Where a visit to `/` lands: the agent's initial view (ADR-0102 §5.2), or Dojo for who has nothing else. An agent not known (the read failed) lands on the inbox. */
export const landingPath = (me: AgentMe | undefined): string =>
  me === undefined || applicationsOf(me).includes('desk') ? initialViewPath(me?.preferences?.initialView) : APPLICATION_HOME.dojo;
