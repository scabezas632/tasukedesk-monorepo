import type { FileCategory } from '../../shared/kernel/file-category.js';
import type { ProductReplySettings, ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import type { ProductTeamDirectory } from '../../ticketing/application/ports/product-team.directory.js';
import type { ProductIntake, ProductIntakeDirectory } from '../../ticketing/application/ports/product-intake.directory.js';
import type { ProductActivityDirectory } from '../../ticketing/application/ports/product-activity.directory.js';
import type { StatusDirectory } from '../../ticketing/application/ports/status.directory.js';
import type { CompanyTagDirectory } from '../../ticketing/application/ports/company-tag.directory.js';
import type { TagDirectory } from '../../ticketing/application/ports/tag.directory.js';
import type { TeamDirectory } from '../../ticketing/application/ports/team.directory.js';
import type { TopicDirectory } from '../../ticketing/application/ports/topic.directory.js';
import type { TicketAlias, TicketAliasDirectory } from '../../ticketing/application/ports/ticket-alias.directory.js';
import type { WidgetOriginDirectory, WidgetOriginOwner } from '../../ticketing/application/ports/widget-origin.directory.js';
import type { CustomFieldFormDirectory, CustomFieldFormQuery } from '../../ticketing/application/ports/custom-field-form.directory.js';
import type { CustomFieldCatalogField, CustomFieldForm, CustomFieldFormEntry } from '../../ticketing/domain/ticket-custom-fields.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { CustomFieldSource } from '../domain/custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from '../domain/custom-field-catalog.js';
import { contextValueOf } from '../domain/custom-field-context.js';
import { checkCustomFieldValue, resolveCustomFieldForm } from '../domain/custom-field-form.js';
import type { FormTopic } from '../domain/custom-field-form.js';
import type { InternalRequestTargetDirectory } from '../../ticketing/application/ports/internal-request-target.directory.js';
import type { TriageDirectory, TriageProduct } from '../../ticketing/application/ports/triage.directory.js';
import type { CompanyTagAssignments } from '../application/ports/company-tag-assignments.js';
import type { ProductReader } from '../application/ports/product.reader.js';
import type { TransitionRule, TransitionValidatorName, WorkflowDirectory } from '../../ticketing/application/ports/workflow.directory.js';
import type { WorkflowMigrationDirectory, WorkflowMigrationSource } from '../../ticketing/application/ports/workflow-migration.directory.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductReadiness } from '../application/product-readiness.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import { SyncRole } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';

// What the ticketing context asks of products (ADR-0020, ADR-0025, ADR-0027). Each class answers one port of ticketing from the
// aggregates of this context, so ticketing never imports their domain. An id that is not an id never reaches a store (the BSON
// conversion would throw on it): it is "not found", and any spelling of a valid one finds its row.

/** Is the product ready to take a ticket, who owns its tickets, and where they start. The rule of readiness stays in `ProductReadiness`: it is asked, not copied. */
export class ProductsIntakeDirectory implements ProductIntakeDirectory {
  constructor(
    private readonly readiness: ProductReadiness,
    private readonly products: ProductRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly workflows: WorkflowRepository,
  ) {}

  async intakeFor(productId: string): Promise<Option<ProductIntake>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None;
    const ownerTeamId = await this.readiness.helpDeskTeamId(id); // None unless the product exists, is active and has its level-1 team
    if (ownerTeamId.isNone()) return None;
    const [product, catalog, workflow] = [await this.products.findById(id), await this.catalogs.findByProduct(id), await this.workflows.findCurrent(id)];
    if (product.isNone() || catalog.isNone() || workflow.isNone()) return None; // a product that did not come out of `CreateProduct` (ADR-0027)
    return Some({
      productId: id,
      prefix: product.unwrap().toSnapshot().prefix,
      ownerTeamId: ownerTeamId.unwrap(),
      statusId: catalog.unwrap().toSnapshot().defaultNewStatusId,
      workflowVersion: workflow.unwrap().number,
    });
  }
}

