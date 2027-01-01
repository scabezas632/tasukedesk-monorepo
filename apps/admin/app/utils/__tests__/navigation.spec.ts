import { describe, expect, it } from 'vitest';
import { currentPage, currentSection, dojoEntries, entitledEntries, holdsPath, navigationSections, onlyPrivacy, pickProduct, searchProducts, SECTIONS, sharedSections, sharedWith, VIEWS, worksInProduct } from '../navigation';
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
        { id: 'quickReplies', labelKey: 'shell.product.quickReplies', to: '/product/quick-replies' },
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
    expect(entitledEntries(admin, P1).product.map((item) => item.id)).toEqual(['sla', 'quickReplies']);
    expect(entitledEntries(me({ memberships: [{ productId: P2, role: 'AGENT' }] }), P1).product).toEqual([]);
    expect(entitledEntries(admin, P2).product.map((item) => item.id)).toEqual(['teams', 'statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'satisfactionSurvey', 'satisfactionReport', 'dashboards', 'timeInStatus', 'identity', 'replies', 'automations', 'quickReplies', 'mailbox', 'slack', 'linear', 'brand', 'publicPages', 'widget']);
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

  // ADR-0114: the product chooses the least role that sees the time in status report (PRODUCT_ADMIN by default), apart from the CSAT one.
  it.each([
    ['AGENT', 'AGENT', true],
    ['SUPERVISOR', 'AGENT', false],
    ['SUPERVISOR', 'SUPERVISOR', true],
    ['PRODUCT_ADMIN', 'SUPERVISOR', false],
    [undefined, 'AGENT', false],
  ] as const)('give «Tiempo en estado» with minimum %s to a %s: %s', (minimum, role, shown) => {
    const ids = entitledEntries(me({ memberships: [{ productId: P1, role }] }), P1, { timeInStatusMinimumRole: minimum }).product.map((item) => item.id);
    expect(ids.includes('timeInStatus')).toBe(shown);
  });

  // ADR-0192 §4: a supervisor builds them; for a role below, the entry is there only when the product has one for it.
  it.each([
    ['PRODUCT_ADMIN', undefined, true],
    ['SUPERVISOR', undefined, true],
    ['SUPERVISOR', false, true],
    ['AGENT', undefined, false],
    ['AGENT', false, false],
    ['AGENT', true, true],
    ['VIEWER', true, true],
  ] as const)('give «Tableros» to a %s who has some to read (%s): %s', (role, dashboards, shown) => {
    const ids = entitledEntries(me({ memberships: [{ productId: P1, role }] }), P1, { dashboards }).product.map((item) => item.id);
    expect(ids.includes('dashboards')).toBe(shown);
  });

  it('keep the two reports apart: the minimum of one never opens the other', () => {
    const agent = me({ memberships: [{ productId: P1, role: 'AGENT' }] });
    expect(entitledEntries(agent, P1, { satisfactionReportMinimumRole: 'AGENT' }).product.map((item) => item.id)).toEqual(['sla', 'satisfactionReport', 'quickReplies']);
    expect(entitledEntries(agent, P1, { timeInStatusMinimumRole: 'AGENT' }).product.map((item) => item.id)).toEqual(['sla', 'timeInStatus', 'quickReplies']);
  });

  it('give the platform entries to the platform admin, whatever the product', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform.map((item) => item.id)).toEqual(['products', 'productGroups', 'organizationBrand', 'organizationPublicPages', 'widgetAppearance', 'organizationFields', 'agents', 'apiKeys', 'personalAccessTokens', 'identityProviders', 'mailboxes', 'zendeskImport', 'search', 'aiAssistants', 'linearConnection']);
  });

  it('keep «Tokens de acceso personal» for the platform admin: a product admin, an agent and an agent with no role do not see it', () => {
    const productAdmin = me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });
    for (const agent of [productAdmin, me({ memberships: [{ productId: P1, role: 'AGENT' }] }), me({ memberships: [] })]) {
      expect(entitledEntries(agent, P1).platform.map((item) => item.id)).not.toContain('personalAccessTokens');
      expect(JSON.stringify(navigationSections(agent, P1, undefined, { installation: true }).platform)).not.toContain('personalAccessTokens');
    }
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform.find((item) => item.id === 'personalAccessTokens')).toMatchObject({ labelKey: 'shell.platform.personalAccessTokens', to: '/platform/personal-access-tokens' });
  });

  it('point each entry at the page that has it: the address is kebab-case, the id is not', () => {
    const entries = entitledEntries(me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1);
    expect(entries.platform.map((item) => item.to)).toEqual(['/platform/products', '/platform/product-groups', '/platform/brand', '/platform/public-pages', '/platform/widget-appearance', '/platform/organization-fields', '/platform/agents', '/platform/api-keys', '/platform/personal-access-tokens', '/platform/identity-providers', '/platform/mailboxes', '/platform/import/zendesk', '/platform/search', '/platform/ai-assistants', '/platform/linear']);
    expect(entries.product.map((item) => item.to)).toEqual(['/product/teams', '/product/statuses', '/product/workflow', '/product/topics', '/product/form', '/product/tags', '/product/sla', '/product/satisfaction-survey', '/product/satisfaction-report', '/product/dashboards', '/product/time-in-status', '/product/identity', '/product/replies', '/product/automations', '/product/quick-replies', '/product/mailbox', '/product/slack', '/product/linear', '/product/brand', '/product/public-pages', '/product/widget']);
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
  });

  // ADR-0103 §6: the AI assistants are the organization's choice, in single and hosted mode alike (Claude needs no Slack), made by its administrator (TENANT_ADMIN).
  it('give «Asistentes de IA» to the administrator of the organization only, with or without an installation page', () => {
    const entry = { id: 'aiAssistants', labelKey: 'shell.platform.aiAssistants', to: '/platform/ai-assistants' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('aiAssistants');
  });

  // ADR-0124 §1: the Linear connection belongs to the organization (its administrator, TENANT_ADMIN, in both install modes); each product's link is its PRODUCT_ADMIN's.
  it('give the organization\'s «Linear» to its administrator only', () => {
    const entry = { id: 'linearConnection', labelKey: 'shell.platform.linearConnection', to: '/platform/linear' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('linearConnection');
  });

  // ADR-0124 §1: a product's Linear link is configuration of the product, so its PRODUCT_ADMIN's, next to Slack under «Canales».
  it('give the product\'s «Linear» to the product administrator only', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1).product).toContainEqual({ id: 'linear', labelKey: 'shell.product.linear', to: '/product/linear' });
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1).product.map((item) => item.id)).not.toContain('linear');
    expect(entitledEntries(me({ platformAdmin: true }), P1).product.map((item) => item.id)).not.toContain('linear');
  });

  // ADR-0107 §22: the organization's widget appearance, inherited by every product, is its administrator's (TENANT_ADMIN), in single and hosted mode alike.
  it('give «Apariencia del widget» to the administrator of the organization only, under Productos, with or without an installation page', () => {
    const entry = { id: 'widgetAppearance', labelKey: 'shell.platform.widgetAppearance', to: '/platform/widget-appearance' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('widgetAppearance');
    const products = navigationSections(me({ platformAdmin: true }), P1).platform?.find((section) => section.id === 'products');
    expect(products?.pages.map((page) => page.id)).toEqual(['products', 'productGroups', 'widgetAppearance', 'organizationFields']);
    expect(products?.to).toBe('/platform/products');
  });

  // ADR-0120 §6, §12: the custom fields of the organization are its administrator's (TENANT_ADMIN); a product administrator adopts them from «Formulario».
  it('give «Campos de la organización» to the administrator of the organization only, under Productos', () => {
    const entry = { id: 'organizationFields', labelKey: 'shell.platform.organizationFields', to: '/platform/organization-fields' };
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual(entry);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('organizationFields');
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
  });

  // ADR-0191 §2: a permission of its own. Who administers the organization gives it, and does not have it for that.
  it('give «Privacidad» only to who attends the personal data requests', () => {
    const privacy = { id: 'privacy', labelKey: 'shell.platform.privacy', to: '/platform/privacy' };
    expect(entitledEntries(me({ privacyOfficer: true }), P1).platform).toEqual([privacy]);
    expect(entitledEntries(me({ privacyOfficer: true, platformAdmin: true }), P1, { installation: true }).platform.at(-1)).toEqual(privacy);
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform.map((item) => item.id)).not.toContain('privacy');
    expect(navigationSections(me({ privacyOfficer: true, memberships: [] }), undefined).platform).toEqual([{ id: 'privacy', labelKey: 'shell.platform.privacy', to: '/platform/privacy', pages: [privacy] }]);
  });

  // ADR-0192 §8: the dashboards of several products are of whoever works in those products, and administering the organization gives none.
  it.each([
    ['who supervises two products', { memberships: [{ productId: P1, role: 'SUPERVISOR' }, { productId: P2, role: 'PRODUCT_ADMIN' }] }, undefined, true],
    ['who supervises one', { memberships: [{ productId: P1, role: 'SUPERVISOR' }, { productId: P2, role: 'AGENT' }] }, undefined, false],
    ['who has one to read', { memberships: [{ productId: P1, role: 'VIEWER' }, { productId: P2, role: 'AGENT' }] }, true, true],
    ['who has none to read', { memberships: [{ productId: P1, role: 'VIEWER' }, { productId: P2, role: 'AGENT' }] }, false, false],
    ['who only administers the organization', { platformAdmin: true, memberships: [] }, undefined, false],
  ] as const)('give the «Informes» of the organization to %s: %s', (_who, agent, organizationReports, shown) => {
    const { platform } = entitledEntries(me(agent as unknown as Partial<AgentMe>), P1, { organizationReports });
    expect(platform.filter(({ id }) => id === 'organizationReports')).toEqual(shown ? [{ id: 'organizationReports', labelKey: 'shell.platform.organizationReports', to: '/platform/reports' }] : []);
  });

  it('give who is no administrator of the organization a section of its own there, with nothing else', () => {
    const supervisor = me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }, { productId: P2, role: 'SUPERVISOR' }] });
    expect(navigationSections(supervisor, P1).platform?.map(({ id, to }) => [id, to])).toEqual([['organizationReports', '/platform/reports']]);
  });

  it('leave the queue of tickets out for who only attends the personal data requests', () => {
    expect(onlyPrivacy(me({ privacyOfficer: true, memberships: [] }))).toBe(true);
    for (const other of [{ memberships: [] }, { privacyOfficer: true, platformAdmin: true, memberships: [] }, { privacyOfficer: true, memberships: [{ productId: P1, role: 'VIEWER' }] }]) expect(onlyPrivacy(me(other as Partial<AgentMe>))).toBe(false);
  });

  // ADR-0072 §5: «Retención de datos» of a self-hosted installation, saved by the organization admin and read by the admin of any product.
  it('give the «Retención de datos» page to the organization admin and to a product admin of any product, on a self-hosted installation only', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1, { installation: true }).platform.at(-1)).toEqual({ id: 'retention', labelKey: 'shell.platform.retention', to: '/platform/retention' });
    const productAdmin = me({ memberships: [{ productId: P2, role: 'PRODUCT_ADMIN' }] });
    expect(entitledEntries(productAdmin, P1, { installation: true }).platform.map((item) => item.id)).toEqual(['retention']);
    expect(entitledEntries(productAdmin, P1).platform).toEqual([]);
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1, { installation: true }).platform).toEqual([]);
  });

  it('do not mistake a supervisor for an admin', () => {
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] }), P1).product.map((item) => item.id)).toEqual(['sla', 'dashboards', 'quickReplies']); // the SLA to read, not to configure
  });

  // ADR-0121 §3, §5: the viewer reads the product's configuration and uses no quick replies; the CSAT report only when its minimum is VIEWER, and never the time in status report.
  it('give a viewer the SLA to read and no quick replies, the CSAT report only with the minimum VIEWER, and keep the directory', () => {
    const viewer = me({ memberships: [{ productId: P1, role: 'VIEWER' }] });
    expect(entitledEntries(viewer, P1).product.map((item) => item.id)).toEqual(['sla']);
    expect(entitledEntries(viewer, P1, { satisfactionReportMinimumRole: 'AGENT', timeInStatusMinimumRole: 'AGENT' }).product.map((item) => item.id)).toEqual(['sla']);
    expect(entitledEntries(viewer, P1, { satisfactionReportMinimumRole: 'VIEWER' }).product.map((item) => item.id)).toEqual(['sla', 'satisfactionReport']);
    expect(entitledEntries(viewer, P1).directory.map((item) => item.id)).toEqual(['companies', 'contacts']);
  });
});

