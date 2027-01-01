import type { DisclosedIncident, PersonDataSource } from '../../../privacy/application/ports/person-data.js';
import type { BulletinCustomers } from '../../application/ports/bulletin-customers.js';
import type { BulletinReader } from '../../application/ports/bulletin.reader.js';

/** ADR-0191 §3: the incidents each contact said «Me pasa lo mismo» of. Only the title of a bulletin goes out: its updates are for whoever it reaches (ADR-0173). */
export class BulletinPersonDataSource implements PersonDataSource<'bulletins'> {
  readonly context = 'bulletins';

  constructor(
    private readonly customers: Pick<BulletinCustomers, 'saidBy'>,
    private readonly bulletins: Pick<BulletinReader, 'labelsOf'>,
  ) {}

  async read(contactIds: readonly string[]): Promise<readonly DisclosedIncident[]> {
    const said = await this.customers.saidBy(contactIds);
    const labels = await this.bulletins.labelsOf([...new Set(said.map(({ bulletinId }) => bulletinId))]);
    return said.map(({ bulletinId, at }) => ({ title: labels.get(bulletinId)?.title || null, at })); // empty while nobody titled it
  }
}
