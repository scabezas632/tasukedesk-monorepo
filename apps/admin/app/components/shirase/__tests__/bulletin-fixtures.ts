import type { Bulletin, BulletinAlerts, BulletinAlertsSuggestionsItem, BulletinAlertsSummary, BulletinSummary, ServiceCatalog } from '@tasuke/sdk';

/** The same organization for every spec of the bulletins: two systems, one widget each, and no public page. */
export const ibuilder = { kind: 'PRODUCT' as const, id: 'w1', name: 'iBuilder', products: [] };
export const agilice = { kind: 'PRODUCT' as const, id: 'w2', name: 'Agilice', products: [] };

export const catalog: ServiceCatalog = {
  widgets: [ibuilder, agilice],
  groups: [
    { id: 'g1', name: 'iBuilder', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: 'w1' }] }, onStatusPage: false, state: 'DOWN', components: [{ id: 'c1', name: 'Ingreso', state: 'DOWN' }, { id: 'c2', name: 'App Onsite', state: 'OPERATIONAL' }] },
    { id: 'g2', name: 'Agilice', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: 'w2' }] }, onStatusPage: false, state: 'OPERATIONAL', components: [{ id: 'c3', name: 'Documentos', state: 'OPERATIONAL' }] },
  ],
  components: [],
  ungroupedOnStatusPage: false,
};
/** The same one with the public page of iBuilder on. */
export const publicCatalog: ServiceCatalog = { ...catalog, groups: catalog.groups.map((group) => ({ ...group, onStatusPage: group.id === 'g1' })) };

export const person = { agentId: 'a1', displayName: 'Grace Hopper' };

export const summary = (over: Partial<BulletinSummary> = {}): BulletinSummary => ({
  id: 'b1',
  version: 3,
  kind: 'INCIDENT',
  title: 'No se puede ingresar a iBuilder',
  stage: 'IDENTIFIED',
  components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: false }],
  startedAt: '2026-12-26T09:12:00.000Z',
  schedule: null,
  createdAt: '2026-12-26T09:12:00.000Z',
  createdBy: person,
  publishedAt: '2026-12-26T09:13:00.000Z',
  closedAt: null,
  discarded: null,
  untouched: false,
  alerts: null,
  companyCount: null,
  affectedCount: null,
  linkedTicketCount: 0,
  lastUpdate: { id: 'u2', stage: 'IDENTIFIED', text: 'Encontramos la causa.', at: '2026-12-26T10:00:00.000Z', author: person, editedAt: null },
  ...over,
});

export const bulletin = (over: Partial<Bulletin> = {}): Bulletin => {
  const { lastUpdate, companyCount, ...base } = summary();
  return {
    ...base,
    alerts: null,
    version: lastUpdate === null ? 1 : base.version,
    companies: companyCount === null ? null : [],
    draftText: null,
    canSeeAffected: false,
    linkedProducts: [],
    updates: [
      { id: 'u1', stage: 'INVESTIGATING', text: 'Estamos buscando la causa.', at: '2026-12-26T09:13:00.000Z', author: person, editedAt: '2026-12-26T09:20:00.000Z' },
      { id: 'u2', stage: 'IDENTIFIED', text: 'Encontramos la causa.', at: '2026-12-26T10:00:00.000Z', author: person, editedAt: null },
    ],
    widgets: [
      { kind: 'PRODUCT', id: 'w1', name: 'iBuilder', products: [], componentIds: ['c1'] },
      { kind: 'PRODUCT', id: 'w2', name: 'Agilice', products: [], componentIds: [] },
    ],
    statusPages: [],
    ...over,
  };
};

/** The public page of iBuilder, which tells the incident. */
export const statusPage = (over: Partial<Bulletin['statusPages'][number]> = {}): Bulletin['statusPages'][number] => ({ groupId: 'g1', name: 'iBuilder', componentIds: ['c1'], shown: true, ...over });
export const generalPage = (over: Partial<Bulletin['statusPages'][number]> = {}): Bulletin['statusPages'][number] => statusPage({ groupId: null, name: null, ...over });

export const draft = (over: Partial<Bulletin> = {}): Bulletin => bulletin({ publishedAt: null, updates: [], draftText: 'Estamos mirando.', stage: 'INVESTIGATING', linkedTicketCount: null, ...over });

