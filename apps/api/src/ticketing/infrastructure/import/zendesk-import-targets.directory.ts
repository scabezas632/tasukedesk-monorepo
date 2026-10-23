import type { SupportMailboxRepository } from '../../../email/domain/support-mailbox.repository.js';
import type { TeamReader } from '../../../products/application/ports/team.reader.js';
import type { StatusCatalogRepository } from '../../../products/domain/status-catalog.repository.js';
import type { TriageDirectory } from '../../application/ports/triage.directory.js';
import type { ZendeskImportTarget, ZendeskImportTargetDirectory } from '../../application/ports/zendesk-import-target.directory.js';

const PAGE = 100;

export interface ZendeskImportTargetSources {
  /** The products of the organization that take tickets (the rule of `ProductReadiness`: active, with their help desk). */
  readonly products: TriageDirectory;
  readonly teams: Pick<TeamReader, 'page'>;
  readonly catalogs: Pick<StatusCatalogRepository, 'findByProduct'>;
  readonly mailboxes: Pick<SupportMailboxRepository, 'findByProduct'>;
}

/**
 * `ZendeskImportTargetDirectory` over the configuration of the organization in progress (ADR-0079 §3): each product that takes tickets, the addresses of its support
 * mailbox while it is connected (a product has at most one, ADR-0048 §8), every team (a page at a time) and the statuses that are not archived. Names and ids
 * only: never the members of a team.
 */
export class ConfiguredZendeskImportTargets implements ZendeskImportTargetDirectory {
  constructor(private readonly sources: ZendeskImportTargetSources) {}

  async targets(): Promise<readonly ZendeskImportTarget[]> {
    const products = await this.sources.products.productsForTriage();
    return Promise.all(
      products.map(async (product): Promise<ZendeskImportTarget> => {
        const [mailboxes, teams, statuses] = await Promise.all([this.mailboxesOf(product.productId), this.teamsOf(product.productId), this.statusesOf(product.productId)]);
        return { productId: product.productId, name: product.name, prefix: product.prefix, mailboxes, teams, statuses };
      }),
    );
  }

  private async mailboxesOf(productId: string): Promise<ZendeskImportTarget['mailboxes']> {
    const found = await this.sources.mailboxes.findByProduct(productId);
    return found.isSome() && found.unwrap().isConnected ? found.unwrap().addresses() : [];
  }

  private async teamsOf(productId: string): Promise<ZendeskImportTarget['teams']> {
    const teams: Array<{ id: string; name: string }> = [];
    let after: string | undefined;
    for (;;) {
      const rows = await this.sources.teams.page({ productId, limit: PAGE, ...(after === undefined ? {} : { after }) });
      teams.push(...rows.map(({ id, name }) => ({ id, name })));
      if (rows.length < PAGE) return teams;
      after = rows.at(-1)?.id;
    }
  }

  private async statusesOf(productId: string): Promise<ZendeskImportTarget['statuses']> {
    const found = await this.sources.catalogs.findByProduct(productId);
    if (found.isNone()) return [];
    return found
      .unwrap()
      .toSnapshot()
      .statuses.filter((status) => !status.archived)
      .map(({ id, name, category }) => ({ id, name, category }));
  }
}