/** ADR-0115 §4: a product its organization deactivated. An unknown one, or an id that is not one, is not inactive: it is no product at all. */
export class ProductsActivityDirectory implements ProductActivityDirectory {
  constructor(private readonly products: ProductRepository) {}

  async isInactive(productId: string): Promise<boolean> {
    const id = canonicalUuid(productId);
    if (id === undefined) return false;
    const found = await this.products.findById(id);
    return found.isSome() && !found.unwrap().active;
  }
}

/**
 * A topic of a ticket is an ACTIVE topic of the ticket's product, at any level of its tree (ADR-0042: any node is selectable): another product's, an archived one and an
 * unknown one are not available.
 */
export class ProductsTopicDirectory implements TopicDirectory {
  constructor(private readonly trees: TopicTreeRepository) {}

  async isActiveTopicOf(productId: string, topicId: string): Promise<boolean> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || id === undefined) return false;
    const found = await this.trees.findByProduct(product);
    return found.isSome() && found.unwrap().isActive(id);
  }

  async subtreeOf(topicId: string): Promise<readonly string[]> {
    const id = canonicalUuid(topicId);
    if (id === undefined) return [];
    const found = await this.trees.findByTopic(id);
    return found.isSome() ? found.unwrap().subtreeOf(id) : [];
  }
}

/**
 * ADR-0116 §9, §10: the alias a customer of a group chose, read from the group of their token, and whether it is offered now: its product active and its topic an
 * ACTIVE level-1 topic of that product's tree (the panel's `available`). Another group's alias, a removed one and an unknown one are none.
 */
export class ProductsAliasDirectory implements TicketAliasDirectory {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
  ) {}

  async aliasOf(groupId: string, aliasId: string): Promise<Option<TicketAlias>> {
    const [group, id] = [canonicalUuid(groupId), canonicalUuid(aliasId)];
    if (group === undefined || id === undefined) return None;
    const found = await this.groups.findById(group);
    const alias = found.isSome() ? found.unwrap().aliases.find((candidate) => candidate.id === id) : undefined;
    if (alias === undefined) return None;
    const [product, tree] = await Promise.all([this.products.findById(alias.productId), this.trees.findByProduct(alias.productId)]);
    const offered = product.isSome() && product.unwrap().active && tree.isSome() && tree.unwrap().isActive(alias.topicId) && tree.unwrap().depthOf(alias.topicId) === 1;
    return Some({ productId: alias.productId, topicId: alias.topicId, label: alias.label, offered });
  }
}

/**
 * ADR-0118 §8 over ADR-0044: the origins the widget of a product or of a group allows, from its customer identity, in the form it keeps them (normalized when
 * configured). The same source the CORS of the customer routes reads (`CustomerIdentityDirectory`), so the two never disagree. None without a customer identity,
 * for an unknown product or group, and for a value that is not an id.
 */
export class ProductsWidgetOriginDirectory implements WidgetOriginDirectory {
  constructor(
    private readonly products: Pick<ProductRepository, 'findById'>,
    private readonly groups: Pick<ProductGroupRepository, 'findById'>,
  ) {}

  async allowedOriginsOf(owner: WidgetOriginOwner): Promise<readonly string[]> {
    if ('productId' in owner) {
      const id = canonicalUuid(owner.productId);
      const found = id === undefined ? None : await this.products.findById(id);
      return found.isSome() ? (found.unwrap().customerIdentity?.allowedOrigins ?? []) : [];
    }
    const id = canonicalUuid(owner.groupId);
    const found = id === undefined ? None : await this.groups.findById(id);
    return found.isSome() ? (found.unwrap().customerIdentity?.allowedOrigins ?? []) : [];
  }
}

/** ADR-0143 §2: the file count and categories of a FILE field as ticketing reads them, as members to spread: none for any other field. */
function fileConfigOf(field: Pick<CustomFieldDefinitionSnapshot, 'maxFiles' | 'accepts'>): { maxFiles?: number; accepts?: FileCategory[] } {
  return { ...(field.maxFiles === undefined ? {} : { maxFiles: field.maxFiles }), ...(field.accepts === undefined ? {} : { accepts: [...field.accepts] }) };
}

