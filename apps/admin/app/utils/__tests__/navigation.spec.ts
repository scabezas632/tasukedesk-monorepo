import { describe, expect, it } from 'vitest';
import { currentPage, currentSection, entitledEntries, groupProductEntries, holdsPath, navigation, navigationSections, pickProduct, PRODUCT_GROUPS, searchProducts, SECTIONS, VIEWS } from '../navigation';
import type { NavSection } from '../navigation';
import type { AgentMe } from '@tasuke/sdk';

const P1 = 'p1';
const P2 = 'p2';
const me = (overrides: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'a', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: P1, role: 'AGENT' }], teamIds: [], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' }, ...overrides });

describe('the views of the queue', () => {
  it('are the inbox, what is assigned to me, what is unassigned and what was discarded, in that order', () => {
    expect(VIEWS).toEqual(['inbox', 'assigned', 'unassigned', 'discarded']);
  });
});

describe('the entries a role is entitled to', () => {
  it('give every agent with a role the queue, the SLA of their product to read, their quick replies, and the directory of companies and contacts, nothing else', () => {
    expect(entitledEntries(me(), P1)).toEqual({
      product: [
        { id: 'sla', labelKey: 'shell.product.sla', to: '/product/sla' },
        { id: 'teamQuickReplies', labelKey: 'shell.product.teamQuickReplies', to: '/product/team-quick-replies' },
        { id: 'myQuickReplies', labelKey: 'shell.product.myQuickReplies', to: '/product/my-quick-replies' },
      ],
      platform: [],
      directory: [
        { id: 'companies', labelKey: 'shell.directory.companies', to: '/companies' },
        { id: 'contacts', labelKey: 'shell.directory.contacts', to: '/contacts' },
      ],
    });
  });

  it('give the product entries to the admin of THIS product only, and its SLA, its team and personal quick replies to any member of it', () => {
    const admin = me({ memberships: [{ productId: P1, role: 'AGENT' }, { productId: P2, role: 'PRODUCT_ADMIN' }] });
    expect(entitledEntries(admin, P1).product.map((item) => item.id)).toEqual(['sla', 'teamQuickReplies', 'myQuickReplies']);
    expect(entitledEntries(me({ memberships: [{ productId: P2, role: 'AGENT' }] }), P1).product).toEqual([]);
    expect(entitledEntries(admin, P2).product.map((item) => item.id)).toEqual(['teams', 'statuses', 'workflow', 'topics', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'identity', 'replies', 'automations', 'quickReplies', 'teamQuickReplies', 'myQuickReplies', 'mailbox', 'slack']);
  });

  // ADR-0089 §3: the product chooses the least role that sees its CSAT report (PRODUCT_ADMIN by default); a member below it, or a minimum not yet read, gets no entry.
  it.each([
    ['AGENT', 'AGENT', true],
    ['SUPERVISOR', 'AGENT', false],
    ['SUPERVISOR', 'SUPERVISOR', true],
    ['AGENT', 'SUPERVISOR', true],
    ['PRODUCT_ADMIN', 'SUPERVISOR', false],
    [undefined, 'SUPERVISOR', false],
  ] as const)('give «Informe de satisfacción» with minimum %s to a %s: %s', (minimum, role, shown) => {
    const ids = entitledEntries(me({ memberships: [{ productId: P1, role }] }), P1, { satisfactionReportMinimumRole: minimum }).product.map((item) => item.id);
    expect(ids.includes('satisfactionReport')).toBe(shown);
  });

  it('give «Informe de satisfacción» to the PRODUCT_ADMIN whatever the minimum, and never to who has no role in the product', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1).product.map((item) => item.id)).toContain('satisfactionReport');
    expect(entitledEntries(me({ platformAdmin: true, memberships: [] }), P1, { satisfactionReportMinimumRole: 'AGENT' }).product).toEqual([]);
  });

  it('give the platform entries to the platform admin, whatever the product', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform.map((item) => item.id)).toEqual(['products', 'agents', 'apiKeys', 'identityProviders', 'mailboxes', 'zendeskImport', 'search']);
  });

  it('point each entry at the page that has it: the address is kebab-case, the id is not', () => {
    const entries = entitledEntries(me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1);
    expect(entries.platform.map((item) => item.to)).toEqual(['/platform/products', '/platform/agents', '/platform/api-keys', '/platform/identity-providers', '/platform/mailboxes', '/platform/import/zendesk', '/platform/search']);
    expect(entries.product.map((item) => item.to)).toEqual(['/product/teams', '/product/statuses', '/product/workflow', '/product/topics', '/product/sla', '/product/satisfaction-survey', '/product/satisfaction-report', '/product/identity', '/product/replies', '/product/automations', '/product/quick-replies', '/product/team-quick-replies', '/product/my-quick-replies', '/product/mailbox', '/product/slack']);
  });

  // ADR-0079 §1: the Zendesk import belongs to the organization, in single and hosted mode alike, and only its administrator (TENANT_ADMIN) runs it.
  it('give «Importar desde Zendesk» to the administrator of the organization only, with or without an installation page', () => {
    const entry = { id: 'zendeskImport', labelKey: 'shell.platform.zendeskImport', to: '/platform/import/zendesk' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('zendeskImport');
  });

  // ADR-0082 §2: the ticket search engine is the organization's choice, in single and hosted mode alike, made by its administrator (TENANT_ADMIN).
  it('give «Búsqueda de tickets» to the administrator of the organization only, with or without an installation page', () => {
    const entry = { id: 'search', labelKey: 'shell.platform.search', to: '/platform/search' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('search');
    expect(navigation(me({ platformAdmin: true }), P1).platform?.map((item) => item.id)).toContain('search');
  });

  it('give the directory to anyone with a role in some product, and to the platform admin without one, and to nobody else', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P2, role: 'AGENT' }] }), P1).directory.map((item) => item.id)).toEqual(['companies', 'contacts']);
    expect(entitledEntries(me({ platformAdmin: true, memberships: [] }), P1).directory.map((item) => item.id)).toEqual(['companies']);
    expect(entitledEntries(me({ memberships: [] }), P1).directory).toEqual([]);
  });

  // ADR-0057 §2: contacts are seen only through a role in a product that knows them; the platform mark alone gives none, so its admin without a role has no entry for them.
  it('give the contacts to anyone with a role in some product, whatever the product in use, and not to the platform admin without one', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P2, role: 'AGENT' }] }), P1).directory.at(-1)).toEqual({ id: 'contacts', labelKey: 'shell.directory.contacts', to: '/contacts' });
    expect(entitledEntries(me({ platformAdmin: true, memberships: [] }), P1).directory.map((item) => item.id)).not.toContain('contacts');
  });

  it('give the «Instalación» page to the organization admin of a self-hosted installation only (ADR-0052 §5)', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform.find((item) => item.id === 'installation')).toEqual({
      id: 'installation',
      labelKey: 'shell.platform.installation',
      to: '/platform/installation',
      // One level of pages under it, each at its own address: the diagnosis, Slack and Gmail.
      children: [
        { id: 'installation-general', labelKey: 'shell.platform.installationPages.general', to: '/platform/installation' },
        { id: 'installation-slack', labelKey: 'shell.platform.installationPages.slack', to: '/platform/installation/slack' },
        { id: 'installation-gmail', labelKey: 'shell.platform.installationPages.gmail', to: '/platform/installation/gmail' },
      ],
    });
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform.map((item) => item.id)).not.toContain('installation');
    expect(entitledEntries(me(), P1, { installation: true }).platform).toEqual([]);
    expect(navigation(me({ platformAdmin: true }), P1, undefined, { installation: true }).platform?.map((item) => item.id)).toContain('installation');
  });

  // ADR-0072 §5: «Retención de datos» of a self-hosted installation, saved by the organization admin and read by the admin of any product.
  it('give the «Retención de datos» page to the organization admin and to a product admin of any product, on a self-hosted installation only', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform.at(-1)).toEqual({ id: 'retention', labelKey: 'shell.platform.retention', to: '/platform/retention' });
    const productAdmin = me({ memberships: [{ productId: P2, role: 'PRODUCT_ADMIN' }] });
    expect(entitledEntries(productAdmin, P1, { installation: true }).platform.map((item) => item.id)).toEqual(['retention']);
    expect(entitledEntries(productAdmin, P1).platform).toEqual([]);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1, { installation: true }).platform).toEqual([]);
    expect(navigation(productAdmin, P1, undefined, { installation: true }).platform?.map((item) => item.id)).toEqual(['retention']);
  });

  it('do not mistake a supervisor for an admin', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1).product.map((item) => item.id)).toEqual(['sla', 'teamQuickReplies', 'myQuickReplies']); // the SLA to read, not to configure
  });
});

