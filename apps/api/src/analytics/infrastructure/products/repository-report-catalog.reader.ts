import type { DirectoryEscalationNames } from '../../../escalations/infrastructure/escalation-names.js';
import type { CustomFieldCatalogRepository } from '../../../products/domain/custom-field-catalog.repository.js';
import { CustomFieldSource, CustomFieldType } from '../../../products/domain/custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition } from '../../../products/domain/custom-field-catalog.js';
import type { ProductGroup } from '../../../products/domain/product-group.js';
import type { OrganizationCustomFieldCatalogRepository } from '../../../products/domain/organization-custom-field-catalog.repository.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AgentNamesDirectory } from '../../../ticketing/application/ports/agent.directory.js';
import type { ProductNameReader } from '../../application/ports/product-name.reader.js';
import type { ReportCatalogReader, ReportFieldDefinition, ReportNamedDimension } from '../../application/ports/report-catalog.reader.js';
import type { ReportCompanyNames } from '../../application/ports/report-company-names.js';
import type { ResolutionCatalogReader } from '../../application/ports/resolution-catalog.reader.js';
import type { StatusNamesLookup } from '../../application/ports/status-names.lookup.js';
import type { ReportedProducts } from '../../application/reported-products.js';

export interface ReportCatalogDeps {
  readonly statuses: StatusNamesLookup;
  readonly catalog: ResolutionCatalogReader;
  readonly products: ProductNameReader;
  readonly agents: AgentNamesDirectory;
  readonly companies: ReportCompanyNames;
  readonly teams: Pick<DirectoryEscalationNames, 'teamsOf'>;
  readonly fields: Pick<CustomFieldCatalogRepository, 'findByProduct'>;
  readonly organization: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>;
  readonly groups: { findAll(): Promise<ReadonlyArray<Pick<ProductGroup, 'id' | 'name' | 'aliases'>>> };
}

type Names = ReadonlyMap<string, string>;
const only = (names: Names, ids: readonly string[]): Names => new Map(ids.flatMap((id) => (names.has(id) ? [[id, names.get(id) as string] as const] : [])));

/** ADR-0192: the names of a report, asked of the contexts that own them. Each product has one document per catalog, so a card reads one of each kind it names. */
export class RepositoryReportCatalogReader implements ReportCatalogReader {
  constructor(private readonly deps: ReportCatalogDeps) {}

  async namesOf(products: ReportedProducts, by: ReportNamedDimension, ids: readonly string[]): Promise<Names> {
    switch (by) {
      case 'STATUS':
        return this.inEach(products, ids, (productId) => this.deps.statuses.namesOf(productId));
      case 'TOPIC':
        return this.inEach(products, ids, (productId) => this.deps.catalog.topicNamesOf(productId));
      case 'TAG':
        return this.inEach(products, ids, (productId) => this.deps.catalog.tagNamesOf(productId));
      case 'ASSIGNEE':
        return this.deps.agents.displayNamesOf(ids);
      case 'COMPANY':
        return this.deps.companies.namesOf(ids);
      case 'PRODUCT_GROUP':
        return only(new Map((await this.deps.groups.findAll()).map(({ id, name }) => [id, name])), ids);
      case 'ALIAS':
        return only(new Map((await this.deps.groups.findAll()).flatMap(({ name, aliases }) => aliases.map(({ id, label }) => [id, `${label} · ${name}`] as const))), ids);
      case 'TEAM':
        return this.teamNames(products, ids);
      case 'PRODUCT':
        return this.deps.products.namesOf(ids);
      case 'OWN_PRODUCT':
        return this.deps.products.namesOf(ids.filter((id) => products.productIds.includes(id)));
    }
  }

  async fieldOf({ scope, productIds }: ReportedProducts, fieldId: string): Promise<Option<ReportFieldDefinition>> {
    const organization = await this.deps.organization.currentDefinitions();
    if (scope === 'ORGANIZATION') return groupingField(organization.find(({ id }) => id === fieldId));
    const [productId] = productIds;
    const catalog = productId === undefined ? None : await this.deps.fields.findByProduct(productId);
    if (catalog.isNone()) return None;
    const field = catalog.unwrap().field(fieldId, organization);
    // A field merged into one of the organization keeps no ticket (ADR-0120 §5): the card has to name the other one.
    return field?.mergedInto === undefined ? groupingField(field) : None;
  }

  private async inEach({ productIds }: ReportedProducts, ids: readonly string[], namesOf: (productId: string) => Promise<Names>): Promise<Names> {
    return only(new Map((await Promise.all(productIds.map(namesOf))).flatMap((names) => [...names])), ids);
  }

  private async teamNames({ scope }: ReportedProducts, ids: readonly string[]): Promise<Names> {
    const teams = await this.deps.teams.teamsOf(ids);
    if (scope === 'PRODUCT') return new Map([...teams].map(([id, { name }]) => [id, name]));
    const products = await this.deps.products.namesOf([...new Set([...teams.values()].map(({ productId }) => productId))]);
    return new Map([...teams].map(([id, { name, productId }]) => [id, products.has(productId) ? `${name} (${products.get(productId) as string})` : name]));
  }
}

/** A field that can group a report: of a list or a checkbox (ADR-0192 §3). */
function groupingField(field: Pick<AdoptableCustomFieldDefinition, 'type' | 'label' | 'source' | 'options'> | undefined): Option<ReportFieldDefinition> {
  if (field === undefined) return None;
  const { type, label, source, options } = field;
  if (type !== CustomFieldType.SELECT && type !== CustomFieldType.MULTI_SELECT && type !== CustomFieldType.CHECKBOX) return None;
  return Some({ name: label, type, options: source === CustomFieldSource.HOST ? null : new Map(options.map((option) => [option.value, option.label])) });
}
