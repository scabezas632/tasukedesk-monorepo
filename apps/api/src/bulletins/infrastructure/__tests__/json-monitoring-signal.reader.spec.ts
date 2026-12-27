import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { JsonMonitoringSignalReader } from '../json-monitoring-signal.reader.js';

/** What each program really sent to a webhook, one message per moment of the same alerts (a synthetic rule; only the address of the program was changed). */
const sent = (file: string) => JSON.parse(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8')) as Record<string, object>;
const alertmanager = sent('alertmanager-0.35.1.json');
const grafana = sent('grafana-13.3.2.json');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('the reader of the signals (ADR-0173 §6)', () => {
  const reader = new JsonMonitoringSignalReader();
  const readText = (text: string, label = 'service') => reader.read(new TextEncoder().encode(text), label);
  const read = (body: unknown, label?: string) => readText(JSON.stringify(body), label);

  describe('the original format of Alertmanager and Grafana', () => {
    it.each([
      ['a group that fires', alertmanager['firing'], 'firing', ['invoices-api']],
      ['one more alert in it', alertmanager['twoFiring'], 'firing', ['invoices-api', 'payments-api']],
      ['one of the two that recovered', alertmanager['oneRecovered'], 'firing', ['payments-api']],
      ['the last one that recovered', alertmanager['resolved'], 'resolved', ['payments-api']],
      ['Grafana, with one of the two recovered', grafana['oneRecovered'], 'firing', ['payments-api']],
    ])('reads %s', (_, body, word, services) => {
      expect(read(body)).toMatchObject({ word, services });
    });

    it('names the alert by its group, the same one from beginning to end', () => {
      const group = '{}:{alertname="HighErrorRate"}';
      for (const body of Object.values(alertmanager)) expect(read(body)?.alert).toEqual({ hash: sha256(group), shown: group });
    });

    it('takes the service from the label of the connection', () => {
      expect(read(alertmanager['twoFiring'], 'alertname')?.services).toEqual(['HighErrorRate']);
      for (const none of ['app', 'constructor', '__proto__']) expect(read(alertmanager['twoFiring'], none)?.services).toEqual([]);
    });
  });

  describe('the own format', () => {
    it.each([
      ['a list', ['invoices-api', 'payments-api'], ['invoices-api', 'payments-api']],
      ['one text', 'invoices-api', ['invoices-api']],
      ['lists inside the list', [['a', 'b'], 'c'], ['a', 'b', 'c']],
      ['numbers, repeated and empty ones', [7, ' a ', 'a', '', '  '], ['7', 'a']],
      ['what is not a name', [null, { name: 'a' }, true], []],
      ['nothing', undefined, []],
      ['a long name', ['x'.repeat(201)], ['x'.repeat(200)]],
      ['too many', Array.from({ length: 101 }, (_, i) => `s${i}`), Array.from({ length: 100 }, (_, i) => `s${i}`)],
      ['a list that never ends, of which it reads a thousand', [...Array<string>(999).fill('a'), 'b', 'c'], ['a', 'b']],
    ])('reads the services of %s', (_, services, expected) => {
      expect(read({ externalId: 'issue-1', signal: 'ACTIVATED', services })).toEqual({ alert: { hash: sha256('issue-1'), shown: 'issue-1' }, word: 'ACTIVATED', services: expected });
    });

    it('takes a number as an identifier, and tells two long ones apart although it shows them cut', () => {
      const [one, other, number] = [`${'x'.repeat(300)}1`, `${'x'.repeat(300)}2`, 42].map((externalId) => read({ externalId, signal: 'fired', services: 'a' })?.alert);
      expect([one?.shown, other?.shown, number]).toEqual(['x'.repeat(300), 'x'.repeat(300), { hash: sha256('42'), shown: '42' }]);
      expect(one?.hash).not.toBe(other?.hash);
    });

    it('takes the digits of a long number as they were written, so two alerts never look the same', () => {
      const shown = ['1234567890123456789', '1234567890123456790', '1.50', '1e400'].map((number) => readText(`{"externalId":${number},"signal":"fired","services":[${number}]}`));
      expect(shown.map((read) => [read?.alert.shown, read?.services[0]])).toEqual(['1234567890123456789', '1234567890123456790', '1.50', '1e400'].map((number) => [number, number]));
    });

    it('cuts a long word', () => {
      expect(read({ externalId: '1', signal: 'x'.repeat(61), services: 'a' })?.word).toBe('x'.repeat(60));
    });
  });

  it('reads a message that begins with a byte order mark', () => {
    expect(readText('\uFEFF{"externalId":"1","signal":"fired","services":"a"}')).toMatchObject({ services: ['a'] });
  });

  it.each([
    ['nothing', ''],
    ['what is not JSON', 'signal=fired'],
    ['a list', '[]'],
    ['null', 'null'],
    ['an object with neither format', '{"text":"High error rate"}'],
    ['one without an identifier', '{"signal":"fired","services":["a"]}'],
    ['an empty identifier', '{"externalId":" ","signal":"fired","services":["a"]}'],
    ['an identifier of control characters', '{"externalId":"\\u0000","signal":"fired","services":["a"]}'],
    ['a group that is named with them', '{"groupKey":"\\u0001\\u007f","status":"firing","alerts":[]}'],
    ['one without a word', '{"externalId":"1","services":["a"]}'],
    ['an empty word', '{"externalId":"1","signal":"","services":["a"]}'],
    ['a group without its alerts', '{"groupKey":"g","status":"firing"}'],
  ])('cannot read %s', (_, text) => {
    expect(readText(text)).toBeUndefined();
  });
});
