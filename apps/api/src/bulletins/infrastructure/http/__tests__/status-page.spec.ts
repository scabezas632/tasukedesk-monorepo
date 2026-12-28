import { describe, expect, it } from 'vitest';
import { renderPublicPage } from '../../../../shared/infrastructure/http/public-page.js';
import { contrastRatio, hueGap, parseHexColor } from '../../../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../../shared/kernel/public-page-appearance.js';
import type { ShownStatusPage } from '../../../application/get-status-page.js';
import type { StatusPageBulletin, StatusPageContent } from '../../../application/status-page-content.js';
import type { ComponentState } from '../../../domain/component-state.js';
import { renderFailedStatusPage, renderStatusPage, renderUnavailableStatusPage } from '../status-page.js';

const NOW = new Date('2026-12-27T13:42:00.000Z'); // 10:42 in Chile
/** An hour of a day there. */
const at = (day: string, hour: string): Date => new Date(`${day}T${hour}:00.000-03:00`);
const today = (hour: string): Date => at('2026-12-27', hour);
const on = (name: string, impact: 'DOWN' | 'DEGRADED' | null = 'DOWN', systemName: string | null = null): StatusPageBulletin['components'][number] => ({ name, impact, systemName });
const told = (stage: StatusPageBulletin['updates'][number]['stage'], when: Date, text = 'Seguimos', edited = false): StatusPageBulletin['updates'][number] => ({ stage, at: when, text, edited });

