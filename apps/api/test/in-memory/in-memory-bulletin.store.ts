import type { AlertedIncident, AlertedIncidents } from '../../src/bulletins/application/ports/alerted-incidents.js';
import type { BulletinLabel, BulletinReader, PastBulletins } from '../../src/bulletins/application/ports/bulletin.reader.js';
import { Bulletin } from '../../src/bulletins/domain/bulletin.js';
import type { BulletinSnapshot } from '../../src/bulletins/domain/bulletin.js';
import type { BulletinRepository } from '../../src/bulletins/domain/bulletin.repository.js';
import type { IncidentAlerts, OpenIncident } from '../../src/bulletins/domain/incident-alerts.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

const isIn = (which: PastBulletins, { closedAt, discarded }: BulletinSnapshot): boolean => (which === 'CLOSED' ? closedAt !== null : discarded?.into === null);
const listed = (row: BulletinSnapshot): BulletinSnapshot => ({ ...row, updates: row.updates.slice(-1) });

/** Same contract as the Mongo store: the bulletins of each organization, optimistic concurrency on each of them. */
export class InMemoryBulletinStore implements BulletinRepository, BulletinReader, AlertedIncidents {
  private readonly rows = new TenantRows<BulletinSnapshot>();
  private readonly alerts = new TenantRows<IncidentAlerts>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Bulletin>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Bulletin.fromSnapshot(row)));
  }

  save(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>> {
    const snapshot = bulletin.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Bulletin', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...bulletin.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  names(componentId: string): Promise<boolean> {
    return Promise.resolve(this.rows.values().some((row) => row.components.some((c) => c.componentId === componentId)));
  }

  async countDrafts(by: 'PEOPLE' | 'MONITORING'): Promise<number> {
    return (await this.drafts()).filter((row) => (row.createdBy === null) === (by === 'MONITORING')).length;
  }

  openIncidents(): Promise<readonly OpenIncident[]> {
    const open = this.newest((row) => row.kind === 'INCIDENT' && row.closedAt === null && row.discarded === null);
    return Promise.resolve(
      open.map(({ id, components }) => {
        const alerts = this.alerts.get(id);
        return { id, componentIds: components.map((c) => c.componentId), services: (alerts?.services ?? []).map(({ name }) => name), ignored: alerts?.ignored ?? [] };
      }),
    );
  }

  async findAlerted(bulletinId: string): Promise<Option<AlertedIncident>> {
    return (await this.findById(bulletinId)).map((bulletin) => ({ bulletin, alerts: this.alerts.get(bulletinId) ?? null }));
  }

  keepAlerts(bulletinId: string, alerts: IncidentAlerts | null): Promise<void> {
    if (alerts === null) this.alerts.delete(bulletinId);
    else if (this.rows.get(bulletinId) !== undefined) this.alerts.set(bulletinId, alerts);
    return Promise.resolve();
  }

  alertsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, IncidentAlerts>> {
    return Promise.resolve(new Map(bulletinIds.flatMap((id) => { const alerts = this.alerts.get(id); return alerts === undefined ? [] : [[id, alerts] as const]; })));
  }

  async open(): Promise<readonly BulletinSnapshot[]> {
    return (await this.openInFull()).map(listed);
  }

  openInFull(): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.publishedAt !== null && row.closedAt === null));
  }

  drafts(): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.publishedAt === null && row.discarded === null).map(listed));
  }

  closedSince(since: Date): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.closedAt !== null && row.closedAt >= since));
  }

  pastPage(which: PastBulletins, { limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => isIn(which, row) && (after === undefined || row.id < after)).slice(0, limit).map(listed));
  }

  countPast(which: PastBulletins): Promise<number> {
    return Promise.resolve(this.newest((row) => isIn(which, row)).length);
  }

  labelsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, BulletinLabel>> {
    return Promise.resolve(new Map(this.newest(({ id }) => bulletinIds.includes(id)).map(({ id, title, components }) => [id, { title, components: components.length }])));
  }

  clear(): void {
    this.rows.clear();
    this.alerts.clear();
    this.outbox.length = 0;
  }

  private newest(matches: (row: BulletinSnapshot) => boolean): BulletinSnapshot[] {
    return this.rows.values().filter(matches).sort((a, b) => (a.id < b.id ? 1 : -1));
  }
}