/** The options a field is shown with: a STATIC SELECT's own, a HOST one's from the customer's token (none for a caller that gives `{ value, label }`). */
function shownOptionsOf(field: CustomFieldDefinitionSnapshot, hostOptions: CustomFieldFormQuery['hostOptions']): readonly { readonly value: string; readonly label: string }[] {
  if (field.source !== CustomFieldSource.HOST) return field.options;
  if (hostOptions === 'LABELLED' || !Object.hasOwn(hostOptions, field.key)) return [];
  return hostOptions[field.key] ?? [];
}

/**
 * ADR-0118 §3-§5, §7: the form of a ticket from a product's catalog and its topics, with the resolver the widget runs: every field in form order, with its rule for the
 * topic and the values (conditions included), `null` for a field no form shows (archived, CONTEXT, or HOST without options in the customer's token); how it is shown
 * (a HOST SELECT with the token's options); whether the customer sees it; and, for each key of `values` that names a field, the check of its value
 * (`checkCustomFieldValue`, a HOST one against the token's options or as `{ value, label }`); for an active CONTEXT field, the value the request's `context` keeps
 * for it through the channel of its trust (`contextValueOf`). Pure, so the in-memory fakes answer exactly what the store-backed
 * directory does.
 */
export function customFieldFormOf(fields: readonly CustomFieldDefinitionSnapshot[], topics: readonly FormTopic[], query: Pick<CustomFieldFormQuery, 'topicId' | 'values' | 'hostOptions' | 'context'>): CustomFieldForm {
  const { hostOptions } = query;
  const rules = new Map(resolveCustomFieldForm({ fields, topics, topicId: query.topicId, values: query.values, hostOptions }).map((r) => [r.fieldId, r.rule]));
  // ADR-0120 §5 «Unificar»: the ids under which a ticket may hold a field's value: the organization field a product's field unifies into, and the product's fields
  // merged into an organization field.
  const unified = new Map<string, string[]>();
  const link = (fieldId: string, other: string): void => void unified.set(fieldId, [...(unified.get(fieldId) ?? []), other]);
  for (const field of fields) {
    if (field.unifyingInto !== undefined) link(field.id, field.unifyingInto);
    if (field.mergedInto !== undefined) link(field.mergedInto, field.id);
  }
  const unifiedOf = (fieldId: string): { unifiedFieldIds?: readonly string[] } => {
    const ids = unified.get(fieldId);
    return ids === undefined ? {} : { unifiedFieldIds: ids };
  };
  return {
    fields: fields.map((field): CustomFieldFormEntry => {
      const given = Object.hasOwn(query.values, field.key) ? query.values[field.key] : undefined;
      const definition = { label: field.label, help: field.help, type: field.type, options: shownOptionsOf(field, hostOptions).map((o) => ({ value: o.value, label: o.label })), ...fileConfigOf(field) };
      const entry = {
        fieldId: field.id,
        key: field.key,
        type: field.type,
        fill: field.fill,
        ...(field.trust === null ? {} : { trust: field.trust }),
        ...(field.source === CustomFieldSource.HOST ? { source: field.source } : {}),
        definition,
        rule: rules.get(field.id) ?? null, // the resolver answers no rule for an archived, CONTEXT or option-less HOST field
        visibleToCustomer: field.visibleToCustomer,
        ...unifiedOf(field.id),
      };
      const context = query.context === undefined ? undefined : contextValueOf(field, query.context);
      if (context !== undefined) return { ...entry, context: { ok: true, ...context } };
      if (given === undefined || given === null) return entry;
      const checked = checkCustomFieldValue(field, given, hostOptions);
      return {
        ...entry,
        checked: checked.isOk() ? { ok: true, ...checked.unwrap() } : { ok: false, problem: checked.unwrapErr() },
      };
    }),
  };
}

