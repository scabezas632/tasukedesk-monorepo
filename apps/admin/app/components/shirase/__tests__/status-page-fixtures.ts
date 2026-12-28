import type { StatusPages } from '@tasuke/sdk';

export const BASE = 'https://desk.example.test/v1/public/status/';
export const ZONE = 'America/Santiago';

type Summary = StatusPages['general'];

/** A page that is off, of three components without problems, where the installation has no domains, unless told otherwise. */
export const summary = (over: Partial<Summary> = {}): Summary => {
  const { slug = 'ibuilder', domain = null, alone = false } = over;
  const url = domain === null ? `${BASE}${slug}` : `https://${domain}/${alone ? '' : slug}`;
  return { on: false, slug, domain, alone, url, components: ['Ingreso', 'Asistencia', 'App Onsite'], state: 'OPERATIONAL', openCount: 0, closedCount: 0, ...over };
};

/** iBuilder is on, with an incident; IConstruye is off, and Agilice has no component. */
export const pages = (over: Partial<StatusPages> = {}): StatusPages => ({
  baseUrl: BASE,
  domains: [],
  timeZone: ZONE,
  history: 'LIST',
  monitored: false,
  general: summary({ slug: 'general', state: 'DOWN', openCount: 1, closedCount: 4 }),
  groups: [
    { id: 'g1', name: 'iBuilder', ...summary({ on: true, state: 'DOWN', openCount: 1, closedCount: 4 }) },
    { id: 'g2', name: 'IConstruye', ...summary({ slug: 'iconstruye', components: ['Compras', 'Facturación'] }) },
    { id: 'g3', name: 'Agilice', ...summary({ slug: 'agilice', components: [] }) },
  ],
  ungrouped: { shown: false, components: ['Sitio web'] },
  ...over,
});