describe('the navigation by role', () => {
  const everything = me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });

  it('shows the screens that exist to who is entitled to them, the products of the organization first', () => {
    const nav = navigation(everything, P1);
    expect(nav.product?.map((item) => item.id)).toEqual(['teams', 'statuses', 'workflow', 'topics', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'identity', 'replies', 'automations', 'quickReplies', 'teamQuickReplies', 'myQuickReplies', 'mailbox', 'slack']);
    expect(nav.directory?.map((item) => item.id)).toEqual(['companies', 'contacts']);
    expect(nav.platform?.map((item) => item.id)).toEqual(['products', 'agents', 'apiKeys', 'identityProviders', 'mailboxes', 'zendeskImport', 'search']);
    expect(nav.platform?.find((item) => item.id === 'products')?.to).toBe('/platform/products');
    expect(nav.platform?.find((item) => item.id === 'identityProviders')?.to).toBe('/platform/identity-providers');
  });

  it('shows a member who does not administer the product its SLA and their quick replies, and no Product section to who is not a member', () => {
    expect(navigation(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1).product?.map((item) => item.id)).toEqual(['sla', 'teamQuickReplies', 'myQuickReplies']);
    expect(navigation(me({ platformAdmin: true, memberships: [] }), P1).product).toBeNull();
  });

  it('shows an entry once its screen exists, and only to those entitled to it', () => {
    const built = new Set(['teams', 'agents', 'companies']);
    const nav = navigation(everything, P1, built);
    expect(nav.product?.map((item) => item.id)).toEqual(['teams']);
    expect(nav.platform?.map((item) => item.id)).toEqual(['agents']);
    expect(nav.directory?.map((item) => item.id)).toEqual(['companies']);
    expect(navigation(me(), P1, built)).toEqual({ product: null, platform: null, directory: [{ id: 'companies', labelKey: 'shell.directory.companies', to: '/companies' }] });
    expect(navigation(me({ memberships: [] }), P1, built)).toEqual({ product: null, platform: null, directory: null });
  });
});

