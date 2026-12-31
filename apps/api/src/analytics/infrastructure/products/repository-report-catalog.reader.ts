import type { EscalationNames } from '../../../escalations/application/ports/escalation-names.js';
import type { CustomFieldCatalogRepository } from '../../../products/domain/custom-field-catalog.repository.js';
import { CustomFieldSource, CustomFieldType } from '../../../products/domain/custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogRepository } from '../../../products/domain/organization-custom-field-catalog.repository.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AgentNamesDirectory } from '../../../ticketing/application/ports/agent.directory.js';
import type { ProductNameReader } from '../../application/ports/product-name.reader.js';
import type { ReportCatalogReader, ReportFieldDefinition, ReportNamedDimension } from '../../application/ports/report-catalog.reader.js';
import type { ReportCompanyNames } from '../../application/ports/report-company-names.js';
import type { ResolutionCatalogReader } from '../../application/ports/resolution-catalog.reader.js';
import type { StatusNamesLookup } from '../../application/ports/status-names.lookup.js';

export interface ReportCatalogDeps {
  readonly statuses: StatusNamesLookup;
  readonly catalog: ResolutionCatalogReader;
  readonly products: ProductNameReader;
  readonly agents: AgentNamesDirectory;
  readonly companies: ReportCompanyNames;
  readonly teams: Pick<EscalationNames, 'teamNames'>;
  readonly fields: Pick<CustomFieldCatalogRepository, 'findByProduct'>;
  readonly organization: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>;
}

type Names = ReadonlyMap<string, string>;
const only = (names: Names, ids: readonly string[]): Names => new Map(ids.flatMap((id) => (names.has(id) ? [[id, names.get(id) as string] as const] : [])));

/** ADR-0192: the names of a report, asked of the contexts that own them. Each product has one document per catalog, so a card reads one of each kind it names. */
export class RepositoryReportCatalogReader implements ReportCatalogReader {
  constructor(private readonly deps: ReportCatalogDeps) {}

  async namesOf(productId: string, by: ReportNamedDimension, ids: readonly string[]): Promise<Names> {
    switch (by) {
      case 'STATUS':
        return only(await this.deps.statuses.namesOf(productId), ids);
      case 'TOPIC':
        return only(await this.deps.catalog.topicNamesOf(productId), ids);
      case 'TAG':
        return only(await this.deps.catalog.tagNamesOf(productId), ids);
      case 'ASSIGNEE':
        return this.deps.agents.displayNamesOf(ids);
      case 'COMPANY':
        return this.deps.companies.namesOf(ids);
      case 'TEAM':
        return this.deps.teams.teamNames(ids);
      case 'PRODUCT':
        return this.deps.products.namesOf(ids);
    }
  }

  async fieldOf(productId: string, fieldId: string): Promise<Option<ReportFieldDefinition>> {
    const catalog = await this.deps.fields.findByProduct(productId);
    if (catalog.isNone()) return None;
    const field = catalog.unwrap().field(fieldId, await this.deps.organization.currentDefinitions());
    // A field merged into one of the organization keeps no ticket (ADR-0120 §5): the card has to name the other one.
    if (field === undefined || field.mergedInto !== undefined) return None;
    const { type, label, source, options } = field;
    if (type !== CustomFieldType.SELECT && type !== CustomFieldType.MULTI_SELECT && type !== CustomFieldType.CHECKBOX) return None;
    return Some({ name: label, type, options: source === CustomFieldSource.HOST ? null : new Map(options.map((option) => [option.value, option.label])) });
  }
}
