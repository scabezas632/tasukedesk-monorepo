import type { ReactiveControllerHost } from 'lit';
import { TasukeApiError } from '@tasuke/sdk';
import type { CustomerBulletin, CustomerBulletinList } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { MessageKey } from '../i18n/messages.js';
import { VisiblePoller } from './visible-poller.js';

/** ADR-0173 §4: the bulletins are read again this often while the view that shows them is on screen. */
export const BULLETINS_EVERY_MS = 60_000;

/** What was read through a connection, shared by the views of it: the next one shows it at once, and a bulletin is announced once. */
interface Known {
  items: readonly CustomerBulletin[];
  readonly announced: Set<string>;
  /** The incidents the customer said «Me pasa lo mismo» of here: a reading that began before does not take it back. */
  readonly said: Set<string>;
  reading: Promise<void> | undefined;
}

const withSaid = ({ said }: Known, items: readonly CustomerBulletin[]): readonly CustomerBulletin[] =>
  items.map((item) => (said.has(item.id) ? { ...item, affected: true } : item));

const knownBy = new WeakMap<WidgetApi, Known>();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): boolean => typeof value === 'string';

/** Whether an answer is the list this version reads. Stages and impacts may be new ones (clients tolerate new enum values). */
function isList(value: unknown): value is CustomerBulletinList {
  return (
    isRecord(value) &&
    Array.isArray(value['items']) &&
    value['items'].every(
      (item: unknown) =>
        isRecord(item) &&
        [item['id'], item['kind'], item['title']].every(isText) &&
        [item['startedAt'], item['closedAt']].every((at) => at === null || isText(at)) &&
        Array.isArray(item['components']) &&
        item['components'].every((component: unknown) => isRecord(component) && isText(component['name'])) &&
        Array.isArray(item['updates']) &&
        item['updates'].every((update: unknown) => isRecord(update) && [update['id'], update['text'], update['at']].every(isText)),
    )
  );
}

/** What this version draws: the incidents, and the maintenances that say when they are. A kind that a newer API adds is not drawn as one of them. */
function isDrawn({ kind, schedule }: CustomerBulletin): boolean {
  if ((kind as string) === 'INCIDENT') return true;
  return (kind as string) === 'MAINTENANCE' && isRecord(schedule) && [schedule['startsAt'], schedule['endsAt']].every(isText);
}

interface BulletinHost extends ReactiveControllerHost {
  readonly checkVisibility?: () => boolean;
}

/**
 * The published incidents and maintenances one element shows (ADR-0173 §4), in the API's order: read when it connects and every minute while it is on screen. A reading that fails
 * says nothing and keeps what was there.
 */
export class BulletinFeed {
  /** What to show. */
  items: readonly CustomerBulletin[] = [];
  /** The open ones that the last reading that brought new ones found for the first time: what the element announces. */
  fresh: readonly CustomerBulletin[] = [];
  private api: WidgetApi | undefined;
  /** The incidents whose «Me pasa lo mismo» is on its way, or why it could not be said. */
  private readonly saying = new Map<string, 'sending' | MessageKey>();

  constructor(
    private readonly host: BulletinHost,
    /** Whether the element shows them at all now. */
    private readonly wanted: () => boolean,
  ) {
    // A view left mounted in a closed panel, or hidden by its host, reads nothing.
    new VisiblePoller(host, () => (this.host.checkVisibility?.() === false ? undefined : this.read()), BULLETINS_EVERY_MS);
  }

  /** The connection of the element: nothing read through another one stays. */
  connect(api: WidgetApi | undefined): void {
    this.api = api;
    this.items = api === undefined ? [] : (knownBy.get(api)?.items ?? []);
    this.fresh = [];
    this.saying.clear();
    void this.read();
  }

  async read(): Promise<void> {
    const api = this.api;
    if (api === undefined || !this.wanted()) return;
    let known = knownBy.get(api);
    if (known === undefined) {
      known = { items: [], announced: new Set(), said: new Set(), reading: undefined };
      knownBy.set(api, known);
    }
    const entry = known;
    entry.reading ??= api
      .request((client) => client.customerBulletinsList())
      .then((list) => {
        if (isList(list)) entry.items = withSaid(entry, list.items.filter(isDrawn));
      })
      .catch(() => undefined) // nothing is said: the next reading tries again
      .finally(() => {
        entry.reading = undefined;
      });
    await entry.reading;
    if (this.api !== api) return;
    this.items = entry.items;
    const fresh = entry.items.filter((item) => item.closedAt === null && !entry.announced.has(item.id));
    for (const item of fresh) entry.announced.add(item.id);
    if (fresh.length > 0) this.fresh = fresh;
    this.host.requestUpdate();
  }

  /** Whether «Me pasa lo mismo» of an incident is on its way, or why it could not be said. */
  sayingOf(id: string): 'sending' | MessageKey | undefined {
    return this.saying.get(id);
  }

  /**
   * «Me pasa lo mismo» (ADR-0173 §4). An incident that no longer takes it is read again, and what is then on screen says why; a failure is told only while it can still be said. Answers
   * whether there is nothing left to press.
   */
  async sayAffected(id: string): Promise<boolean> {
    const api = this.api;
    const entry = api === undefined ? undefined : knownBy.get(api);
    if (api === undefined || entry === undefined || this.saying.get(id) === 'sending') return false;
    this.saying.set(id, 'sending');
    this.host.requestUpdate();
    let reason: MessageKey | undefined;
    try {
      await api.request((client) => client.customerBulletinsMarkAffected(id));
      entry.said.add(id);
      entry.items = withSaid(entry, entry.items);
    } catch (error) {
      reason = errorKeyOf(error);
      if (error instanceof TasukeApiError && (error.status === 404 || error.status === 409)) {
        await entry.reading; // it may have begun before the incident changed
        await this.read();
      }
    }
    if (this.api !== api) return false;
    this.items = entry.items;
    const done = reason === undefined || !this.items.some((item) => item.id === id && item.closedAt === null);
    if (done || reason === undefined) this.saying.delete(id);
    else this.saying.set(id, reason);
    this.host.requestUpdate();
    return done;
  }
}