/** ADR-0118 §11: the fields of a catalog as a move or a split compares values with them, archived ones included. Pure, so the in-memory fakes answer the same. */
export function customFieldCatalogOf(fields: readonly CustomFieldDefinitionSnapshot[]): CustomFieldCatalogField[] {
  return fields.map((field) => ({
    fieldId: field.id,
    key: field.key,
    type: field.type,
    fill: field.fill,
    ...(field.trust === null ? {} : { trust: field.trust }),
    ...(field.source === CustomFieldSource.HOST ? { source: field.source } : {}),
    ...(field.source !== CustomFieldSource.HOST && (field.type === 'SELECT' || field.type === 'MULTI_SELECT') ? { options: field.options.map((o) => ({ value: o.value, label: o.label })) } : {}),
    archived: field.archived,
    visibleToCustomer: field.visibleToCustomer,
    label: field.label,
    sharedWithIntegrations: field.sharedWithIntegrations,
    ...fileConfigOf(field),
  }));
}

/**
 * ADR-0118 §3-§5: what ticketing asks of a product's custom field catalog (`CustomFieldFormDirectory`), from the catalog and the topic tree of this context, every topic
 * included (an archived topic keeps its rules, and a ticket may still have it). An empty form for a product without a catalog or a value that is not an id.
 */
export class ProductsCustomFieldFormDirectory implements CustomFieldFormDirectory {
  constructor(
    private readonly catalogs: Pick<CustomFieldCatalogRepository, 'findByProduct'>,
    private readonly trees: Pick<TopicTreeRepository, 'findByProduct'>,
    /** ADR-0120 §2, §8: adopted fields read with the organization's label, help and options, the same field id in every product. */
    private readonly organizations: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>,
  ) {}

  async formOf(query: CustomFieldFormQuery): Promise<CustomFieldForm> {
    const productId = canonicalUuid(query.productId);
    if (productId === undefined) return { fields: [] };
    const catalog = await this.catalogs.findByProduct(productId);
    if (catalog.isNone()) return { fields: [] };
    const tree = await this.trees.findByProduct(productId);
    const topics = tree.isSome() ? tree.unwrap().topics() : [];
    const topicId = query.topicId === null ? null : (canonicalUuid(query.topicId) ?? null);
    return customFieldFormOf(catalog.unwrap().fields(await this.organizations.currentDefinitions()), topics, { topicId, values: query.values, hostOptions: query.hostOptions, ...(query.context === undefined ? {} : { context: query.context }) });
  }

  async catalogOf(productId: string): Promise<readonly CustomFieldCatalogField[]> {
    const id = canonicalUuid(productId);
    const catalog = id === undefined ? None : await this.catalogs.findByProduct(id);
    return catalog.isSome() ? customFieldCatalogOf(catalog.unwrap().fields(await this.organizations.currentDefinitions())) : [];
  }

  async organizationCatalogOf(): Promise<readonly CustomFieldCatalogField[]> {
    return (await this.organizations.currentDefinitions()).map((field) => ({
      fieldId: field.id,
      key: field.key,
      type: field.type,
      fill: field.fill,
      ...(field.trust === null ? {} : { trust: field.trust }),
      ...(field.source === CustomFieldSource.HOST ? { source: field.source } : {}),
      ...(field.source !== CustomFieldSource.HOST && (field.type === 'SELECT' || field.type === 'MULTI_SELECT') ? { options: field.options.map((o) => ({ value: o.value, label: o.label })) } : {}),
      archived: field.archived,
      label: field.label,
      ...fileConfigOf(field),
    }));
  }
}

/**
 * The tags that may be added to a ticket of the product (ADR-0091 §2): the ACTIVE tags of its catalog. Another product's, an archived one and an unknown one are not; a product
 * that never had a tag has none. One read of the catalog answers every tag of the change.
 */
export class ProductsTagDirectory implements TagDirectory {
  constructor(private readonly catalogs: TagCatalogRepository) {}

  async activeTagsOf(productId: string, tagIds: readonly string[]): Promise<ReadonlySet<string>> {
    const product = canonicalUuid(productId);
    const ids = tagIds.map((tagId) => canonicalUuid(tagId)).filter((id): id is string => id !== undefined);
    if (product === undefined || ids.length === 0) return new Set();
    const found = await this.catalogs.findByProduct(product);
    if (found.isNone()) return new Set();
    const catalog = found.unwrap();
    return new Set(ids.filter((id) => catalog.isActive(id)));
  }
}

