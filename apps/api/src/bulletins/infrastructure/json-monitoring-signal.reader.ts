import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MonitoringSignalReader } from '../application/ports/monitoring-signal.reader.js';
import { MAX_SERVICE_NAME, MAX_SHOWN_IDENTIFIER, MAX_SIGNAL_SERVICES, MAX_SIGNAL_WORD, plainText, signalKindOf } from '../domain/monitoring-signal.js';
import type { SignalContent } from '../domain/monitoring-signal.js';

/** Some templates write a number where a text goes. */
const text = z.union([z.string(), z.number().transform(String)]);

/** Our own format, for every tool whose message can be edited. Some variables of the tools are lists, so `services` may be a text, a list or a list of lists. */
const ownFormat = z.object({ externalId: text, signal: text, services: z.unknown().optional() });

/** What Alertmanager and Grafana send as it comes (checked with 0.35.1 and 13.3.2): a group of alerts, each with its labels. Whatever else they say is not read. */
const originalFormat = z.object({ groupKey: text, status: text, alerts: z.array(z.object({ status: text, labels: z.record(z.string(), z.unknown()) })) });

function jsonOf(message: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(message));
  } catch {
    return undefined;
  }
}

/** The names among `values`, in their order, without the empty and the repeated ones. */
function servicesOf(values: readonly unknown[]): readonly string[] {
  const names = values.map((value) => text.safeParse(value)).flatMap((read) => (read.success ? [plainText(read.data, MAX_SERVICE_NAME)] : []));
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
