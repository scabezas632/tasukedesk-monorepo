import type { AgentMe } from '@tasuke/sdk';
import { initialViewPath } from './initial-view';
import { pagePath } from './navigation';

/**
 * ADR-0170 §8: the panel is two applications over one system: Desk, the tickets, and Dojo, what the team writes for its customers. «Dojo» is a name of the panel only: the API calls it
 * `knowledge`.
 */
export type ApplicationId = 'desk' | 'dojo';

/** Where each application starts. Desk starts at the root, which lands on the agent's initial view. */
export const APPLICATION_HOME: Readonly<Record<ApplicationId, string>> = { desk: '/', dojo: '/dojo' };

/** The pages of the agent, not of an application: they are read in whichever was open. */
const SHARED_PAGES: ReadonlySet<string> = new Set(['/', '/profile', '/changelog']);

/**
 * ADR-0170 §9: with a role in Desk, both applications (every member reads what is published); with a role only in Dojo, never Desk. The mark of the organization's administrator opens
 * its pages, which are in Desk, and no product. Who has no role yet sees Desk, as always. The API decides what each one reads; this only decides what the panel offers.
 */
export function applicationsOf(me: AgentMe): readonly ApplicationId[] {
  if (me.memberships.length > 0) return ['desk', 'dojo'];
  if ((me.knowledgeMemberships ?? []).length === 0) return ['desk'];
  return me.platformAdmin ? ['desk', 'dojo'] : ['dojo'];
}

/** The application an address belongs to; none for the pages of the agent. */
export function applicationAt(path: string): ApplicationId | undefined {
  const page = pagePath(path);
  if (SHARED_PAGES.has(page)) return undefined;
  return page === APPLICATION_HOME.dojo || page.startsWith(`${APPLICATION_HOME.dojo}/`) ? 'dojo' : 'desk';
}

/** The application whose menu shows: the one of the address, or the last one used on a page of neither; always one the agent has, once it is known who they are. */
export function applicationInUse(path: string, last: ApplicationId, applications: readonly ApplicationId[]): ApplicationId {
  const wanted = applicationAt(path) ?? last;
  return applications.length === 0 || applications.includes(wanted) ? wanted : (applications[0] ?? wanted);
}

/** Where to take an agent who opened a page of an application they do not have; `undefined` when they may stay. */
export function redirectFor(me: AgentMe, path: string): string | undefined {
  const at = applicationAt(path);
  const applications = applicationsOf(me);
  if (at === undefined || applications.includes(at)) return undefined;
  return APPLICATION_HOME[applications[0] ?? 'desk'];
}

/** Where a visit to `/` lands: the agent's initial view (ADR-0102 §5.2), or Dojo for who has nothing else. An agent not known (the read failed) lands on the inbox. */
export const landingPath = (me: AgentMe | undefined): string =>
  me === undefined || applicationsOf(me).includes('desk') ? initialViewPath(me?.preferences?.initialView) : APPLICATION_HOME.dojo;