/**
 * The tags a company has in a product (ADR-0091 §3), for the inbox's read field of the tickets (§4): the row of `company_tags`, read in the caller's unit of work. A tag
 * archived since it was given is still the company's until an admin removes it, so it is answered too.
 */
export class ProductsCompanyTagDirectory implements CompanyTagDirectory {
  constructor(private readonly assignments: CompanyTagAssignments) {}

  tagsOf(productId: string, companyId: string): Promise<readonly string[]> {
    return this.assignments.tagsOf(productId, companyId); // an id that is not one reaches no store
  }
}

/** The category of a status of the product, archived ones included: a ticket may be in one, and its category does not change (golden rule 5). */
export class ProductsStatusDirectory implements StatusDirectory {
  constructor(private readonly catalogs: StatusCatalogRepository) {}

  async categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    if (catalog.isNone()) return None;
    const category = catalog.unwrap().categoryOf(status);
    return category === undefined ? None : Some(category);
  }

  /** The status that holds the REOPEN role (ADR-0035), with its category: the catalog's invariants say it is exactly one, active and OPEN. */
  async reopenStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    if (catalog.isNone()) return None;
    const statusId = catalog.unwrap().reopenStatusId();
    const statusCategory = catalog.unwrap().categoryOf(statusId);
    if (statusCategory === undefined) throw new Error(`The product ${product} has a reopen status its statuses do not have`); // the catalog's own invariant: a bug of ours
    return Some({ statusId, statusCategory });
  }

  /** ADR-0055 §5: the status that holds the INTERNAL_REVIEW role, with its category: where the first open escalation of a ticket puts it. */
  internalReviewStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    return this.holderOf(productId, SyncRole.INTERNAL_REVIEW);
  }

  /** ADR-0055 §5: the status that holds the PENDING_COMMUNICATION role, with its category: where the ticket goes when its escalation window closes with something resolved. */
  pendingCommunicationStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    return this.holderOf(productId, SyncRole.PENDING_COMMUNICATION);
  }

  /** ADR-0125 §4: the status that holds the INFORMATION_REQUESTED role, with its category: where the ticket waits while another team asked the help desk something. */
  informationRequestedStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    return this.holderOf(productId, SyncRole.INFORMATION_REQUESTED);
  }

  private async holderOf(productId: string, role: SyncRole): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    if (catalog.isNone()) return None;
    const statusId = catalog.unwrap().syncStatusId(role);
    const statusCategory = catalog.unwrap().categoryOf(statusId);
    if (statusCategory === undefined) throw new Error(`The product ${product} has a ${role} status its statuses do not have`); // the catalog's own invariant: a bug of ours
    return Some({ statusId, statusCategory });
  }

  /** The status a delivered reply puts a ticket in (P18): the catalog's earliest active WAITING_CUSTOMER status, with its category. */
  async waitingCustomerStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    if (catalog.isNone()) return None;
    return Some({ statusId: catalog.unwrap().waitingCustomerStatusId(), statusCategory: StatusCategory.WAITING_CUSTOMER });
  }

  /** ADR-0053 §7: the holders of the INTERNAL_REVIEW and PENDING_COMMUNICATION roles, by role: the catalog's invariants say each role has exactly one. */
  async escalationStatusIdsOf(productId: string): Promise<readonly string[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const catalog = await this.catalogs.findByProduct(product);
    if (catalog.isNone()) return [];
    return catalog.unwrap().toSnapshot().statuses.filter((status) => status.syncRole === SyncRole.INTERNAL_REVIEW || status.syncRole === SyncRole.PENDING_COMMUNICATION).map((status) => status.id);
  }

  /** ADR-0064 §5: every status of the product's catalog, archived ones included (a ticket may still sit in one), in the catalog's order. */
  async statusIdsOf(productId: string): Promise<readonly string[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const catalog = await this.catalogs.findByProduct(product);
    return catalog.isNone() ? [] : catalog.unwrap().toSnapshot().statuses.map((status) => status.id);
  }

  /** The status exists in the product's catalog and was not archived: it takes new tickets. A ticket that was discarded in it can go back only if it still does (ADR-0024). */
  async isActive(productId: string, statusId: string): Promise<boolean> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return false;
    const catalog = await this.catalogs.findByProduct(product);
    return catalog.isSome() && catalog.unwrap().activeCategoryOf(status) !== undefined;
  }
}

