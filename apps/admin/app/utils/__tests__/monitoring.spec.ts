import { describe, expect, it } from 'vitest';
import type { MonitoringSignal } from '@tasuke/sdk';
import { alertmanagerReceiver, firstSignal, labelToSend, lastSeenWords, momentOfDay, namesItsLabel, prefixOf, startOfToday, testCommand, toolBody, toolFrom } from '../monitoring';

const t = (key: string, named: Record<string, unknown> = {}): string => [key.split('.').at(-1), ...Object.values(named)].join(' ');
const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const signal = (over: Partial<MonitoringSignal>): MonitoringSignal => ({ id: 's1', receivedAt: '2026-12-26T10:00:00.000Z', kind: 'FIRED', word: 'fired', services: [], ignored: null, outcome: null, ...over });

describe('the moments of a connection', () => {
  it.each([
    ['2026-12-26T10:42:00.000Z', 'today 10:42'],
    ['2026-12-25T18:40:00.000Z', 'yesterday 18:40'],
    ['2026-12-27T10:42:00.000Z', 'tomorrow 10:42'],
    ['2026-12-03T09:00:00.000Z', 'other 3 dic 2026 09:00'],
  ])('says %s by its day when it is near', (iso, said) => {
    expect(momentOfDay(iso, NOW, 'es', t, 'UTC')).toBe(said);
  });

  it('says the minute of the day the same way in English', () => {
    expect(['2026-12-26T00:05:00.000Z', '2026-12-26T22:42:00.000Z', '2026-12-03T21:05:00.000Z'].map((iso) => momentOfDay(iso, NOW, 'en', t, 'UTC'))).toEqual(['today 00:05', 'today 22:42', 'other Dec 3, 2026 21:05']);
  });

  it('says how many minutes ago what just happened', () => {
    expect(lastSeenWords('2026-12-26T11:48:00.000Z', NOW, 'es', t, 'UTC')).toBe('ago 12 min');
    expect(lastSeenWords('2026-12-26T11:59:40.000Z', NOW, 'es', t, 'UTC')).toBe('justNow');
    expect(lastSeenWords('2026-12-26T10:00:00.000Z', NOW, 'es', t, 'UTC')).toBe('today 10:00');
  });

  it('counts the ignored ones from the start of today in the zone of the person', () => {
    expect(startOfToday(NOW, 'America/Santiago')).toBe('2026-12-26T03:00:00.000Z');
    expect(startOfToday(NOW, 'UTC')).toBe('2026-12-26T00:00:00.000Z');
  });
});

describe('what each tool is given', () => {
  it('names the label only for Grafana and Alertmanager', () => {
    expect((['NEW_RELIC', 'DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER'] as const).filter(namesItsLabel)).toEqual(['GRAFANA', 'ALERTMANAGER']);
  });

  it('sends the usual label for one left empty, and none for the other tools', () => {
    expect([labelToSend('GRAFANA', ' job '), labelToSend('ALERTMANAGER', ' '), labelToSend('DATADOG', 'job')]).toEqual([{ serviceLabel: 'job' }, { serviceLabel: 'service' }, {}]);
  });

  it('tells a key by its prefix, whatever its secret holds', () => {
    expect(prefixOf('tsm_00c4f1b29e7a5d38_a-Secret_with_its_own')).toBe('00c4f1b29e7a5d38');
  });

  it('takes the tool from the address, New Relic when it names none', () => {
    expect([toolFrom('GRAFANA'), toolFrom('nope'), toolFrom(undefined)]).toEqual(['GRAFANA', 'NEW_RELIC', 'NEW_RELIC']);
  });

  it('gives the bodies of the integration guide', () => {
    expect(JSON.stringify(toolBody('NEW_RELIC', 'x')!.replace(/\s+/g, ' '))).toContain('{{ json entitiesData.names }}');
    expect(toolBody('NEW_RELIC', 'x')!.replace(/\s+/g, ' ')).toBe('{ "externalId": {{ json issueId }}, "signal": {{ json state }}, "services": {{ json entitiesData.names }} }');
    expect(JSON.parse(toolBody('DATADOG', 'x')!)).toEqual({ externalId: '$ALERT_CYCLE_KEY', signal: '$ALERT_TRANSITION', services: ['$TAGS[service]'] });
    expect(JSON.parse(toolBody('OTHER', 'fired o recovered')!)).toEqual({ externalId: '…', signal: 'fired o recovered', services: ['…'] });
    expect([toolBody('GRAFANA', 'x'), toolBody('ALERTMANAGER', 'x')]).toEqual([undefined, undefined]);
  });

  it('writes the receiver of Alertmanager with the address and the key', () => {
    expect(alertmanagerReceiver('https://desk.test/v1/monitoring/signals', 'tsm_1')).toBe(
      ['receivers:', '  - name: tasuke', '    webhook_configs:', '      - url: https://desk.test/v1/monitoring/signals', '        send_resolved: true', '        http_config:', '          http_headers:', '            X-Monitoring-Key:', "              secrets: ['tsm_1']"].join('\n'),
    );
  });

  it('tries the connection from a terminal with a signal that names no service', () => {
    const command = testCommand('https://desk.test/v1/monitoring/signals', 'tsm_1');
    expect(command).toContain("curl -X POST 'https://desk.test/v1/monitoring/signals'");
    expect(command).toContain("-H 'X-Monitoring-Key: tsm_1'");
    expect(command).toContain(`-d '{"externalId":"test","signal":"fired"}'`);
  });
});

describe('the first signal of a new connection', () => {
  it('is the first one taken, over any ignored one, else the last ignored', () => {
    const ignored = signal({ id: 'i', ignored: 'NO_SERVICE' });
    const newest = signal({ id: 'n', ignored: 'UNREADABLE' });
    const first = signal({ id: 'a' });
    expect(firstSignal([newest, signal({ id: 'b' }), ignored, first])).toBe(first);
    expect(firstSignal([newest, ignored])).toBe(newest);
    expect(firstSignal([])).toBeUndefined();
  });
});
