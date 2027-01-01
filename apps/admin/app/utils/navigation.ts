import type { IconName } from '../components/ui/icons';
import { articleAccessAllows } from './article-access';
import type { ArticleAccess } from './article-access';
import type { AgentMe } from '@tasuke/sdk';
import type { ComputedRef, InjectionKey } from 'vue';

/** The roles of a product, as the API names them in an agent's memberships. */
export type ProductRole = AgentMe['memberships'][number]['role'];

/** The views of the queue; each is a route (`/inbox`, `/assigned`, ...). */
export const VIEWS = ['inbox', 'assigned', 'unassigned', 'discarded'] as const;
export type View = (typeof VIEWS)[number];
export const isView = (value: unknown): value is View => typeof value === 'string' && (VIEWS as readonly string[]).includes(value);

export interface NavItem {
  readonly id: string;
  readonly labelKey: string;
  readonly to: string;
  /** The pages under the entry, one level only: its section lists them in its place. The first is usually the entry's own address. */
  readonly children?: readonly NavItem[];
}

/** The entries of the Product and Platform areas that have a screen. Each is added here when its screen lands (B5 to B8): the rail never names a screen that is not there. */
export const BUILT_ENTRIES: ReadonlySet<string> = new Set(['teams', 'statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'dashboards', 'timeInStatus', 'organizationReports', 'identity', 'replies', 'automations', 'quickReplies', 'mailbox', 'slack', 'brand', 'publicPages', 'widget', 'companies', 'contacts', 'products', 'productGroups', 'organizationBrand', 'organizationPublicPages', 'widgetAppearance', 'organizationFields', 'agents', 'apiKeys', 'personalAccessTokens', 'identityProviders', 'mailboxes', 'installation', 'retention', 'privacy', 'zendeskImport', 'search', 'aiAssistants', 'linear', 'linearConnection']);

/** What the rail knows of the installation besides the agent: a self-hosted one (single mode) has an «Instalación» page (ADR-0052 §5) and a «Retención de datos» page (ADR-0072 §5). */
export interface NavigationOptions {
  readonly installation?: boolean;
  /** ADR-0089 §3: the least role that sees the CSAT report of the product in use, from its survey settings; unknown (not read yet, or unreadable) reads as PRODUCT_ADMIN, the default. */
  readonly satisfactionReportMinimumRole?: ProductRole | undefined;
  /** ADR-0114: the least role that sees the time in status report of the product in use, a setting apart from the CSAT one; unknown reads as PRODUCT_ADMIN, the default. */
  readonly timeInStatusMinimumRole?: ProductRole | undefined;
  /** ADR-0192 §4: whether the product has a report dashboard for the agent's role; unknown (not read yet, or unreadable) reads as none. Who builds them does not need it. */
  readonly dashboards?: boolean | undefined;
  /** ADR-0192 §8: whether the organization has a report dashboard of several products for the agent; unknown reads as none. Who creates them does not need it. */
  readonly organizationReports?: boolean | undefined;
}

/** The entries with pages under them: «Instalación» is the diagnosis (general, at the entry's own address), Slack and Gmail, each at its own address. */
const CHILDREN: Readonly<Record<string, readonly string[]>> = { installation: ['general', 'slack', 'gmail'] };

/**
 * The entries whose page is not at the address their id spells: «Importar desde Zendesk» sits under `/platform/import`, where other sources can join it; the organization's «Linear»
 * (`linearConnection`, an id apart from the product's `linear`) is `/platform/linear`, and its brand (`organizationBrand`, apart from the product's `brand`) is `/platform/brand`,
 * with its public pages (`organizationPublicPages`) at `/platform/public-pages`. The report dashboards of several products (`organizationReports`) are at `/platform/reports`.
 */
const ADDRESSES: Readonly<Record<string, string>> = { zendeskImport: '/platform/import/zendesk', linearConnection: '/platform/linear', organizationBrand: '/platform/brand', organizationPublicPages: '/platform/public-pages', organizationReports: '/platform/reports' };

const items = (section: 'product' | 'platform', ids: readonly string[]): NavItem[] =>
  ids.map((id) => {
    const item = { id, labelKey: `shell.${section}.${id}`, to: ADDRESSES[id] ?? `/${section}/${id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}` };
    const children = CHILDREN[id];
    return children === undefined ? item : { ...item, children: children.map((child) => ({ id: `${id}-${child}`, labelKey: `shell.${section}.${id}Pages.${child}`, to: child === 'general' ? item.to : `${item.to}/${child}` })) };
  });

/** Whether the agent administers this product: the PRODUCT_ADMIN role in it. The platform flag alone configures no product (ADR-0017). */
export const administersProduct = (me: AgentMe, productId: string | undefined): boolean =>
  productId !== undefined && me.memberships.some((membership) => membership.productId === productId && membership.role === 'PRODUCT_ADMIN');

/** Whether the agent has the PRODUCT_ADMIN role in some product, whichever. */
export const administersAnyProduct = (me: AgentMe): boolean => me.memberships.some((membership) => membership.role === 'PRODUCT_ADMIN');

/** ADR-0191 §2: whether the personal data requests are all the agent has in Desk. The permission gives no ticket, so nothing of the queue is theirs. */
export const onlyPrivacy = (me: AgentMe): boolean => me.privacyOfficer === true && !me.platformAdmin && me.memberships.length === 0;

/** Whether the agent has a role in this product, whichever. */
export const memberOfProduct = (me: AgentMe, productId: string | undefined): boolean => productId !== undefined && me.memberships.some((membership) => membership.productId === productId);

/** ADR-0121 §1: `VIEWER` < `AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`; each role includes the one below it. */
const ROLE_RANK: Readonly<Record<ProductRole, number>> = { VIEWER: 0, AGENT: 1, SUPERVISOR: 2, PRODUCT_ADMIN: 3 };

/**
 * ADR-0121 §3, §5: whether the agent works the tickets of this product, at least AGENT in it. A VIEWER reads them only: no row or bulk actions, no quick replies. A tenant admin without
 * a role never does. The API is the authority; this only decides what the panel offers.
 */
export const worksInProduct = (me: AgentMe, productId: string | undefined): boolean => {
  const role = productId === undefined ? undefined : me.memberships.find((membership) => membership.productId === productId)?.role;
  return role !== undefined && ROLE_RANK[role] >= ROLE_RANK.AGENT;
};

/**
 * ADR-0089 §3: whether the agent's role in this product reaches the least role that sees its CSAT report (PRODUCT_ADMIN while unknown). A tenant admin without a role never does.
 * The API is the authority; this only decides whether the rail offers the entry.
 */
export const seesSatisfactionReport = (me: AgentMe, productId: string | undefined, minimum: ProductRole | undefined): boolean => {
  const role = productId === undefined ? undefined : me.memberships.find((membership) => membership.productId === productId)?.role;
  return role !== undefined && ROLE_RANK[role] >= ROLE_RANK[minimum ?? 'PRODUCT_ADMIN'];
};

/** ADR-0114: the same rule for the time in status report, with the minimum of its own setting. */
export const seesTimeInStatusReport = seesSatisfactionReport;

/** ADR-0192 §4: a SUPERVISOR and above creates, edits and deletes the report dashboards of a product. */
export const buildsDashboards = (me: AgentMe, productId: string | undefined): boolean => seesSatisfactionReport(me, productId, 'SUPERVISOR');

/** ADR-0192 §8: whether the agent may create a dashboard of several products: a SUPERVISOR and above in two of them or more. */
export const buildsOrganizationReports = (me: AgentMe): boolean => me.memberships.filter(({ role }) => ROLE_RANK[role] >= ROLE_RANK.SUPERVISOR).length > 1;
/** The same for one over these products: in every one of them. Administering the organization gives no product. */
export const buildsReportOf = (me: AgentMe, productIds: readonly string[]): boolean => productIds.every((id) => buildsDashboards(me, id));

/** The entries a role is entitled to, built or not. The API still decides what each screen may do (the UI hides what the API forbids). */
export function entitledEntries(me: AgentMe, productId: string | undefined, options: NavigationOptions = {}): { readonly product: NavItem[]; readonly platform: NavItem[]; readonly directory: NavItem[] } {
  // The registry of companies is read by every agent with a role in some product (ADR-0038) and by the platform admin, who keeps it (ADR-0032): one entry for all of them, at one address.
  const readsCompanies = me.platformAdmin || me.memberships.length > 0;
  // Contacts are seen only through a role in a product that knows them (ADR-0057 §2): the platform mark alone gives none. The API decides which contacts, and whether with their e-mail.
  const readsContacts = me.memberships.length > 0;
  return {
    // The product administrator configures the product; any other member reads its SLA (ADR-0038: the configuration is readable by every member of the product) and keeps
    // the quick replies of their teams and their own, in the scopes of the one quick replies page (ADR-0080 §2: any active member of a team manages its replies; a personal
    // one is its owner's; the product's scope is its administrator's). The CSAT report is for
    // the roles that reach the product's minimum (ADR-0089 §3).
    product: administersProduct(me, productId)
      ? items('product', ['teams', 'statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'dashboards', 'timeInStatus', 'identity', 'replies', 'automations', 'quickReplies', 'mailbox', 'slack', 'linear', 'brand', 'publicPages', 'widget'])
      : memberOfProduct(me, productId)
        ? items('product', [
            'sla',
            ...(seesSatisfactionReport(me, productId, options.satisfactionReportMinimumRole) ? ['satisfactionReport'] : []),
            ...(buildsDashboards(me, productId) || options.dashboards === true ? ['dashboards'] : []),
            ...(seesTimeInStatusReport(me, productId, options.timeInStatusMinimumRole) ? ['timeInStatus'] : []),
            // ADR-0121 §3: a viewer neither uses nor manages quick replies.
            ...(worksInProduct(me, productId) ? ['quickReplies'] : []),
          ])
        : [],
    platform: [
      // ADR-0079 §1: «Importar desde Zendesk» belongs to the organization, so it is there in single and hosted mode alike; so do «Búsqueda de tickets» (ADR-0082 §2)
      // and «Asistentes de IA» (ADR-0103 §6: Claude needs no Slack and works in the hosted version), «Marca» and «Páginas públicas» (ADR-0163 §4) and «Apariencia del widget» (ADR-0107 §22), which every product
      // inherits, «Grupos» (ADR-0116 §1: the product groups of the organization), «Campos de la organización» (ADR-0120 §12: the fields its products adopt) and «Linear»
      // (ADR-0124 §1: the organization's workspace connection; each product's link is its PRODUCT_ADMIN's, on the product's own «Linear» page).
      ...(me.platformAdmin ? items('platform', ['products', 'productGroups', 'organizationBrand', 'organizationPublicPages', 'widgetAppearance', 'organizationFields', 'agents', 'apiKeys', 'personalAccessTokens', 'identityProviders', 'mailboxes', 'zendeskImport', 'search', 'aiAssistants', 'linearConnection', ...(options.installation === true ? ['installation'] : [])]) : []),
      // ADR-0072 §5: the organization's attachment retention, saved by its administrator and read by the admin of any product (who never changes it).
      ...(options.installation === true && (me.platformAdmin || administersAnyProduct(me)) ? items('platform', ['retention']) : []),
      // ADR-0191 §2: the personal data requests, for who attends them. Whoever administers the organization names them, and does not see them for that.
      ...(me.privacyOfficer === true ? items('platform', ['privacy']) : []),
      // ADR-0192 §8: of whoever works in the products of a dashboard, so an administrator of the organization may not see it and a supervisor finds nothing else here.
      ...(buildsOrganizationReports(me) || options.organizationReports === true ? items('platform', ['organizationReports']) : []),
    ],
    directory: [
      ...(readsCompanies ? [{ id: 'companies', labelKey: 'shell.directory.companies', to: '/companies' }] : []),
      ...(readsContacts ? [{ id: 'contacts', labelKey: 'shell.directory.contacts', to: '/contacts' }] : []),
    ],
  };
}

/**
 * The sections of the rail (DESIGN.md, Target layout, 2026-10-29): one rail entry per section, each with its sub-pages in this order. Who sees a sub-page is `entitledEntries`'s
 * decision, unchanged: a section shows only the pages entitled AND built, a section with none is not shown, and its rail entry leads to its first page. An entry with pages under
 * it («Instalación») gives its pages to the section, in its place. Every product and platform entry a role may get belongs to exactly one section or to the work views.
 */
export const SECTIONS = {
  product: [
    { id: 'teams', labelKey: 'shell.product.teams', entries: ['teams'] },
    { id: 'identity', labelKey: 'shell.product.identity', entries: ['identity'] },
    // ADR-0163: the brand dresses the widget, the survey and the details form, so it belongs to no channel; the two pages that no other section owns are beside it.
    { id: 'brand', labelKey: 'shell.product.brand', entries: ['brand', 'publicPages'] },
    { id: 'tickets', labelKey: 'shell.product.sections.tickets', entries: ['statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'automations'] },
    { id: 'replies', labelKey: 'shell.product.sections.replies', entries: ['replies', 'quickReplies'] },
    { id: 'channels', labelKey: 'shell.product.sections.channels', entries: ['mailbox', 'slack', 'linear', 'widget'] },
    { id: 'satisfaction', labelKey: 'shell.product.sections.satisfaction', entries: ['satisfactionSurvey', 'satisfactionReport'] },
    // ADR-0114: the product's reports that are not about one channel or survey; «Tiempo en estado» is the first, and later reports join it here.
    { id: 'reports', labelKey: 'shell.product.sections.reports', entries: ['dashboards', 'timeInStatus'] },
  ],
  platform: [
    { id: 'products', labelKey: 'shell.platform.products', entries: ['products', 'productGroups', 'widgetAppearance', 'organizationFields'] },
    { id: 'organizationBrand', labelKey: 'shell.platform.organizationBrand', entries: ['organizationBrand', 'organizationPublicPages'] },
    { id: 'agents', labelKey: 'shell.platform.agents', entries: ['agents'] },
    { id: 'access', labelKey: 'shell.platform.sections.access', entries: ['identityProviders', 'apiKeys', 'personalAccessTokens'] },
    // «Instalación» (self-hosted only) splits around the mailboxes: its diagnosis first, then the mailboxes, «Asistentes de IA» and «Linear» (both modes), then its Slack and Gmail pages.
    { id: 'integrations', labelKey: 'shell.platform.sections.integrations', entries: ['installation', 'mailboxes', 'aiAssistants', 'linearConnection'] },
    { id: 'migration', labelKey: 'shell.platform.sections.migration', entries: ['zendeskImport'] },
    { id: 'retention', labelKey: 'shell.platform.retention', entries: ['retention'] },
    { id: 'privacy', labelKey: 'shell.platform.privacy', entries: ['privacy'] },
    { id: 'organizationReports', labelKey: 'shell.platform.organizationReports', entries: ['organizationReports'] },
  ],
} as const;
export type SectionId = (typeof SECTIONS)[keyof typeof SECTIONS][number]['id'];

/** A section of a menu and the entries that give it its pages, in order. «Temas» is one of its own only in Dojo. */
interface SectionDefinition {
  readonly id: SectionId | 'topics';
  readonly labelKey: string;
  readonly entries: readonly string[];
}

/** The applications with a menu of their own, which has something of Desk's under it. */
type SharingApplication = 'dojo' | 'shirase';
const SHARED_PRODUCTS: SectionDefinition = { id: 'products', labelKey: 'shell.platform.products', entries: ['products', 'productGroups'] };
const SHARED_PEOPLE: SectionDefinition = { id: 'agents', labelKey: 'shell.platform.agents', entries: ['agents'] };
const SHARED_ACCESS: SectionDefinition = { id: 'access', labelKey: 'shell.platform.sections.access', entries: ['identityProviders', 'personalAccessTokens'] };
/**
 * What each other menu shares with Desk's (ADR-0170 §8, ADR-0173 §9): the configuration that its application uses too, on the same pages and for the same people (`entitledEntries`). What
 * serves only the tickets is in Desk alone, «Claves de API» too: an API key reaches nothing else. A page here has the row of its section or is a section of its own, as «Temas» is.
 * Shirase has no product; its status pages take the look of the organization's public pages.
 */
const SHARED_SECTIONS: Readonly<Record<SharingApplication, Readonly<Record<'product' | 'platform', readonly SectionDefinition[]>>>> = {
  dojo: {
    product: [
      { id: 'topics', labelKey: 'shell.product.topics', entries: ['topics'] },
      { id: 'brand', labelKey: 'shell.product.brand', entries: ['brand'] },
      { id: 'identity', labelKey: 'shell.product.identity', entries: ['identity'] },
    ],
    platform: [SHARED_PRODUCTS, { id: 'organizationBrand', labelKey: 'shell.platform.organizationBrand', entries: ['organizationBrand'] }, SHARED_PEOPLE, SHARED_ACCESS],
  },
  shirase: {
    product: [],
    platform: [SHARED_PRODUCTS, { id: 'organizationBrand', labelKey: 'shell.platform.organizationBrand', entries: ['organizationBrand', 'organizationPublicPages'] }, SHARED_PEOPLE, SHARED_ACCESS],
  },
};

/** The words of a section, by its id: what the context line names on a page with no row of the section (an agent who sees one page of it). */
export const sectionLabelKey = (id: SectionId): string => [...SECTIONS.product, ...SECTIONS.platform].find((section) => section.id === id)?.labelKey ?? '';

/** The entries of the organization that are work, not configuration: they join the queue views at the top of the rail (ADR-0082 §2 keeps who sees «Búsqueda de tickets»). */
const WORK_ENTRIES: Readonly<Record<string, string>> = { search: 'shell.work.search' };

/** Whether the layout shows the row of a section above the page: the row then says what the frame's context line would say. */
export const SECTION_ROW_SHOWN: InjectionKey<ComputedRef<boolean>> = Symbol('section row shown');

export interface NavSection {
  readonly id: SectionDefinition['id'];
  readonly labelKey: string;
  /** Where the rail entry leads: the first page of the section this agent sees. */
  readonly to: string;
  /** The pages this agent sees, in order; with more than one the section page shows its sub-navigation. */
  readonly pages: readonly NavItem[];
}

/** The rail by sections: the work entries, the product's and the organization's sections, and the directory; each null when this agent has nothing in it. */
export interface SectionNavigation {
  readonly work: NavItem[] | null;
  readonly product: NavSection[] | null;
  readonly platform: NavSection[] | null;
  readonly directory: NavItem[] | null;
}

/** The pages of the installation are placed apart: General before the mailboxes, Slack and Gmail after them. */
const pagesOf = (item: NavItem): Array<{ readonly page: NavItem; readonly late: boolean }> =>
  item.children === undefined ? [{ page: item, late: false }] : item.children.map((child) => ({ page: child, late: child.to !== item.to }));

function sectionsOf(definitions: readonly SectionDefinition[], entries: readonly NavItem[]): NavSection[] | null {
  const sections = definitions.flatMap((definition): NavSection[] => {
    const placed = definition.entries.flatMap((id) => entries.filter((item) => item.id === id).flatMap(pagesOf));
    const pages = [...placed.filter((entry) => !entry.late), ...placed.filter((entry) => entry.late)].map((entry) => entry.page);
    const first = pages[0];
    return first === undefined ? [] : [{ id: definition.id, labelKey: definition.labelKey, to: first.to, pages }];
  });
  return sections.length === 0 ? null : sections;
}

export function navigationSections(me: AgentMe, productId: string | undefined, built: ReadonlySet<string> = BUILT_ENTRIES, options: NavigationOptions = {}): SectionNavigation {
  const entitled = entitledEntries(me, productId, options);
  const available = (list: readonly NavItem[]): NavItem[] => list.filter((item) => built.has(item.id));
  const platform = available(entitled.platform);
  const work = platform.flatMap((item) => {
    const labelKey = WORK_ENTRIES[item.id];
    return labelKey === undefined ? [] : [{ id: item.id, labelKey, to: item.to }];
  });
  const directory = available(entitled.directory);
  return {
    work: work.length === 0 ? null : work,
    product: sectionsOf(SECTIONS.product, available(entitled.product)),
    platform: sectionsOf(SECTIONS.platform, platform.filter((item) => WORK_ENTRIES[item.id] === undefined)),
    directory: directory.length === 0 ? null : directory,
  };
}

/**
 * What the menu of another application has of Desk's (`SHARED_SECTIONS`), under its own pages (`dojoEntries`, `shiraseEntries`): for the product in use there, when it has one, and once it is
 * known who the agent is.
 */
export function sharedSections(application: SharingApplication, me: AgentMe | undefined, productId?: string): SectionNavigation {
  const { product, platform } = me === undefined ? { product: [], platform: [] } : entitledEntries(me, productId);
  const shared = SHARED_SECTIONS[application];
  return { work: null, product: sectionsOf(shared.product, product), platform: sectionsOf(shared.platform, platform), directory: null };
}

/** The page an address is on among these: the one whose address is the longest that holds it, so a page at the address of its parent (General) does not hold its siblings below it. */
export function currentPage(pages: readonly NavItem[], path: string): NavItem | undefined {
  const page = pagePath(path);
  return pages.filter((item) => holdsPath([item], page)).reduce<NavItem | undefined>((best, item) => (best === undefined || item.to.length > best.to.length ? item : best), undefined);
}

/** The section that holds the page an address is on, if any. */
export const currentSection = (sections: readonly NavSection[], path: string): NavSection | undefined => sections.find((section) => currentPage(section.pages, path) !== undefined);

/** The page an address is on, the way the entries name it: no query, no fragment and no trailing slash (`/platform/installation/?tab=1` is `/platform/installation`). */
export const pagePath = (path: string): string => path.replace(/[?#].*$/, '').replace(/(.)\/+$/, '$1');

/** Whether one of these entries is the page at `path`, or holds it (a page below its address). */
export const holdsPath = (items: readonly NavItem[], path: string): boolean => items.some((item) => path === item.to || path.startsWith(`${item.to}/`));

const sharedPages = (application: SharingApplication): readonly NavItem[] =>
  (['product', 'platform'] as const).flatMap((area) => items(area, SHARED_SECTIONS[application][area].flatMap((section) => section.entries)));
const SHARED_PAGES: Readonly<Record<SharingApplication, readonly NavItem[]>> = { dojo: sharedPages('dojo'), shirase: sharedPages('shirase') };
/** Whether an address is of the configuration that an application shares with Desk, or of a page under it (a group of products). */
export const sharedWith = (application: SharingApplication, path: string): boolean => holdsPath(SHARED_PAGES[application], pagePath(path));

/** The pages of Dojo itself, first in its menu (ADR-0170 §8). Each entry is added here when its screen lands. */
const DOJO_ENTRIES = [
  { id: 'articles', labelKey: 'shell.dojo.articles', to: '/dojo' },
  { id: 'courses', labelKey: 'shell.dojo.courses', to: '/dojo/courses' },
  { id: 'paths', labelKey: 'shell.dojo.paths', to: '/dojo/paths' },
  { id: 'indicators', labelKey: 'shell.dojo.indicators', to: '/dojo/indicators' },
  { id: 'settings', labelKey: 'shell.dojo.settings', to: '/dojo/settings' },
] as const satisfies readonly NavItem[];
export type DojoEntry = (typeof DOJO_ENTRIES)[number];

const DOJO_NEEDS: Readonly<Partial<Record<DojoEntry['id'], ArticleAccess>>> = { courses: 'EDITOR', paths: 'EDITOR', indicators: 'EDITOR', settings: 'ADMIN' };
/** What a person finds first in the menu of Dojo for the product in use: the courses, the paths of courses and how the articles do are for who publishes them, and its settings, its administrator's (ADR-0170 §4, §5, §9). */
export const dojoEntries = (access: ArticleAccess | undefined): readonly DojoEntry[] =>
  DOJO_ENTRIES.filter(({ id }) => {
    const needed = DOJO_NEEDS[id];
    return needed === undefined || articleAccessAllows(access, needed);
  });

/** ADR-0173 §1: the pages of Shirase itself, first in its menu; «Monitoreo» is only for who publishes (§6), and «Página de estado» for everybody, who may need its link (§8). */
export function shiraseEntries(publishes: boolean): readonly (NavItem & { readonly icon: IconName })[] {
  return [
    { id: 'bulletins', labelKey: 'shirase.nav.bulletins', to: '/shirase/bulletins', icon: 'horn' },
    { id: 'components', labelKey: 'shirase.nav.components', to: '/shirase/components', icon: 'grid' },
    ...(publishes ? [{ id: 'monitoring', labelKey: 'shirase.nav.monitoring', to: '/shirase/monitoring', icon: 'pulse' as const }] : []),
    { id: 'status-page', labelKey: 'shirase.nav.statusPage', to: '/shirase/status-page', icon: 'globe' },
  ];
}

export interface ProductRef {
  readonly id: string;
  readonly name: string;
  /** The letters of its tickets' numbers. Dojo has none to give: it reads only the name of a product (ADR-0170 §9). */
  readonly prefix?: string;
}

/** The product in use: the last one the agent chose if they still have it, else the first, else none. */
export function pickProduct(products: readonly ProductRef[], preferredId: string | undefined): string | undefined {
  return products.find((product) => product.id === preferredId)?.id ?? products[0]?.id;
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Finds products by name or prefix, ignoring case and accents. */
export function searchProducts<T extends ProductRef>(products: readonly T[], query: string): T[] {
  const needle = plain(query.trim());
  return needle === '' ? [...products] : products.filter((product) => plain(product.name).includes(needle) || plain(product.prefix ?? '').includes(needle));
}