describe('the product in use', () => {
  const products = [
    { id: P1, name: 'iBuilder', prefix: 'IBU' },
    { id: P2, name: 'Alfa', prefix: 'ALF' },
  ];

  it('is the one the agent chose last, when they still have it', () => {
    expect(pickProduct(products, P2)).toBe(P2);
  });

  it('is the first one when the choice is gone or there is none, and none when there are no products', () => {
    expect(pickProduct(products, 'gone')).toBe(P1);
    expect(pickProduct(products, undefined)).toBe(P1);
    expect(pickProduct([], P1)).toBeUndefined();
  });

  it('is found by name or prefix, ignoring case and accents', () => {
    const catalog = [...products, { id: 'p3', name: 'Facturación', prefix: 'FAC' }];
    expect(searchProducts(catalog, 'ibu').map((p) => p.id)).toEqual([P1]);
    expect(searchProducts(catalog, 'FACTURACION').map((p) => p.id)).toEqual(['p3']);
    expect(searchProducts(catalog, '  ').map((p) => p.id)).toEqual([P1, P2, 'p3']);
    expect(searchProducts(catalog, 'zzz')).toEqual([]);
  });
});

// DESIGN.md, Target layout: the product's configuration is read in three groups, told apart by their words.
describe('the groups of the product configuration', () => {
  const admin = me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });

  it('split the entries of the admin into Personas, Tickets and Canales, in that order', () => {
    const groups = groupProductEntries(navigation(admin, P1).product ?? []);
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ['people', ['teams', 'identity']],
      ['tickets', ['statuses', 'workflow', 'topics', 'sla', 'automations', 'satisfactionSurvey', 'satisfactionReport']],
      ['channels', ['replies', 'quickReplies', 'teamQuickReplies', 'myQuickReplies', 'mailbox', 'slack']],
    ]);
  });

  it('leave out a group with no entry for this agent: a member has the SLA and their quick replies, and no Personas group', () => {
    expect(groupProductEntries(navigation(me(), P1).product ?? []).map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([['tickets', ['sla']], ['channels', ['teamQuickReplies', 'myQuickReplies']]]);
    expect(groupProductEntries([])).toEqual([]);
  });

  it('place every product entry a role may get in exactly one group, so the rail never loses a screen', () => {
    const grouped = PRODUCT_GROUPS.flatMap((group) => [...group.entries]);
    expect([...grouped].sort()).toEqual(entitledEntries(admin, P1).product.map((item) => item.id).sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it('know the group that holds a page: its own address or one below it', () => {
    const items = [{ id: 'sla', labelKey: 'shell.product.sla', to: '/product/sla' }];
    expect(holdsPath(items, '/product/sla')).toBe(true);
    expect(holdsPath(items, '/product/sla/policies')).toBe(true);
    expect(holdsPath(items, '/product/slack')).toBe(false);
    expect(holdsPath(items, '/inbox')).toBe(false);
  });
});

// DESIGN.md, Target layout (2026-10-29): one rail entry per section, each with its ordered sub-pages; who sees a sub-page is decided by `entitledEntries`, unchanged.
describe('the sections of the navigation', () => {
  const productAdmin = me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });
  const everything = me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });
  const outline = (sections: readonly NavSection[] | null): Array<[string, string[]]> | null => sections?.map((section) => [section.id, section.pages.map((page) => page.id)]) ?? null;

  it('split the product configuration of its admin into Equipos, Identidad de clientes, Tickets, Respuestas, Canales and Satisfacción, each with its pages in order', () => {
    expect(outline(navigationSections(productAdmin, P1).product)).toEqual([
      ['teams', ['teams']],
      ['identity', ['identity']],
      ['tickets', ['statuses', 'workflow', 'topics', 'sla', 'automations']],
      ['replies', ['replies', 'quickReplies', 'teamQuickReplies', 'myQuickReplies']],
      ['channels', ['mailbox', 'slack']],
      ['satisfaction', ['satisfactionSurvey', 'satisfactionReport']],
    ]);
  });

  it('name each section in words, and lead its rail entry to its first page', () => {
    const product = navigationSections(productAdmin, P1).product ?? [];
    expect(product.map((section) => section.labelKey)).toEqual(['shell.product.teams', 'shell.product.identity', 'shell.product.sections.tickets', 'shell.product.sections.replies', 'shell.product.sections.channels', 'shell.product.sections.satisfaction']);
    expect(product.map((section) => section.to)).toEqual(['/product/teams', '/product/identity', '/product/statuses', '/product/replies', '/product/mailbox', '/product/satisfaction-survey']);
  });

  it('give a member who does not administer the product only the pages they are entitled to, and lead each entry to the first of them', () => {
    const supervisor = me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] });
    const sections = navigationSections(supervisor, P1, undefined, { satisfactionReportMinimumRole: 'SUPERVISOR' }).product;
    expect(outline(sections)).toEqual([
      ['tickets', ['sla']],
      ['replies', ['teamQuickReplies', 'myQuickReplies']],
      ['satisfaction', ['satisfactionReport']],
    ]);
    expect(sections?.map((section) => section.to)).toEqual(['/product/sla', '/product/team-quick-replies', '/product/satisfaction-report']);
    expect(outline(navigationSections(me(), P1).product)).toEqual([['tickets', ['sla']], ['replies', ['teamQuickReplies', 'myQuickReplies']]]);
  });

  it('show no product section to who has no role in the product', () => {
    expect(navigationSections(me({ platformAdmin: true, memberships: [] }), P1).product).toBeNull();
  });

  it('split the organization into Productos, Agentes, Acceso, Integraciones, Migración and Retención de datos on a self-hosted installation', () => {
    const platform = navigationSections(everything, P1, undefined, { installation: true }).platform;
    expect(outline(platform)).toEqual([
      ['products', ['products']],
      ['agents', ['agents']],
      ['access', ['identityProviders', 'apiKeys']],
      ['integrations', ['installation-general', 'mailboxes', 'installation-slack', 'installation-gmail']],
      ['migration', ['zendeskImport']],
      ['retention', ['retention']],
    ]);
    expect(platform?.map((section) => section.labelKey)).toEqual(['shell.platform.products', 'shell.platform.agents', 'shell.platform.sections.access', 'shell.platform.sections.integrations', 'shell.platform.sections.migration', 'shell.platform.retention']);
    expect(platform?.map((section) => section.to)).toEqual(['/platform/products', '/platform/agents', '/platform/identity-providers', '/platform/installation', '/platform/import/zendesk', '/platform/retention']);
  });

  it('leave only the mailboxes under Integraciones when the installation has no page of its own (hosted mode)', () => {
    const integrations = navigationSections(everything, P1).platform?.find((section) => section.id === 'integrations');
    expect(integrations?.pages.map((page) => page.id)).toEqual(['mailboxes']);
    expect(integrations?.to).toBe('/platform/mailboxes');
    expect(navigationSections(everything, P1).platform?.map((section) => section.id)).toEqual(['products', 'agents', 'access', 'integrations', 'migration']);
  });

  it('give a product admin of a self-hosted installation the retention section only, and nothing of the organization in hosted mode', () => {
    const otherAdmin = me({ memberships: [{ productId: P2, role: 'PRODUCT_ADMIN' }] });
    expect(outline(navigationSections(otherAdmin, P1, undefined, { installation: true }).platform)).toEqual([['retention', ['retention']]]);
    expect(navigationSections(otherAdmin, P1).platform).toBeNull();
  });

  it('move «Búsqueda de tickets» to the work views, for the administrator of the organization only, at its own address', () => {
    expect(navigationSections(everything, P1).work).toEqual([{ id: 'search', labelKey: 'shell.work.search', to: '/platform/search' }]);
    expect(navigationSections(everything, P1, undefined, { installation: true }).platform?.flatMap((section) => section.pages.map((page) => page.id))).not.toContain('search');
    expect(navigationSections(productAdmin, P1).work).toBeNull();
  });

  it('keep the directory as it is', () => {
    expect(navigationSections(everything, P1).directory).toEqual(navigation(everything, P1).directory);
  });

  it('show a page once its screen exists, and drop a section left with none', () => {
    const nav = navigationSections(everything, P1, new Set(['workflow', 'topics', 'apiKeys', 'companies']));
    expect(outline(nav.product)).toEqual([['tickets', ['workflow', 'topics']]]);
    expect(nav.product?.[0]?.to).toBe('/product/workflow');
    expect(outline(nav.platform)).toEqual([['access', ['apiKeys']]]);
    expect(nav.work).toBeNull();
    expect(navigationSections(me({ memberships: [] }), P1, new Set())).toEqual({ work: null, product: null, platform: null, directory: null });
  });

  it('place every page a role may get in exactly one section, so the rail never loses a screen', () => {
    const entitled = entitledEntries(everything, P1, { installation: true });
    const placed = [...SECTIONS.product, ...SECTIONS.platform].flatMap((section) => [...section.entries]);
    expect([...placed, 'search'].sort()).toEqual([...entitled.product, ...entitled.platform].map((item) => item.id).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });
});