// ADR-0121 §5: who works the tickets of a product (at least AGENT); a viewer reads them without row or bulk actions.
describe('who works the tickets of a product', () => {
  it.each([
    ['VIEWER', false],
    ['AGENT', true],
    ['SUPERVISOR', true],
    ['PRODUCT_ADMIN', true],
  ] as const)('a %s: %s', (role, works) => {
    expect(worksInProduct(me({ memberships: [{ productId: P1, role }] }), P1)).toBe(works);
  });

  it('is nobody without a role in the product, nor without a product, the organization admin included', () => {
    expect(worksInProduct(me({ memberships: [{ productId: P2, role: 'PRODUCT_ADMIN' }] }), P1)).toBe(false);
    expect(worksInProduct(me({ platformAdmin: true, memberships: [] }), P1)).toBe(false);
    expect(worksInProduct(me(), undefined)).toBe(false);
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

describe('the page an entry holds', () => {
  it('is its own address or one below it', () => {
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

  it('split the product configuration of its admin into Equipos, Identidad de clientes, Marca, Tickets, Respuestas, Canales, Satisfacción and Informes, each with its pages in order', () => {
    expect(outline(navigationSections(productAdmin, P1).product)).toEqual([
      ['teams', ['teams']],
      ['identity', ['identity']],
      ['brand', ['brand', 'publicPages']],
      ['tickets', ['statuses', 'workflow', 'topics', 'form', 'tags', 'sla', 'automations']],
      ['replies', ['replies', 'quickReplies']],
      ['channels', ['mailbox', 'slack', 'linear', 'widget']],
      ['satisfaction', ['satisfactionSurvey', 'satisfactionReport']],
      ['reports', ['dashboards', 'timeInStatus']],
    ]);
  });

  it('name each section in words, and lead its rail entry to its first page', () => {
    const product = navigationSections(productAdmin, P1).product ?? [];
    expect(product.map((section) => section.labelKey)).toEqual(['shell.product.teams', 'shell.product.identity', 'shell.product.brand', 'shell.product.sections.tickets', 'shell.product.sections.replies', 'shell.product.sections.channels', 'shell.product.sections.satisfaction', 'shell.product.sections.reports']);
    expect(product.map((section) => section.to)).toEqual(['/product/teams', '/product/identity', '/product/brand', '/product/statuses', '/product/replies', '/product/mailbox', '/product/satisfaction-survey', '/product/dashboards']);
  });

  it('give a member who does not administer the product only the pages they are entitled to, and lead each entry to the first of them', () => {
    const supervisor = me({ memberships: [{ productId: P1, role: 'SUPERVISOR' }] });
    const sections = navigationSections(supervisor, P1, undefined, { satisfactionReportMinimumRole: 'SUPERVISOR' }).product;
    expect(outline(sections)).toEqual([
      ['tickets', ['sla']],
      ['replies', ['quickReplies']],
      ['satisfaction', ['satisfactionReport']],
      ['reports', ['dashboards']],
    ]);
    expect(sections?.map((section) => section.to)).toEqual(['/product/sla', '/product/quick-replies', '/product/satisfaction-report', '/product/dashboards']);
    expect(outline(navigationSections(me(), P1).product)).toEqual([['tickets', ['sla']], ['replies', ['quickReplies']]]);
  });

  // ADR-0116: the product groups of the organization are its administrator's (TENANT_ADMIN), a page of Productos.
  it('give «Grupos» to the administrator of the organization only, under Productos', () => {
    expect(entitledEntries(me({ platformAdmin: true }), P1).platform).toContainEqual({ id: 'productGroups', labelKey: 'shell.platform.productGroups', to: '/platform/product-groups' });
    expect(entitledEntries(me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1, { installation: true }).platform.map((item) => item.id)).not.toContain('productGroups');
  });

  it('show no product section to who has no role in the product', () => {
    expect(navigationSections(me({ platformAdmin: true, memberships: [] }), P1).product).toBeNull();
  });

  it('split the organization into Productos, Marca, Agentes, Acceso, Integraciones, Migración and Retención de datos on a self-hosted installation', () => {
    const platform = navigationSections(everything, P1, undefined, { installation: true }).platform;
    expect(outline(platform)).toEqual([
      ['products', ['products', 'productGroups', 'widgetAppearance', 'organizationFields']],
      ['organizationBrand', ['organizationBrand', 'organizationPublicPages']],
      ['agents', ['agents']],
      ['access', ['identityProviders', 'apiKeys', 'personalAccessTokens']],
      ['integrations', ['installation-general', 'mailboxes', 'aiAssistants', 'linearConnection', 'installation-slack', 'installation-gmail']],
      ['migration', ['zendeskImport']],
      ['retention', ['retention']],
    ]);
    expect(platform?.map((section) => section.labelKey)).toEqual(['shell.platform.products', 'shell.platform.organizationBrand', 'shell.platform.agents', 'shell.platform.sections.access', 'shell.platform.sections.integrations', 'shell.platform.sections.migration', 'shell.platform.retention']);
    expect(platform?.map((section) => section.to)).toEqual(['/platform/products', '/platform/brand', '/platform/agents', '/platform/identity-providers', '/platform/installation', '/platform/import/zendesk', '/platform/retention']);
  });

  it('leave only the mailboxes under Integraciones when the installation has no page of its own (hosted mode)', () => {
    const integrations = navigationSections(everything, P1).platform?.find((section) => section.id === 'integrations');
    expect(integrations?.pages.map((page) => page.id)).toEqual(['mailboxes', 'aiAssistants', 'linearConnection']);
    expect(integrations?.to).toBe('/platform/mailboxes');
    expect(navigationSections(everything, P1).platform?.map((section) => section.id)).toEqual(['products', 'organizationBrand', 'agents', 'access', 'integrations', 'migration']);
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
    expect(navigationSections(everything, P1).directory).toEqual(entitledEntries(everything, P1).directory);
    expect(navigationSections(me({ memberships: [] }), P1).directory).toBeNull();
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
    const entitled = entitledEntries({ ...everything, privacyOfficer: true }, P1, { installation: true, organizationReports: true });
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

  it('keeps «Asistentes de IA» current on the page of each of its clients', () => {
    expect(currentPage(integrations?.pages ?? [], '/platform/ai-assistants')?.id).toBe('aiAssistants');
    expect(currentPage(integrations?.pages ?? [], '/platform/ai-assistants/slackbot')?.id).toBe('aiAssistants');
  });

  it('is the section holding that page, whatever the query, and none outside the sections', () => {
    expect(currentSection(sections.product ?? [], '/product/topics?tab=archived')?.id).toBe('tickets');
    expect(currentSection(sections.product ?? [], '/product/slack')?.id).toBe('channels');
    expect(currentSection(sections.product ?? [], '/product/sla')?.id).toBe('tickets');
    expect(currentSection(sections.platform ?? [], '/platform/import/zendesk')?.id).toBe('migration');
    expect(currentSection([...(sections.product ?? []), ...(sections.platform ?? [])], '/inbox')).toBeUndefined();
  });
});

// ADR-0170 §4, §5, §8, §9: the courses and how the articles do are for who publishes them, and what is decided for a product, its administrator's; everybody in Dojo has the articles.
describe('the menu of Dojo', () => {
  it.each([
    ['READER', ['articles']],
    ['AUTHOR', ['articles']],
    ['EDITOR', ['articles', 'courses', 'paths', 'indicators']],
    ['ADMIN', ['articles', 'courses', 'paths', 'indicators', 'settings']],
    [undefined, ['articles']],
  ] as const)('of a person with the access %s', (access, ids) => {
    expect(dojoEntries(access).map((entry) => entry.id)).toEqual(ids);
  });

  it('has one page for each address: the settings are not under the articles, an article is', () => {
    const entries = dojoEntries('ADMIN');
    expect(currentPage(entries, '/dojo')?.id).toBe('articles');
    expect(currentPage(entries, '/dojo/articles/1')?.id).toBe('articles');
    expect(currentPage(entries, '/dojo/courses/new')?.id).toBe('courses');
    expect(currentPage(entries, '/dojo/paths/new')?.id).toBe('paths');
    expect(currentPage(entries, '/dojo/indicators')?.id).toBe('indicators');
    expect(currentPage(entries, '/dojo/settings')?.id).toBe('settings');
  });
});

// ADR-0170 §8, ADR-0173 §9: the configuration that another application uses too is in its menu as well, for who already had it in Desk.
describe('what the other menus share with the one of Desk', () => {
  const everything = me({ platformAdmin: true, memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] });
  const nothing = { work: null, product: null, platform: null, directory: null };
  const outline = (sections: readonly NavSection[] | null): Array<[string, string[]]> | null => sections?.map((section) => [section.id, section.pages.map((page) => page.id)]) ?? null;
  const sectionsIn = (application: 'dojo' | 'shirase'): NavSection[] => {
    const { product, platform } = sharedSections(application, everything, P1);
    return [...(product ?? []), ...(platform ?? [])];
  };

  it('in Dojo is the topics, the brand and the identity of the product, and the products, the brand, the people and the access of the organization, and nothing of the tickets', () => {
    const { product, platform, ...rest } = sharedSections('dojo', everything, P1);
    expect(outline(product)).toEqual([['topics', ['topics']], ['brand', ['brand']], ['identity', ['identity']]]);
    expect(outline(platform)).toEqual([['products', ['products', 'productGroups']], ['organizationBrand', ['organizationBrand']], ['agents', ['agents']], ['access', ['identityProviders', 'personalAccessTokens']]]);
    expect(rest).toEqual({ work: null, directory: null });
  });

  // Its status pages take the look of the public pages of the organization (ADR-0173 §8); it has no product (§9).
  it('in Shirase is the same of the organization, with the look of its public pages, and nothing of a product', () => {
    const { platform, ...rest } = sharedSections('shirase', everything, P1);
    expect(outline(platform)).toEqual([
      ['products', ['products', 'productGroups']],
      ['organizationBrand', ['organizationBrand', 'organizationPublicPages']],
      ['agents', ['agents']],
      ['access', ['identityProviders', 'personalAccessTokens']],
    ]);
    expect(rest).toEqual({ work: null, product: null, directory: null });
  });

  it('is for who administers each of the two: whoever writes articles or publishes bulletins finds nothing new', () => {
    expect(sharedSections('dojo', me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }] }), P1)).toMatchObject({ product: expect.any(Array) as unknown, platform: null });
    expect(sharedSections('dojo', me({ platformAdmin: true }), P1)).toMatchObject({ product: null, platform: expect.any(Array) as unknown });
    expect(sharedSections('dojo', everything, P2).product).toBeNull(); // another product in use, where they have no role
    for (const role of ['VIEWER', 'AGENT', 'SUPERVISOR'] as const) expect(sharedSections('dojo', me({ memberships: [{ productId: P1, role }] }), P1)).toEqual(nothing);
    expect(sharedSections('dojo', me({ memberships: [], knowledgeMemberships: [{ productId: P1, role: 'EDITOR' }] }), P1)).toEqual(nothing);
    expect(sharedSections('shirase', me({ memberships: [], platformAdmin: true })).platform).toHaveLength(4);
    expect(sharedSections('shirase', me({ memberships: [{ productId: P1, role: 'PRODUCT_ADMIN' }], bulletinPublisher: true }))).toEqual(nothing);
  });

  it('is nothing until it is known who the agent is', () => {
    expect([sharedSections('dojo', undefined, P1), sharedSections('shirase', undefined)]).toEqual([nothing, nothing]);
  });

  describe.each(['dojo', 'shirase'] as const)('in %s', (application) => {
    const pages = sectionsIn(application).flatMap((section) => section.pages);

    it('leads to the same pages as in Desk, by the same names', () => {
      const desk = navigationSections(everything, P1);
      const inDesk = [...(desk.product ?? []), ...(desk.platform ?? [])].flatMap((section) => section.pages);
      for (const page of pages) expect(inDesk).toContainEqual(page);
    });

    // The line above a title names no section there (`ConfigPage`): there is none to name.
    it('gives each page the row of its section, or a section of its own', () => {
      for (const { labelKey, pages: under } of sectionsIn(application)) expect(under.length > 1 || labelKey === under[0]?.labelKey, labelKey).toBe(true);
    });

    it('is told by the address, with the pages under it', () => {
      for (const page of pages) expect(sharedWith(application, page.to), page.to).toBe(true);
      expect(sharedWith(application, '/platform/product-groups/g1/appearance?tab=1')).toBe(true);
      for (const path of ['/product/form', '/product/brands', '/platform/api-keys', '/platform', '/dojo', '/shirase', '/']) expect(sharedWith(application, path), path).toBe(false);
    });
  });

  it('is not the same in each: Shirase has no product, and nothing of Dojo looks as the public pages of the organization', () => {
    expect((['dojo', 'shirase'] as const).map((application) => ['/product/topics', '/platform/public-pages'].map((path) => sharedWith(application, path)))).toEqual([[true, false], [false, true]]);
  });
});