/** Two alerts of one tool, both active. */
export const alertsSummary = (over: Partial<BulletinAlertsSummary> = {}): BulletinAlertsSummary => ({
  sources: ['New Relic'],
  services: { names: ['ibuilder-auth', 'onsite-gateway'], more: 0 },
  total: 2,
  active: 2,
  firstFiredAt: '2026-12-26T09:12:00.000Z',
  recoveredAt: null,
  discardsAt: null,
  ...over,
});

/** The draft that the monitoring prepared with them: nobody wrote it, and it says no impact. */
export const prepared = (over: Partial<BulletinSummary> = {}): BulletinSummary =>
  summary({
    id: 'd2',
    version: 1,
    title: 'Problemas en Ingreso y App Onsite',
    stage: 'INVESTIGATING',
    components: [
      { id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: null, archived: false },
      { id: 'c2', name: 'App Onsite', groupName: 'iBuilder', impact: null, archived: false },
    ],
    createdBy: null,
    untouched: true,
    publishedAt: null,
    lastUpdate: null,
    linkedTicketCount: null,
    alerts: alertsSummary(),
    ...over,
  });

/** The same two alerts one by one, with what a customer notices of each service. */
export const alertsDetail = (over: Partial<BulletinAlerts> = {}): BulletinAlerts => ({
  ...alertsSummary(),
  services: [
    { id: 's1', name: 'ibuilder-auth', componentIds: ['c1'], since: '2026-12-26T09:12:00.000Z' },
    { id: 's2', name: 'onsite-gateway', componentIds: ['c2'], since: '2026-12-26T09:15:00.000Z' },
  ],
  latest: [
    { id: 'al2', source: 'New Relic', identifier: 'b07e5519', services: { names: ['ibuilder-auth', 'onsite-gateway'], more: 0 }, firstFiredAt: '2026-12-26T09:15:00.000Z', lastFiredAt: '2026-12-26T09:18:00.000Z', times: 2, recoveredAt: null },
    { id: 'al1', source: 'New Relic', identifier: '8f41a7c2', services: { names: ['ibuilder-auth'], more: 0 }, firstFiredAt: '2026-12-26T09:12:00.000Z', lastFiredAt: '2026-12-26T09:20:00.000Z', times: 6, recoveredAt: null },
  ],
  suggestions: [],
  ...over,
});

/** What a later alert brings to a bulletin that a person wrote. */
export const suggestion = (over: Partial<BulletinAlertsSuggestionsItem> = {}): BulletinAlertsSuggestionsItem => ({ componentId: 'c2', services: { names: ['onsite-gateway'], more: 0 }, since: '2026-12-26T09:52:00.000Z', ...over });

export const preparedBulletin = (over: Partial<Bulletin> = {}): Bulletin =>
  draft({
    id: 'd2',
    version: 1,
    title: 'Problemas en Ingreso y App Onsite',
    draftText: 'Algunas personas pueden tener problemas con Ingreso y App Onsite. Estamos revisando y avisaremos aquí.',
    components: prepared().components,
    createdBy: null,
    untouched: true,
    alerts: alertsDetail(),
    ...over,
  });

/** A maintenance of the other system, planned for the night of 2 January. */
const planned = {
  id: 'm1',
  kind: 'MAINTENANCE',
  title: 'Mantención de documentos',
  stage: 'SCHEDULED',
  components: [{ id: 'c3', name: 'Documentos', groupName: 'Agilice', impact: null, archived: false }],
  startedAt: null,
  schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z', visibleFrom: null },
} satisfies Partial<BulletinSummary>;
const firstUpdate = { id: 'u1', stage: 'SCHEDULED' as const, text: 'Vamos a cambiar el servidor de documentos.', at: '2026-12-26T09:13:00.000Z', author: person, editedAt: null };

export const maintenance = (over: Partial<BulletinSummary> = {}): BulletinSummary => summary({ ...planned, lastUpdate: firstUpdate, ...over });

export const maintenanceBulletin = (over: Partial<Bulletin> = {}): Bulletin =>
  bulletin({
    ...planned,
    updates: [firstUpdate],
    widgets: [
      { kind: 'PRODUCT', id: 'w1', name: 'iBuilder', products: [], componentIds: [] },
      { kind: 'PRODUCT', id: 'w2', name: 'Agilice', products: [], componentIds: ['c3'] },
    ],
    ...over,
  });

export const norte = { id: 'co1', name: 'Constructora Norte' };
export const sur = { id: 'co2', name: 'Edificios Sur' };
export const companies = [sur, norte, { id: 'co3', name: 'Vivienda Centro' }];
