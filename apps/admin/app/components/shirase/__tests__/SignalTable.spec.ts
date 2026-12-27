// @vitest-environment happy-dom
import type { MonitoringSignal, MonitoringSignalOutcome } from '@tasuke/sdk';
import { mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setLocale } from '../../../test-support/setup';
import { setDisplayTimeZone } from '../../../utils/format';
import SignalTable from '../monitoring/SignalTable.vue';
import { NOW, outcome, signal } from './monitoring-fixtures';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

beforeAll(() => setDisplayTimeZone('UTC'));
afterEach(() => setLocale('es'));

const cell = (over: Partial<MonitoringSignal>) => mount(SignalTable, { props: { signals: [signal(over)], now: NOW }, global: { stubs: { NuxtLink } } }).get('[data-part="did"]');
const did = (over: Partial<MonitoringSignalOutcome>) => cell({ outcome: outcome(over) });

describe('what each signal did (ADR-0173 §6)', () => {
  it.each([
    ['DRAFTED', null, 'Creó el borrador Problemas en Ingreso', 'It created the draft Problemas en Ingreso'],
    ['JOINED', null, 'Se sumó a Problemas en Ingreso', 'It joined Problemas en Ingreso'],
    ['REPEATED', null, 'Se repitió en Problemas en Ingreso', 'It repeated itself in Problemas en Ingreso'],
    ['SILENCED', null, 'No hizo nada: el borrador Problemas en Ingreso se descartó.', 'It did nothing: the draft Problemas en Ingreso was discarded.'],
    ['RECOVERED', 0, 'No quedan alertas activas en Problemas en Ingreso', 'No alerts are active in Problemas en Ingreso'],
    ['RECOVERED', 1, 'Queda 1 alerta activa en Problemas en Ingreso', '1 alert is still active in Problemas en Ingreso'],
    ['RECOVERED', 3, 'Quedan 3 alertas activas en Problemas en Ingreso', '3 alerts are still active in Problemas en Ingreso'],
    ['SUGGESTED_MONITORING', 0, 'Sugirió «En observación» en Problemas en Ingreso', 'It suggested “Monitoring” in Problemas en Ingreso'],
  ] as const)('%s, with %s left: says so with the name of its bulletin, which leads to it', (what, left, es, en) => {
    const shown = did({ did: what, left });
    expect(shown.text()).toBe(es);
    expect([shown.get('a').text(), shown.get('a').attributes('href')]).toEqual(['Problemas en Ingreso', '/shirase/bulletins/b1']);
    setLocale('en');
    expect(did({ did: what, left }).text()).toBe(en);
  });

  it.each([
    ['DRAFTED', null, 'Creó un borrador sin componente', 'It created a draft without a component'],
    ['JOINED', null, 'Se sumó a un borrador sin componente', 'It joined a draft without a component'],
    ['REPEATED', null, 'Se repitió en un borrador sin componente', 'It repeated itself in a draft without a component'],
    ['SILENCED', null, 'No hizo nada: se descartó un borrador sin componente.', 'It did nothing: a draft without a component was discarded.'],
    ['RECOVERED', 0, 'No quedan alertas activas en un borrador sin componente', 'No alerts are active in a draft without a component'],
    ['RECOVERED', 1, 'Queda 1 alerta activa en un borrador sin componente', '1 alert is still active in a draft without a component'],
  ] as const)('%s, with %s left: says what a draft without a title is missing', (what, left, es, en) => {
    const bulletin = { id: 'b2', title: '', components: 0 };
    const shown = did({ did: what, left, bulletin });
    expect(shown.text()).toBe(es);
    expect([shown.get('a').text(), shown.get('a').attributes('href')]).toEqual(['sin componente', '/shirase/bulletins/b2']);
    expect(did({ did: what, left, bulletin: { ...bulletin, components: 2 } }).get('a').text()).toBe('sin título');
    setLocale('en');
    expect(did({ did: what, left, bulletin }).text()).toBe(en);
  });

  it('leads nowhere when that draft no longer exists', () => {
    const shown = did({ bulletin: null });
    expect(shown.text()).toBe('Creó un borrador que ya no existe');
    expect(shown.find('a').exists()).toBe(false);
  });

  it('says so of an incident too', () => {
    expect(did({ did: 'SUGGESTED_MONITORING', left: 0, bulletin: null }).text()).toBe('Sugirió «En observación» en un incidente que ya no existe');
  });

  it('says that one that recovered had no incident', () => {
    expect(did({ did: 'NOTHING', bulletin: null }).text()).toBe('No había un incidente abierto.');
  });

  it('warns that there was no room for another draft', () => {
    const shown = did({ did: 'NO_ROOM', bulletin: null });
    expect(shown.text()).toBe('No creó un borrador: ya hay demasiados esperando revisión. Publica o descarta algunos.');
    expect(shown.find('svg').exists()).toBe(true);
    expect(did({}).find('svg').exists()).toBe(false);
  });

  it('says that its work is not done yet, and never of an ignored one', () => {
    expect(cell({ outcome: null }).text()).toBe('Todavía no se procesó.');
    expect(cell({ ignored: 'NO_SERVICE', services: [] }).text()).toBe('Ignorada. No dice qué servicio falla.');
  });

  it('shows a title as text, whatever it says', () => {
    const shown = did({ bulletin: { id: 'b1', title: '<b>Ingreso</b> {name}', components: 1 } });
    expect(shown.text()).toBe('Creó el borrador <b>Ingreso</b> {name}');
    expect(shown.find('b').exists()).toBe(false);
  });
});
