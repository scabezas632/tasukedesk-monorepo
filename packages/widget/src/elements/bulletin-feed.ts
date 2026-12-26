import type { ReactiveControllerHost } from 'lit';
import type { CustomerBulletin, CustomerBulletinList } from '@tasuke/sdk';
import type { WidgetApi } from '../api/widget-api.js';
import { VisiblePoller } from './visible-poller.js';

/** ADR-0173 §4: the bulletins are read again this often while the view that shows them is on screen. */
export const BULLETINS_EVERY_MS = 60_000;

/** What was read through a connection, shared by the views of it: the next one shows it at once, and a bulletin is announced once. */
interface Known {
  items: readonly CustomerBulletin[];
  readonly announced: Set<string>;
  reading: Promise<void> | undefined;
}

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
    void this.read();
  }

  async read(): Promise<void> {
    const api = this.api;
    if (api === undefined || !this.wanted()) return;
    let known = knownBy.get(api);
    if (known === undefined) {
      known = { items: [], announced: new Set(), reading: undefined };
      knownBy.set(api, known);
    }
    const entry = known;
    entry.reading ??= api
      .request((client) => client.customerBulletinsList())
      .then((list) => {
        if (isList(list)) entry.items = list.items.filter(isDrawn);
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
}