/**
 * The edge of the workflow VERSION a ticket runs on (ADR-0027: a ticket keeps its version; publishing a new one does not touch it), from
 * the status it is in to the one it is asked to move to, with what ticketing evaluates: the conditions, the validators and the
 * category of the target. `toArchived` says that the target was archived after the version was published (archiving does not rewrite
 * published versions, so the version can still lead there and ticketing treats the transition as not available).
 *
 * A ticket runs on a version that exists and in a product that has its statuses, so a version or a catalog that is not there is
 * storage that is not what we wrote: a fault, never an outcome. `None` is only "that version has no such edge".
 */
export class ProductsWorkflowDirectory implements WorkflowDirectory {
  constructor(
    private readonly workflows: WorkflowRepository,
    private readonly catalogs: StatusCatalogRepository,
  ) {}

  async transitionOf(productId: string, workflowVersion: number, fromStatusId: string, toStatusId: string): Promise<Option<TransitionRule>> {
    const [product, from, to] = [canonicalUuid(productId), canonicalUuid(fromStatusId), canonicalUuid(toStatusId)];
    if (product === undefined || from === undefined || to === undefined) return None;
    const version = await this.workflows.findVersion(product, workflowVersion);
    if (version.isNone()) throw new Error(`The product ${product} has no workflow version ${workflowVersion}, which a ticket of it runs on`);
    const edge = version.unwrap().transitionBetween(from, to);
    if (edge === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    const toCategory = catalog.isSome() ? catalog.unwrap().categoryOf(to) : undefined;
    if (catalog.isNone() || toCategory === undefined) throw new Error(`The product ${product} has a workflow version that leads to a status its statuses do not have`);
    return Some({
      fromStatusId: from,
      toStatusId: to,
      toCategory,
      toArchived: catalog.unwrap().activeCategoryOf(to) === undefined,
      conditions: edge.conditions,
      // Assignable only while every validator of products is one that ticketing evaluates: a new one stops compiling here until it is learned.
      validators: edge.validators satisfies readonly TransitionValidatorName[],
    });
  }

  /**
   * Whether the VERSION has an edge from or to the status: what "referencing" means for ADR-0027 (a status is not archived while the current version
   * does) and for ADR-0035 (a version references the REOPEN status). Like `transitionOf`, a version a ticket runs on exists: if it does not, storage is not
   * what we wrote.
   */
  async referencesStatus(productId: string, workflowVersion: number, statusId: string): Promise<boolean> {
    const [product, status] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || status === undefined) return false;
    const version = await this.workflows.findVersion(product, workflowVersion);
    if (version.isNone()) throw new Error(`The product ${product} has no workflow version ${workflowVersion}, which a ticket of it runs on`);
    return version.unwrap().referencesStatus(status);
  }
}

/**
 * ADR-0142 §1, §4, §7: the current version of a product's workflow and what each of its statuses is for a pass of tickets: its category, whether it is archived and
 * whether it has a way out in that version (an edge that leaves it, or a sync role the system moves it by without edges). Read from the aggregates, never copied.
 */
export class ProductsWorkflowMigrationDirectory implements WorkflowMigrationDirectory {
  constructor(
    private readonly workflows: WorkflowRepository,
    private readonly catalogs: StatusCatalogRepository,
  ) {}

