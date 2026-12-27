import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MonitoringSignalReader } from '../application/ports/monitoring-signal.reader.js';
import { MAX_SERVICE_NAME, MAX_SHOWN_IDENTIFIER, MAX_SIGNAL_SERVICES, MAX_SIGNAL_WORD, plainText, signalKindOf } from '../domain/monitoring-signal.js';
import type { SignalContent } from '../domain/monitoring-signal.js';

/** How many elements of a list are looked at. One may repeat a name thousands of times. */
const MAX_LOOKED_AT = 1_000;

/** Our own format, for every tool whose message can be edited. Some variables of the tools are lists, so `services` may be a text, a list or a list of lists. */
const ownFormat = z.object({ externalId: z.string(), signal: z.string(), services: z.unknown().optional() });

/** What Alertmanager and Grafana send as it comes (checked with 0.35.1 and 13.3.2): a group of alerts, each with its labels. Whatever else they say is not read. */
const originalFormat = z.object({ groupKey: z.string(), status: z.string(), alerts: z.array(z.object({ status: z.string(), labels: z.record(z.string(), z.unknown()) })) });

/** A number, as the message writes it. Some templates put one where a text goes, and as a number a long identifier loses its last digits: two alerts would look the same. */
const asWritten = (_key: string, value: unknown, context?: { readonly source?: string }): unknown => (typeof value === 'number' ? context?.source : value);

function jsonOf(message: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(message), asWritten);
  } catch {
    return undefined;
  }
}

/** The names among `values`, in their order, without the empty and the repeated ones. */
function servicesOf(values: readonly unknown[]): readonly string[] {
  const names = values.slice(0, MAX_LOOKED_AT).flatMap((value) => (typeof value === 'string' ? [plainText(value, MAX_SERVICE_NAME)] : []));
  return [...new Set(names.filter((name) => name !== ''))].slice(0, MAX_SIGNAL_SERVICES);
}

function contentOf(identifier: string, said: string, services: readonly unknown[]): SignalContent | undefined {
  const whole = identifier.trim();
  const [shown, word] = [plainText(whole, MAX_SHOWN_IDENTIFIER), plainText(said, MAX_SIGNAL_WORD)];
  if (shown === '' || word === '') return undefined;
  return { alert: { hash: createHash('sha256').update(whole).digest('hex'), shown }, word, services: servicesOf(services) };
}

/** Reads a signal by its shape, whatever the tool of its connection (ADR-0173 §6): somebody may have edited the message, or not. */
export class JsonMonitoringSignalReader implements MonitoringSignalReader {
  read(message: Uint8Array, serviceLabel: string): SignalContent | undefined {
    const json = jsonOf(message);
    const own = ownFormat.safeParse(json);
    if (own.success) return contentOf(own.data.externalId, own.data.signal, [own.data.services].flat(2));
    const original = originalFormat.safeParse(json);
    if (!original.success) return undefined;
    const { groupKey, status, alerts } = original.data;
    // A group keeps firing while one of its alerts does, and names beside it the ones that just recovered: only those that fire say what fails.
    const saying = signalKindOf(status) === 'FIRED' ? alerts.filter((alert) => signalKindOf(alert.status) === 'FIRED') : alerts;
    return contentOf(groupKey, status, saying.map(({ labels }) => (Object.hasOwn(labels, serviceLabel) ? labels[serviceLabel] : undefined)));
  }
}
