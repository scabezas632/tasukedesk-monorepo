import type { AgentMe } from '@tasuke/sdk';

/** The tabs of the page of a company, in the order they are shown; «tickets» is the default one. */
export const COMPANY_TABS = ['tickets', 'contacts', 'policies', 'tags', 'settings'] as const;
export type CompanyTab = (typeof COMPANY_TABS)[number];

/** The tabs that have a panel. Each is added here when its panel lands: the page never shows a tab with nothing behind it. */
export const BUILT_COMPANY_TABS: ReadonlySet<CompanyTab> = new Set(COMPANY_TABS);

/**
 * The tabs this viewer can use, with the rules the screens behind them follow: tickets, contacts, policies and tags are seen through a role in a product (ADR-0057 §2, ADR-0060 §6, ADR-0091 §3), and only the
 * platform admin keeps the registry (ADR-0032). A tab the viewer cannot use is not shown; the API is still the authority over what each panel reads or changes.
 */
export function companyTabs(agent: Pick<AgentMe, 'platformAdmin' | 'memberships'>, built: ReadonlySet<CompanyTab> = BUILT_COMPANY_TABS): CompanyTab[] {
  const member = agent.memberships.length > 0;
  const allowed: Record<CompanyTab, boolean> = { tickets: member, contacts: member, policies: member, tags: member, settings: agent.platformAdmin };
  return COMPANY_TABS.filter((tab) => allowed[tab] && built.has(tab));
}

/** The tab the address names when the viewer has it, else the first one they have (an unknown or foreign value is not an error), else none. */
export function selectedCompanyTab(value: unknown, available: readonly CompanyTab[]): CompanyTab | undefined {
  return typeof value === 'string' && (available as readonly string[]).includes(value) ? (value as CompanyTab) : available[0];
}

/** The query of the address with this tab: the default tab is left out, so the plain address of a company opens it, and every other key stays. */
export function companyTabQuery<Q extends Readonly<Record<string, unknown>>>(query: Q, tab: CompanyTab, available: readonly CompanyTab[]): Omit<Q, 'tab'> & { tab?: CompanyTab } {
  const rest: Record<string, unknown> = { ...query };
  delete rest.tab;
  return (tab === available[0] ? rest : { ...rest, tab }) as Omit<Q, 'tab'> & { tab?: CompanyTab };
}