  async sourceOf(productId: string): Promise<Option<WorkflowMigrationSource>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const [workflow, catalog] = [await this.workflows.findCurrent(product), await this.catalogs.findByProduct(product)];
    if (workflow.isNone() || catalog.isNone()) return None;
    return Some({
      currentVersion: workflow.unwrap().number,
      statuses: catalog.unwrap().toSnapshot().statuses.map((status) => ({
        statusId: status.id,
        category: status.category,
        archived: status.archived,
        hasExit: status.syncRole !== null || workflow.unwrap().hasTransitionFrom(status.id),
      })),
    });
  }
}

/** The assignee of a ticket belongs to its owner team (docs/03, ADR-0025). */
export class ProductsTeamDirectory implements TeamDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async hasMember(teamId: string, agentId: string): Promise<boolean> {
    const [team, agent] = [canonicalUuid(teamId), canonicalUuid(agentId)];
    if (team === undefined || agent === undefined) return false;
    const found = await this.teams.findById(team);
    return found.isSome() && found.unwrap().hasMember(agent);
  }

  async nameOf(teamId: string): Promise<Option<string>> {
    const team = canonicalUuid(teamId);
    if (team === undefined) return None; // BSON UUIDs would throw on it
    return (await this.teams.findById(team)).map((found) => found.toSnapshot().name);
  }
}

/** Implements the ticketing port `ProductTeamDirectory` (ADR-0078 §3): the team an import mapping names owns tickets of that product only. */
export class ProductsImportTeamDirectory implements ProductTeamDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async isTeamOf(productId: string, teamId: string): Promise<boolean> {
    const [product, team] = [canonicalUuid(productId), canonicalUuid(teamId)];
    if (product === undefined || team === undefined) return false; // BSON UUIDs would throw on it
    const found = await this.teams.findById(team);
    return found.isSome() && found.unwrap().toSnapshot().productId === product;
  }
}

const PAGE = 100;

/**
 * Implements the ticketing port `TriageDirectory` (ADR-0018): the products of the organization a ticket in triage can go to, the ones that take tickets by the rule of
 * `ProductReadiness` (active, with their help desk). Every product of the request's tenant is read, a page at a time: an organization has a handful.
 */
export class ProductsTriageDirectory implements TriageDirectory {
  constructor(
    private readonly products: ProductReader,
    private readonly readiness: ProductReadiness,
  ) {}

  async productsForTriage(): Promise<readonly TriageProduct[]> {
    const found: TriageProduct[] = [];
    let after: string | undefined;
    for (;;) {
      const rows = await this.products.page({ limit: PAGE, ...(after === undefined ? {} : { after }) });
      for (const product of rows) {
        if (await this.readiness.canOpenTickets(product.id)) found.push({ productId: product.id, name: product.name, prefix: product.prefix });
      }
      if (rows.length < PAGE) return found;
      after = rows[rows.length - 1]?.id;
    }
  }
}

/**
 * Implements the ticketing port `ReplySettingsDirectory` (ADR-0048 §8, ADR-0050): the product's name, how its replies leave and its acknowledgement. A product that never configured them
 * answers `DEFAULT_REPLY_SETTINGS`. `None` for a product that does not exist.
 */
export class ProductsReplySettingsDirectory implements ReplySettingsDirectory {
  constructor(private readonly products: ProductRepository) {}

  async replySettingsFor(productId: string): Promise<Option<ProductReplySettings>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.products.findById(id)).map((product) => ({
      ...product.replySettings,
      productName: product.toSnapshot().name,
      acknowledgement: product.acknowledgement,
      escalationNotice: product.escalationNotice,
      satisfactionSurvey: product.satisfactionSurvey,
      signatureFiles: product.signatureFiles,
    }));
  }
}

/** ADR-0110 §2: a product receives internal requests when it is ACTIVE and its PRODUCT_ADMIN turned «Recibe solicitudes internas» on; any other answers no. */
export class ProductsInternalRequestTargetDirectory implements InternalRequestTargetDirectory {
  constructor(private readonly products: ProductRepository) {}

  async receivesInternalRequests(productId: string): Promise<boolean> {
    const id = canonicalUuid(productId);
    if (id === undefined) return false;
    const found = await this.products.findById(id);
    return found.isSome() && found.unwrap().active && found.unwrap().receivesInternalRequests;
  }
}