describe('the page and the section an address is on', () => {
  const sections = navigationSections(me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, undefined, { installation: true });
  const integrations = sections.platform?.find((section) => section.id === 'integrations');

  it('is the page whose address is the longest that holds it, so the general installation page does not hold Slack or Gmail', () => {
    expect(currentPage(integrations?.pages ?? [], '/platform/installation')?.id).toBe('installation-general');
    expect(currentPage(integrations?.pages ?? [], '/platform/installation/slack')?.id).toBe('installation-slack');
    expect(currentPage(integrations?.pages ?? [], '/platform/installation/gmail/')?.id).toBe('installation-gmail');
    expect(currentPage(integrations?.pages ?? [], '/platform/agents')).toBeUndefined();
  });

  it('is the section holding that page, whatever the query, and none outside the sections', () => {
    expect(currentSection(sections.product ?? [], '/product/topics?tab=archived')?.id).toBe('tickets');
    expect(currentSection(sections.product ?? [], '/product/slack')?.id).toBe('channels');
    expect(currentSection(sections.product ?? [], '/product/sla')?.id).toBe('tickets');
    expect(currentSection(sections.platform ?? [], '/platform/import/zendesk')?.id).toBe('migration');
    expect(currentSection([...(sections.product ?? []), ...(sections.platform ?? [])], '/inbox')).toBeUndefined();
  });
});