const INCIDENT: StatusPageBulletin = {
  kind: 'INCIDENT', title: 'No se puede ingresar a iBuilder', components: [on('Ingreso')], startedAt: today('10:05'), schedule: null, closedAt: null,
  updates: [told('IDENTIFIED', today('10:40'), 'Encontramos la causa.'), told('INVESTIGATING', today('10:12'), 'Hay clientes que no pueden ingresar.', true)],
};
const PLANNED: StatusPageBulletin = {
  kind: 'MAINTENANCE', title: 'Mejoras en Asistencia', components: [on('Asistencia', null)], startedAt: null, closedAt: null,
  schedule: { startsAt: at('2027-01-02', '22:00'), endsAt: at('2027-01-02', '23:30') }, updates: [told('SCHEDULED', today('09:00'), 'Vamos a renovar los servidores.')],
};
const RUNNING: StatusPageBulletin = {
  ...PLANNED, startedAt: today('10:01'), schedule: { startsAt: today('10:00'), endsAt: today('11:30') },
  updates: [told('IN_PROGRESS', today('10:01'), 'Empezamos.'), told('SCHEDULED', at('2026-12-26', '09:00'), 'Vamos a renovar los servidores.')],
};
const SOLVED: StatusPageBulletin = {
  kind: 'INCIDENT', title: 'Asistencia mostraba marcas atrasadas', components: [on('Asistencia', 'DEGRADED')], startedAt: at('2026-12-18', '09:20'), schedule: null, closedAt: at('2026-12-18', '11:25'),
  updates: [told('RESOLVED', at('2026-12-18', '11:25'), 'Las marcas ya están al día.'), told('INVESTIGATING', at('2026-12-18', '09:32'), 'Aparecen con atraso.')],
};
const DONE: StatusPageBulletin = {
  kind: 'MAINTENANCE', title: 'Mantención de App Onsite', components: [on('App Onsite', null)], startedAt: at('2026-11-05', '22:00'), schedule: { startsAt: at('2026-11-05', '22:00'), endsAt: at('2026-11-05', '23:00') },
  closedAt: at('2026-11-05', '23:30'), updates: [told('FINISHED', at('2026-11-05', '23:30'), 'Terminamos.')],
};
const CALM: StatusPageContent = {
  name: 'iBuilder', open: [], scheduled: [], past: [],
  systems: [{ name: 'iBuilder', components: [{ name: 'Ingreso', state: 'OPERATIONAL' }, { name: 'Asistencia', state: 'OPERATIONAL' }] }],
};
/** How a component was each day, by how many ago: the others are quiet. */
const days = (marked: Readonly<Record<number, ComponentState>> = {}): ComponentState[] => Array.from({ length: 90 }, (_, index) => marked[89 - index] ?? 'OPERATIONAL');
const BARS: StatusPageContent['systems'] = [
  { name: 'iBuilder', components: [{ name: 'Ingreso', state: 'OPERATIONAL', days: days({ 46: 'DOWN' }) }, { name: 'Asistencia', state: 'DEGRADED', days: days({ 9: 'DEGRADED', 5: 'MAINTENANCE', 6: 'MAINTENANCE', 7: 'MAINTENANCE' }) }] },
];
const look = (over: Partial<PublicPageAppearance> = {}): PublicPageAppearance => ({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago', ...over });
const page = (over: Partial<StatusPageContent> = {}, view: Partial<ShownStatusPage> = {}, url?: string): string =>
  renderStatusPage({ kind: 'PAGE', locale: 'es', appearance: look(), now: NOW, ...view, content: { ...CALM, ...over } }, url);
const bodyOf = (html: string): string => /<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '';
const headOf = (html: string): string => (/<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? '').replace(/<style>[\s\S]*<\/style>/, '');
const styleOf = (html: string): string => /<style>([\s\S]*)<\/style>/.exec(html)?.[1] ?? '';
const words = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** The parts of the page, in order, each as a person reads it. */
const parts = (html: string): string[] => [...bodyOf(html).matchAll(/<section[\s\S]*?<\/section>/g)].map(([part]) => words(part));
const lastDays = (html: string): string => parts(html).at(-1) ?? '';
/** Its titles, in order, with their level. */
const outline = (html: string): string[] => [...bodyOf(html).matchAll(/<(h[1-6])[^>]*>([\s\S]*?)<\/h[1-6]>/g)].map(([, level = '', title = '']) => `${level} ${words(title)}`);
/** What the first of the open ones says under its title. */
const said = (...open: StatusPageBulletin[]): string => words(/<h2[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/.exec(bodyOf(page({ open })))?.[1] ?? '');

/** ADR-0173 §8: what anybody who has the link reads, in the designs that the user chose on 2026-12-27. */
describe('a public status page', () => {
  it('says first that nothing was reported, then how each component is and then what happened', () => {
    const html = page();
    expect(words(bodyOf(html))).toMatch(/^Estado de iBuilder Actualizado hoy Hoy a las 10:42, hora de Chile Actualizar Sin problemas informados/);
    expect(parts(html)).toEqual([
      'Sin problemas informados No hay incidentes abiertos ni mantenciones en curso.',
      'Componentes Ingreso Operativo Asistencia Operativo «Operativo» quiere decir que no hay problemas informados.',
      'Últimos 90 días No hubo comunicados en los últimos 90 días.',
    ]);
    expect(outline(html)).toEqual(['h1 Estado de iBuilder', 'h2 Sin problemas informados', 'h2 Componentes', 'h2 Últimos 90 días']);
  });

  it('says it in English', () => {
    expect(words(bodyOf(page({}, { locale: 'en' })))).toMatch(/^iBuilder status Updated today Today at 10:42 AM, Chile Time Refresh No reported problems/);
    expect(parts(page({ open: [INCIDENT, RUNNING], scheduled: [PLANNED], past: [SOLVED] }, { locale: 'en' }))).toEqual([
      'No se puede ingresar a iBuilder Ingreso is down · Since 10:05 AM 10:40 AM Identified Encontramos la causa. 10:12 AM Investigating Edited Hay clientes que no pueden ingresar.',
      'Mejoras en Asistencia Asistencia is under maintenance · until 11:30 AM 10:01 AM In progress Empezamos. Dec 26 9:00 AM Scheduled Vamos a renovar los servidores.',
      'JAN 2 Saturday Scheduled maintenance Mejoras en Asistencia From 10:00 PM to 11:30 PM · Asistencia Vamos a renovar los servidores.',
      'Components Ingreso Operational Asistencia Operational “Operational” means that no problems have been reported.',
      'Last 90 days December Dec 18 Asistencia mostraba marcas atrasadas Incident · Asistencia 2 h 5 min Incident · Asistencia Friday, December 18, from 9:20 AM to 11:25 AM 11:25 AM Resolved Las marcas ya están al día. 9:32 AM Investigating Aparecen con atraso. There were no other notices in the last 90 days.',
    ]);
  });

  describe('with something open', () => {
    it('puts it where the answer goes, with every update, the newest first', () => {
      const html = page({ open: [INCIDENT] });
      expect(parts(html)[0]).toBe('No se puede ingresar a iBuilder Ingreso no funciona · Desde las 10:05 10:40 Identificado Encontramos la causa. 10:12 Investigando Editada Hay clientes que no pueden ingresar.');
      expect(html).not.toContain('Sin problemas informados');
      expect(bodyOf(html)).toContain(`<time datetime="${today('10:40').toISOString()}">`);
      expect(outline(html)).toEqual(['h1 Estado de iBuilder', 'h2 No se puede ingresar a iBuilder', 'h2 Componentes', 'h2 Últimos 90 días']);
    });

    it('gives each its own part, in the order they come', () => {
      expect(parts(page({ open: [INCIDENT, { ...INCIDENT, title: 'Otro' }, RUNNING] })).map((part) => part.slice(0, 5))).toEqual(['No se', 'Otro ', 'Mejor', 'Compo', 'Últim']);
    });

    it.each([
      ['one that is down', [on('Ingreso')], 'Ingreso no funciona'],
      ['several that are', [on('Ingreso'), on('Asistencia'), on('Informes')], 'Ingreso , Asistencia e Informes no funcionan'],
      ['one with problems', [on('Asistencia', 'DEGRADED')], 'Asistencia tiene problemas'],
      ['some of each, the worst first', [on('App', 'DEGRADED'), on('Correo', 'DEGRADED'), on('Ingreso')], 'Ingreso no funciona · App y Correo tienen problemas'],
      ['those of several systems, with whose each one is', [on('Ingreso', 'DOWN', 'iBuilder'), on('Compras', 'DOWN', 'IConstruye')], 'iBuilder · Ingreso e IConstruye · Compras no funcionan'],
    ])('says how it is: %s', (_, components, sentence) => {
      expect(said({ ...INCIDENT, components })).toBe(`${sentence} · Desde las 10:05`);
    });

    it('says since when, with the day of another day, and as people say one o’clock', () => {
      expect(said({ ...INCIDENT, startedAt: today('01:20') })).toContain('· Desde la 01:20');
      expect(said({ ...INCIDENT, startedAt: at('2026-12-26', '22:40') })).toContain('· Desde el 26 de diciembre a las 22:40');
      expect(said({ ...INCIDENT, startedAt: null })).toContain('· Desde las 10:12'); // when it was first told
    });

    it('says of a maintenance under way until when, or since when once it takes longer than it was going to', () => {
      expect(parts(page({ open: [RUNNING] }))[0]).toBe('Mejoras en Asistencia Asistencia está en mantención · hasta las 11:30 10:01 En curso Empezamos. 26 dic 09:00 Programada Vamos a renovar los servidores.');
      expect(said({ ...RUNNING, components: [on('App', null), on('Correo', null)], schedule: { startsAt: today('10:00'), endsAt: at('2026-12-28', '01:00') } })).toBe('App y Correo están en mantención · hasta el 28 de diciembre a la 01:00');
      expect(said({ ...RUNNING, schedule: { startsAt: today('09:00'), endsAt: today('10:42') } })).toBe('Asistencia está en mantención · Desde las 10:01');
    });

    it('marks it by what is worst of it, with an icon and not only with a colour', () => {
      const tone = (bulletin: StatusPageBulletin) => /<section class="card open-one ([\w-]+)">/.exec(page({ open: [bulletin] }))?.[1];
      expect([tone(INCIDENT), tone({ ...INCIDENT, components: [on('App', 'DEGRADED'), on('Ingreso')] }), tone({ ...INCIDENT, components: [on('App', 'DEGRADED')] }), tone(RUNNING)]).toEqual(['is-down', 'is-down', 'is-degraded', 'is-maintenance']);
      const icons = [INCIDENT, { ...INCIDENT, components: [on('App', 'DEGRADED')] }, RUNNING].map((bulletin) => /<span class="mark">(<svg[\s\S]*?<\/svg>)/.exec(page({ open: [bulletin] }))?.[1]);
      expect(new Set(icons).size).toBe(3);
    });
  });

  describe('with a maintenance to come', () => {
    it('tells it with its day after the answer, and goes on saying that there are no problems', () => {
      const html = page({ scheduled: [PLANNED] });
      expect(parts(html).slice(0, 2)).toEqual([
        'Sin problemas informados No hay incidentes abiertos ni mantenciones en curso.',
        'ENE 2 sábado Mantención programada Mejoras en Asistencia De 22:00 a 23:30 · Asistencia Vamos a renovar los servidores.',
      ]);
      expect(outline(html).slice(1, 3)).toEqual(['h2 Sin problemas informados', 'h2 Mejoras en Asistencia']);
    });

    it('says the day it ends when it is another one', () => {
      const schedule = { startsAt: at('2027-01-02', '22:00'), endsAt: at('2027-01-03', '02:00') };
      expect(parts(page({ scheduled: [{ ...PLANNED, schedule }] }))[1]).toContain('Desde las 22:00 hasta el 3 de enero a las 02:00 · Asistencia');
    });

    it('shows all that was told of it once it is more than one thing', () => {
      const updates = [told('SCHEDULED', today('10:00'), 'La movimos al sábado.'), ...PLANNED.updates];
      expect(parts(page({ scheduled: [{ ...PLANNED, updates }] }))[1]).toContain('· Asistencia 10:00 Programada La movimos al sábado. 09:00 Programada Vamos a renovar los servidores.');
    });
  });

  describe('its components', () => {
    const components = (['OPERATIONAL', 'MAINTENANCE', 'DEGRADED', 'DOWN'] as const).map((state) => ({ name: state.toLowerCase(), state }));

    it('are said with a word and an icon each', () => {
      const html = page({ systems: [{ name: 'iBuilder', components }] });
      expect(parts(html)[1]).toBe('Componentes operational Operativo maintenance En mantención degraded Con problemas down Caído «Operativo» quiere decir que no hay problemas informados.');
      const icons = [...bodyOf(html).matchAll(/<span class="state[^"]*">(<svg[\s\S]*?<\/svg>)/g)].map(([, icon]) => icon);
      expect([icons.length, new Set(icons).size]).toEqual([4, 4]);
    });

    it('go under the name of their system in the general page, and what «Operativo» means is said once, at the end', () => {
      const [first, second] = [components.slice(0, 1), components.slice(3)];
      const html = page({ name: null, systems: [{ name: 'iBuilder', components: first }, { name: 'IConstruye', components: second }, { name: null, components: first }] });
      expect(outline(html)).toEqual(['h1 Estado del servicio', 'h2 Sin problemas informados', 'h2 iBuilder', 'h2 IConstruye', 'h2 Otros componentes', 'h2 Últimos 90 días']);
      expect(parts(html).slice(1, 4)).toEqual(['iBuilder operational Operativo', 'IConstruye down Caído', 'Otros componentes operational Operativo «Operativo» quiere decir que no hay problemas informados.']);
      expect(bodyOf(html)).toContain('<h2 class="unseen">Otros componentes</h2>');
    });

    it('are only «Componentes» when no system shows', () => {
      const html = page({ name: null, systems: [{ name: null, components: components.slice(0, 1) }] });
      expect(outline(html)[2]).toBe('h2 Componentes');
      expect(bodyOf(html)).not.toContain('unseen');
    });
  });

  describe('the last 90 days', () => {
    it('go by month, each with its day, what it was and how long it took, and all that was told once it is opened', () => {
      const html = page({ past: [SOLVED, DONE] });
      expect(lastDays(html)).toBe(
        'Últimos 90 días Diciembre 18 dic Asistencia mostraba marcas atrasadas Incidente · Asistencia 2 h 5 min Incidente · Asistencia Viernes 18 de diciembre, de 09:20 a 11:25 11:25 Resuelto Las marcas ya están al día. 09:32 Investigando Aparecen con atraso. ' +
          'Noviembre 5 nov Mantención de App Onsite Mantención · App Onsite 1 h 30 min Mantención · App Onsite Jueves 5 de noviembre, de 22:00 a 23:30 23:30 Terminada Terminamos. No hubo más comunicados en los últimos 90 días.',
      );
      expect(outline(html).slice(-3)).toEqual(['h2 Últimos 90 días', 'h3 Diciembre', 'h3 Noviembre']);
      expect(bodyOf(html).match(/<details>/g)).toHaveLength(2);
    });

    it('put together those of one month', () => {
      expect(outline(page({ past: [SOLVED, { ...SOLVED, startedAt: at('2026-12-02', '09:00') }] })).filter((title) => title.startsWith('h3'))).toEqual(['h3 Diciembre']);
    });

    it('say both days of what ended on another, and the day of each update that is not of the first', () => {
      const closedAt = at('2026-12-19', '01:10');
      expect(lastDays(page({ past: [{ ...SOLVED, closedAt, updates: [told('RESOLVED', closedAt, 'Listo.'), ...SOLVED.updates.slice(1)] }] }))).toContain(
        '15 h 50 min Incidente · Asistencia Desde el viernes 18 de diciembre a las 09:20 hasta el sábado 19 de diciembre a la 01:10 19 dic 01:10 Resuelto Listo. 09:32 Investigando',
      );
    });

    it('say of a maintenance that was never done the day that somebody said so, and no duration', () => {
      const html = lastDays(page({ past: [{ ...DONE, startedAt: null }] }));
      expect(html).toContain('5 nov Mantención de App Onsite Mantención · App Onsite Mantención · App Onsite Jueves 5 de noviembre a las 23:30 23:30 Terminada');
      expect(html).not.toMatch(/\d (h|min)/);
    });

    it('say whose each component is in a page of several systems', () => {
      const components = [on('Ingreso', 'DOWN', 'iBuilder'), on('Compras', 'DOWN', 'IConstruye')];
      expect(lastDays(page({ past: [{ ...SOLVED, components }] }))).toContain('Incidente · iBuilder · Ingreso e IConstruye · Compras');
    });

    it('say that there was nothing more also when all there is is open or to come', () => {
      for (const over of [{ open: [INCIDENT] }, { scheduled: [PLANNED] }, { past: [SOLVED] }]) expect(lastDays(page(over))).toMatch(/No hubo más comunicados en los últimos 90 días\.$/);
    });
  });

  describe('the last 90 days, once the organization chooses the bars', () => {
    /** The bars of each component, a run of days that were alike after another: its colour, the day it begins, how many there are and what it says. */
    const runs = (html: string) =>
      [...bodyOf(html).matchAll(/<svg class="days"[^>]*>([\s\S]*?)<\/svg>/g)].map(([, svg = '']) =>
        [...svg.matchAll(/<path class="([\w-]+)" d="M([\d.]+) 1\.5([^"]*)"(?:\/>|><title>([^<]*)<\/title><\/path>)/g)].map(([, tone, x, bars = '', title]) => [tone, (Number(x) - 1.5) / 7, bars.split('z').length - 1, title]),
      );
    const labels = (html: string) => [...bodyOf(html).matchAll(/<svg class="days"[^>]* aria-label="([^"]*)"/g)].map(([, label]) => label);

    it('show how each component is and was, what each colour means, and the list folded below', () => {
      const html = page({ systems: BARS, past: [SOLVED, DONE] });
      expect(lastDays(html)).toMatch(
        /^Últimos 90 días Ingreso Operativo 11 nov: Caído Asistencia Con problemas 18 dic: Con problemas Del 20 dic al 22 dic: Mantención Hace 90 días Hoy Sin comunicados Mantención Con problemas Caído Ver los 2 comunicados Diciembre 18 dic Asistencia mostraba .* No hubo más comunicados en los últimos 90 días\.$/,
      );
      expect(bodyOf(html)).toMatch(/<details class="all"><summary>Ver los 2 comunicados/);
      expect(outline(html).slice(-3)).toEqual(['h2 Últimos 90 días', 'h3 Diciembre', 'h3 Noviembre']);
    });

    it('are a bar for each day, those that were not quiet in the colour of what was told', () => {
      expect(runs(page({ systems: BARS }))).toEqual([
        [['is-well', 0, 43, undefined], ['is-down', 43, 1, '11 nov: Caído'], ['is-well', 44, 46, undefined]],
        [['is-well', 0, 80, undefined], ['is-degraded', 80, 1, '18 dic: Con problemas'], ['is-well', 81, 1, undefined], ['is-maintenance', 82, 3, 'Del 20 dic al 22 dic: Mantención'], ['is-well', 85, 5, undefined]],
      ]);
    });

    it('say in words which days those were, for whoever does not see them', () => {
      expect(labels(page({ systems: BARS }))).toEqual([
        'Ingreso, un cuadro por día de los últimos 90. 11 nov: Caído.',
        'Asistencia, un cuadro por día de los últimos 90. 18 dic: Con problemas; Del 20 dic al 22 dic: Mantención.',
      ]);
      expect(labels(page({ systems: [{ name: 'iBuilder', components: [{ name: 'App', state: 'OPERATIONAL', days: days() }] }] }))).toEqual(['App, un cuadro por día de los últimos 90. Sin comunicados.']);
    });

    it('say it in English', () => {
      const html = page({ systems: BARS, past: [SOLVED] }, { locale: 'en' });
      expect(lastDays(html)).toMatch(/^Last 90 days Ingreso Operational Nov 11: Down Asistencia Having problems Dec 18: Having problems Dec 20 to Dec 22: Maintenance 90 days ago Today No notices Maintenance Having problems Down See the notice December/);
      expect(labels(html)[0]).toBe('Ingreso, one box for each of the last 90 days. Nov 11: Down.');
    });

    it('fold nothing when nothing is over, and say how many there are when it is', () => {
      const calm = page({ systems: BARS });
      expect(lastDays(calm)).toMatch(/Caído No hubo comunicados en los últimos 90 días\.$/);
      expect(lastDays(page({ systems: BARS, open: [INCIDENT] }))).toMatch(/Caído No hubo más comunicados en los últimos 90 días\.$/);
      expect(bodyOf(calm)).not.toContain('<details');
      expect(lastDays(page({ systems: BARS, past: [SOLVED] }))).toContain('Ver el comunicado Diciembre');
    });

    it('say whose each component is in a page of several systems', () => {
      const [one] = BARS;
      const html = page({ name: null, systems: [one!, { name: 'IConstruye', components: [{ name: 'Compras', state: 'OPERATIONAL', days: days() }] }, { name: null, components: [{ name: 'Sitio web', state: 'OPERATIONAL', days: days() }] }] });
      for (const name of ['iBuilder · Ingreso Operativo', 'IConstruye · Compras Operativo', 'Hoy']) expect(lastDays(html)).toContain(name);
      expect(labels(html).at(-1)).toMatch(/^Sitio web, /);
    });
  });

  it('escapes all that somebody wrote, and keeps their lines', () => {
    const nasty = '<img src=x onerror=alert(1)>&"\n<b>dos</b>';
    const bulletin = { ...INCIDENT, title: nasty, components: [on(nasty, 'DOWN', nasty)], updates: [told('INVESTIGATING', today('10:12'), nasty)] };
    const html = page({ name: nasty, systems: [{ name: nasty, components: [{ name: nasty, state: 'DOWN' }] }], open: [bulletin, { ...bulletin, ...RUNNING, title: nasty }], scheduled: [{ ...PLANNED, title: nasty, components: bulletin.components, updates: [told('SCHEDULED', NOW, nasty)] }], past: [{ ...SOLVED, title: nasty, components: bulletin.components }] }, {}, 'https://status.example.com/"><b>');
    const system = { name: nasty, components: [{ name: nasty, state: 'DOWN' as const, days: days({ 0: 'DOWN' }) }] };
    for (const written of [html, page({ name: null, systems: [system, { ...system, name: `${nasty}2` }] })]) expect(written).not.toMatch(/<img|<b>/);
    expect(styleOf(html)).toMatch(/\.told p[^{]*\{[^}]*white-space: pre-line/);
  });

  it('asks for nothing, runs nothing and takes nothing from another place: its only link is itself', () => {
    const html = page({ systems: BARS, open: [INCIDENT], scheduled: [PLANNED], past: [SOLVED] });
    expect(html).not.toMatch(/<script|<form|<input|<button|<iframe|@import|@font-face|url\(|javascript:|\son\w+=/i);
    expect(bodyOf(html).match(/<a [^>]*>/g)).toEqual(['<a href="">']);
  });

  describe('its look', () => {
    const LOGO = 'https://status.example.com/v1/widget/logos/t/sun';
    const hex = (value: string): HexColor => parseHexColor(value).unwrap();
    /** The colours by their names, of the light theme and of the dark one. */
    const palettes = (light: PublicPageAppearance['colors']['light'], dark = light): Array<Record<string, HexColor>> => {
      const html = page({}, { appearance: look({ theme: 'auto', colors: { light, dark } }) });
      return [...styleOf(html).matchAll(/:root \{([^}]*)\}/g)].map(([, rules = '']) => Object.fromEntries([...rules.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name = '', color = '']) => [name, hex(color)])));
    };
    const ground = (over: Partial<PublicPageAppearance>): string | undefined => /<div class="top">\s*<div class="whose">([\s\S]*?)<h1>/.exec(page({}, { appearance: look(over) }))?.[1]?.trim();

    it('has the logo over the background that was chosen for it, and none when the pages show only the name', () => {
      const logo = { light: LOGO, dark: null };
      expect(ground({ logo })).toBe(`<span class="logo on-header"><img src="${LOGO}" alt=""></span>`);
      expect(ground({ logo, header: 'logo' })).toBe(`<span class="logo"><img src="${LOGO}" alt=""></span>`);
      expect([ground({ logo, header: 'name' }), ground({}), ground({ header: 'logo' })]).toEqual(['', '', '']);
    });

    it('can be read in every theme and over every background, whatever the brand is', () => {
      const [pale, dark] = [hex('#fde047'), hex('#1f2937')];
      const { light } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
      const themes = palettes({ ...light, accent: pale, accentInk: dark }, { ...light, accent: dark, surface: dark, ink: pale });
      expect(themes).toHaveLength(2);
      const pairs = [['mark', 'tint'], ['tint-soft', 'tint'], ['tint-link', 'tint'], ['down-ink', 'down-tint'], ['degraded-ink', 'degraded-tint'], ['maintenance-ink', 'maintenance-tint'], ['surface', 'problem'], ['surface', 'warn'], ['surface', 'link'], ['surface', 'done'], ['surface', 'maintenance']];
      for (const [theme, palette] of themes.entries()) for (const [ink = '', over = ''] of pairs) expect([theme, ink, over, contrastRatio(palette[ink]!, palette[over]!) >= 4.5]).toEqual([theme, ink, over, true]);
    });

    it('paints a maintenance with the brand, unless that colour already says something else here', () => {
      const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
      const branded = (accent: string) => palettes({ ...light, accent: hex(accent) }, { ...dark, accent: hex(accent) });
      for (const accent of ['#1e3a8a', '#7c3aed', '#0891b2', '#374151', '#111111']) for (const { maintenance, link } of branded(accent)) expect([accent, maintenance]).toEqual([accent, link]);
      for (const accent of ['#f97316', '#facc15', '#dc2626', '#db2777', '#16a34a']) {
        for (const palette of branded(accent)) for (const other of ['problem', 'warn', 'done']) expect([accent, other, hueGap(palette.maintenance!, palette[other]!)! > 60]).toEqual([accent, other, true]);
      }
    });

    it('keeps its styles and its colours to itself', () => {
      const other = renderPublicPage({ locale: 'es', title: 't', productName: 'p', appearance: look() }, '<p>x</p>');
      expect(other).not.toMatch(/\.told|\.open-one|--down-tint/);
    });
  });

  describe('gives who shares its link', () => {
    const preview = (html: string): Record<string, string> => Object.fromEntries([...headOf(html).matchAll(/<meta property="og:(\w+)" content="([^"]*)">/g)].map(([, name = '', content = '']): [string, string] => [name, content]));

    it('whose page it is and what it has, and never how things are: a chat keeps its own copy', () => {
      const html = page({ open: [INCIDENT] }, { appearance: look({ logo: { light: null, dark: 'https://desk.test/logo' } }) }, 'https://desk.test/v1/public/status/ibuilder');
      expect(preview(html)).toEqual({ type: 'website', title: 'Estado de iBuilder', description: 'Incidentes, mantenciones y los últimos 90 días.', url: 'https://desk.test/v1/public/status/ibuilder', image: 'https://desk.test/logo' });
      expect(headOf(html)).toContain('<title>Estado de iBuilder</title>');
      expect(headOf(html)).not.toContain('ingresar');
    });

    it('nothing when it has no address of its own to say', () => {
      expect(headOf(page())).not.toContain('og:');
    });
  });

  it('says of a link that does not answer what to do, and neither why nor whose it is', () => {
    const html = renderUnavailableStatusPage('es');
    expect(words(bodyOf(html))).toBe('Esta página no está disponible Revisa que el enlace esté completo. Si te lo enviaron, pide que te lo envíen de nuevo.');
    expect(words(bodyOf(renderUnavailableStatusPage('en')))).toBe('This page is not available Check that the link is complete. If somebody sent it to you, ask them to send it again.');
    expect(html).toContain('<title>Esta página no está disponible</title>');
    expect(html).not.toMatch(/og:|<img|<a /);
  });

  it('says that it cannot be shown now, and neither why nor that anything is wrong with the service', () => {
    const html = renderFailedStatusPage('es');
    expect(words(bodyOf(html))).toBe('No podemos mostrar el estado ahora Vuelve a intentarlo en un minuto.');
    expect(words(bodyOf(renderFailedStatusPage('en')))).toBe('We cannot show the status right now Try again in a minute.');
    expect(html).toContain('<title>No podemos mostrar el estado ahora</title>');
    expect(html).not.toMatch(/og:|<img|<a /);
  });
});
