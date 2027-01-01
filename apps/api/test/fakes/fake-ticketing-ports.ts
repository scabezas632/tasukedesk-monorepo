import { DEFAULT_ACKNOWLEDGEMENT_SETTINGS } from '../../src/shared/kernel/acknowledgement-template.js';
import type { AcknowledgementSettings } from '../../src/shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_SETTINGS } from '../../src/shared/kernel/escalation-notice-template.js';
import type { BulletinDirectory } from '../../src/ticketing/application/ports/bulletin.directory.js';
import type { EscalationNoticeSettings } from '../../src/shared/kernel/escalation-notice-template.js';
import type { AgentDirectory, AgentTimeZoneDirectory } from '../../src/ticketing/application/ports/agent.directory.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../src/shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../src/shared/kernel/public-page-appearance.js';
import type { PublicPageAppearanceDirectory } from '../../src/ticketing/application/ports/public-page-appearance.directory.js';
import type { ProductReplySettings, ReplySettingsDirectory } from '../../src/ticketing/application/ports/reply-settings.directory.js';
import { DEFAULT_REPLY_SETTINGS } from '../../src/shared/kernel/reply-settings.js';
import { DEFAULT_SATISFACTION_SURVEY_SETTINGS } from '../../src/shared/kernel/satisfaction-survey-settings.js';
import type { SatisfactionSurveySettings } from '../../src/shared/kernel/satisfaction-survey-settings.js';
import type { ReplySettings } from '../../src/shared/kernel/reply-settings.js';
import type { ContactAddressBounce, ContactDirectory, RequesterClaims, ResolveRequesterError } from '../../src/ticketing/application/ports/contact.directory.js';
import type { ProductIntake, ProductIntakeDirectory } from '../../src/ticketing/application/ports/product-intake.directory.js';
import type { ProductActivityDirectory } from '../../src/ticketing/application/ports/product-activity.directory.js';
import type { ProductSlaTerms, SlaTermsDirectory } from '../../src/ticketing/application/ports/sla-terms.directory.js';
import type { StatusDirectory } from '../../src/ticketing/application/ports/status.directory.js';
import type { ImportAgentDirectory, ImportedAgentMatch } from '../../src/ticketing/application/ports/import-agent.directory.js';
import type { ImportMailboxDirectory } from '../../src/ticketing/application/ports/import-mailbox.directory.js';
import type { ProductTeamDirectory } from '../../src/ticketing/application/ports/product-team.directory.js';
import type { ProductExistenceDirectory } from '../../src/ticketing/application/ports/product-existence.directory.js';
import type { ProductMailboxDirectory } from '../../src/ticketing/application/ports/product-mailbox.directory.js';
import { SlaNoticeTasks } from '../../src/ticketing/application/sla-notice-tasks.js';
import { TicketSlaKeeper } from '../../src/ticketing/application/ticket-sla-keeper.js';
import type { Scheduler } from '../../src/shared/application/scheduler.js';
import { InMemoryScheduler } from '../in-memory/in-memory-scheduler.js';
import { FakeIdGenerator } from './fake-id-generator.js';
import { FakeAppLogger } from './fake-app-logger.js';
import type { OpenEscalationsReader } from '../../src/ticketing/application/ports/open-escalations.reader.js';
import type { TeamDirectory } from '../../src/ticketing/application/ports/team.directory.js';
import type { ProductAgentDirectory } from '../../src/ticketing/application/ports/product-agent.directory.js';
import type { ProductRole } from '../../src/shared/kernel/actor-ref.js';
import type { TopicDirectory } from '../../src/ticketing/application/ports/topic.directory.js';
import type { TicketAlias, TicketAliasDirectory } from '../../src/ticketing/application/ports/ticket-alias.directory.js';
import type { WidgetOriginDirectory, WidgetOriginOwner } from '../../src/ticketing/application/ports/widget-origin.directory.js';
import type { CustomFieldFormDirectory, CustomFieldFormQuery } from '../../src/ticketing/application/ports/custom-field-form.directory.js';
import type { CustomFieldCatalogField, CustomFieldForm } from '../../src/ticketing/domain/ticket-custom-fields.js';
import type { CustomFieldDefinitionSnapshot } from '../../src/products/domain/custom-field-catalog.js';
import type { FormTopic } from '../../src/products/domain/custom-field-form.js';
import { customFieldCatalogOf, customFieldFormOf } from '../../src/products/infrastructure/ticketing-directories.js';
import type { TagDirectory } from '../../src/ticketing/application/ports/tag.directory.js';
import type { WorkflowMigrationDirectory, WorkflowMigrationSource } from '../../src/ticketing/application/ports/workflow-migration.directory.js';
import type { TransitionConditions, TransitionRule, TransitionValidatorName, WorkflowDirectory } from '../../src/ticketing/application/ports/workflow.directory.js';
import type { TicketContactSnapshot } from '../../src/ticketing/domain/ticket.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../src/shared/kernel/business-calendar.js';
import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import type { StatusCategory } from '../../src/shared/kernel/status-category.js';

/** Products that take tickets, set by the test. A product that was never offered (or was withdrawn) takes none. */
export class FakeProductIntakeDirectory implements ProductIntakeDirectory {
  private readonly intakes = new Map<string, ProductIntake>();

  offer(intake: ProductIntake): void {
    this.intakes.set(intake.productId, intake);
  }

  withdraw(productId: string): void {
    this.intakes.delete(productId);
  }

  intakeFor(productId: string): Promise<Option<ProductIntake>> {
    const intake = this.intakes.get(productId);
    return Promise.resolve(intake === undefined ? None : Some(intake));
  }
}

/** ADR-0115 §4: the products a test deactivated; any other one (unknown ones too) is not inactive. */
export class FakeProductActivityDirectory implements ProductActivityDirectory {
  private readonly inactive = new Set<string>();

  deactivate(productId: string): void {
    this.inactive.add(productId);
  }

  isInactive(productId: string): Promise<boolean> {
    return Promise.resolve(this.inactive.has(productId));
  }
}

/** The products of the organization, set by the test (ADR-0095 §2: a destination that is not one is "not found"). `asked` records every product asked about. */
export class FakeProductExistenceDirectory implements ProductExistenceDirectory {
  private readonly ids = new Set<string>();
  readonly asked: string[] = [];

  add(...productIds: readonly string[]): void {
    for (const productId of productIds) this.ids.add(productId);
  }

  exists(productId: string): Promise<boolean> {
    this.asked.push(productId);
    return Promise.resolve(this.ids.has(productId));
  }
}

/** The products with a connected support mailbox, set by the test (ADR-0095 §2: `DESTINATION_HAS_NO_MAILBOX`). */
export class FakeProductMailboxDirectory implements ProductMailboxDirectory {
  private readonly connected = new Set<string>();

  connect(productId: string): void {
    this.connected.add(productId);
  }

  disconnect(productId: string): void {
    this.connected.delete(productId);
  }

  hasConnectedMailbox(productId: string): Promise<boolean> {
    return Promise.resolve(this.connected.has(productId));
  }

  addressOf(): Promise<string | null> {
    return Promise.resolve(null);
  }
}

/** Active topics per product, set by the test. */
export class FakeTopicDirectory implements TopicDirectory {
  private readonly active = new Set<string>();
  readonly asked: string[] = [];

  allow(productId: string, topicId: string): void {
    this.active.add(`${productId}|${topicId}`);
  }

  isActiveTopicOf(productId: string, topicId: string): Promise<boolean> {
    this.asked.push(topicId);
    return Promise.resolve(this.active.has(`${productId}|${topicId}`));
  }

  /** The subtree each topic answers (itself first); a topic not set here is unknown and answers none. */
  readonly subtrees = new Map<string, readonly string[]>();

  subtreeOf(topicId: string): Promise<readonly string[]> {
    this.asked.push(topicId);
    return Promise.resolve(this.subtrees.get(topicId) ?? []);
  }
}

/** The published bulletins, and what the widget of each customer shows of them (ADR-0173 §4, §5), set by the test. */
export class FakeBulletinDirectory implements BulletinDirectory {
  private readonly published = new Set<string>();
  private readonly shown = new Set<string>();
  /** Every bulletin asked about, by its id as it came. */
  readonly asked: string[] = [];

  publish(bulletinId: string): void {
    this.published.add(bulletinId);
  }

  /** Published, and in the widget of this customer. */
  show(contactId: string, bulletinId: string): void {
    this.publish(bulletinId);
    this.shown.add(`${contactId}|${bulletinId}`);
  }

  isPublished(bulletinId: string): Promise<boolean> {
    this.asked.push(bulletinId);
    return Promise.resolve(this.published.has(bulletinId));
  }

  isShownTo(customer: Parameters<BulletinDirectory['isShownTo']>[0], bulletinId: string): Promise<boolean> {
    this.asked.push(bulletinId);
    return Promise.resolve(this.shown.has(`${customer.contactId}|${bulletinId}`));
  }
}

/** The aliases of each group, set by the test (ADR-0116 §6): one never set is another group's, removed or unknown. `asked` records every `[groupId, aliasId]`. */
export class FakeAliasDirectory implements TicketAliasDirectory {
  private readonly aliases = new Map<string, TicketAlias>();
  readonly asked: Array<[string, string]> = [];

  set(groupId: string, aliasId: string, alias: Omit<TicketAlias, 'offered'> & { offered?: boolean }): void {
    this.aliases.set(`${groupId}|${aliasId}`, { offered: true, ...alias });
  }

  aliasOf(groupId: string, aliasId: string): Promise<Option<TicketAlias>> {
    this.asked.push([groupId, aliasId]);
    const alias = this.aliases.get(`${groupId}|${aliasId}`);
    return Promise.resolve(alias === undefined ? None : Some(alias));
  }
}

/** The origins each product's or group's widget allows, set by the test (ADR-0044); none for an owner never set. `asked` records every owner asked about. */
export class FakeWidgetOriginDirectory implements WidgetOriginDirectory {
  private readonly origins = new Map<string, readonly string[]>();
  readonly asked: WidgetOriginOwner[] = [];

  allow(owner: WidgetOriginOwner, origins: readonly string[]): void {
    this.origins.set(keyOf(owner), origins);
  }

  allowedOriginsOf(owner: WidgetOriginOwner): Promise<readonly string[]> {
    this.asked.push(owner);
    return Promise.resolve(this.origins.get(keyOf(owner)) ?? []);
  }
}

const keyOf = (owner: WidgetOriginOwner): string => ('productId' in owner ? `product|${owner.productId}` : `group|${owner.groupId}`);

/** A MANUAL, active, OPTIONAL TEXT field visible to the customer, to override (ADR-0118 §2). */
export const aCustomField = (override: Partial<CustomFieldDefinitionSnapshot> & Pick<CustomFieldDefinitionSnapshot, 'id' | 'key'>): CustomFieldDefinitionSnapshot => ({
  label: `Label of ${override.key}`,
  help: null,
  type: 'TEXT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [],
  defaultRule: 'OPTIONAL',
  visibleToCustomer: true,
  sharedWithIntegrations: false,
  archived: false,
  condition: null,
  ...override,
});

/**
 * The custom field catalog and topics of each product, set by the test (ADR-0118), answered with the same pure `customFieldFormOf` the products directory uses: an
 * empty form for a product never set. `asked` records every query.
 */
export class FakeCustomFieldFormDirectory implements CustomFieldFormDirectory {
  private readonly catalogs = new Map<string, { fields: CustomFieldDefinitionSnapshot[]; topics: FormTopic[] }>();
  readonly asked: CustomFieldFormQuery[] = [];

  define(productId: string, fields: CustomFieldDefinitionSnapshot[], topics: FormTopic[] = []): void {
    this.catalogs.set(productId, { fields, topics });
  }

  formOf(query: CustomFieldFormQuery): Promise<CustomFieldForm> {
    this.asked.push(query);
    const catalog = this.catalogs.get(query.productId);
    return Promise.resolve(catalog === undefined ? { fields: [] } : customFieldFormOf(catalog.fields, catalog.topics, query));
  }

  catalogOf(productId: string): Promise<readonly CustomFieldCatalogField[]> {
    const catalog = this.catalogs.get(productId);
    return Promise.resolve(catalog === undefined ? [] : customFieldCatalogOf(catalog.fields));
  }

  /** ADR-0120 §8: the organization's catalog, set by the test; none until then. */
  private organization: CustomFieldDefinitionSnapshot[] = [];
  organizationReads = 0;

  defineOrganization(fields: CustomFieldDefinitionSnapshot[]): void {
    this.organization = fields;
  }

  organizationCatalogOf(): Promise<readonly CustomFieldCatalogField[]> {
    this.organizationReads += 1;
    const productPart = new Set(['visibleToCustomer', 'sharedWithIntegrations']); // differs per product: the organization's catalog has none
    return Promise.resolve(customFieldCatalogOf(this.organization).map((field) => Object.fromEntries(Object.entries(field).filter(([key]) => !productPart.has(key))) as unknown as CustomFieldCatalogField));
  }
}

/** The active tags of each product, set by the test (ADR-0091): a tag never allowed is archived, another product's or unknown. `asked` records every tag asked about. */
export class FakeTagDirectory implements TagDirectory {
  private readonly active = new Set<string>();
  readonly asked: string[] = [];

  allow(productId: string, tagId: string): void {
    this.active.add(`${productId}|${tagId}`);
  }

  activeTagsOf(productId: string, tagIds: readonly string[]): Promise<ReadonlySet<string>> {
    this.asked.push(...tagIds);
    return Promise.resolve(new Set(tagIds.filter((tagId) => this.active.has(`${productId}|${tagId}`))));
  }
}

/** Categories of statuses per product, set by the test. A status that was never set belongs to no product. */
export class FakeStatusDirectory implements StatusDirectory {
  private readonly categories = new Map<string, StatusCategory>();
  private readonly archived = new Set<string>();

  set(productId: string, statusId: string, category: StatusCategory): void {
    this.categories.set(`${productId}|${statusId}`, category);
  }

  private readonly escalationStatuses = new Map<string, readonly string[]>();

  /** The statuses of the product that hold the INTERNAL_REVIEW and PENDING_COMMUNICATION roles (ADR-0053 §7). None by default. */
  setEscalationStatuses(productId: string, statusIds: readonly string[]): void {
    this.escalationStatuses.set(productId, [...statusIds]);
  }

  escalationStatusIdsOf(productId: string): Promise<readonly string[]> {
    return Promise.resolve(this.escalationStatuses.get(productId) ?? []);
  }

  /** The status was archived: it still has its category (a ticket may sit in it) but takes no new tickets. */
  archive(productId: string, statusId: string): void {
    this.archived.add(`${productId}|${statusId}`);
  }

  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    const category = this.categories.get(`${productId}|${statusId}`);
    return Promise.resolve(category === undefined ? None : Some(category));
  }

  /** Every status set for the product, archived ones too, in the order they were set. */
  statusIdsOf(productId: string): Promise<readonly string[]> {
    return Promise.resolve([...this.categories.keys()].filter((key) => key.startsWith(`${productId}|`)).map((key) => key.slice(productId.length + 1)));
  }

  isActive(productId: string, statusId: string): Promise<boolean> {
    const key = `${productId}|${statusId}`;
    return Promise.resolve(this.categories.has(key) && !this.archived.has(key));
  }

  private readonly reopen = new Map<string, { statusId: string; statusCategory: StatusCategory }>();

  /** The status of the product that holds the REOPEN role (ADR-0035): OPEN by default, as the catalog's invariant says. A product that never set one has none. */
  setReopen(productId: string, statusId: string, statusCategory: StatusCategory = 'OPEN'): void {
    this.set(productId, statusId, statusCategory);
    this.reopen.set(productId, { statusId, statusCategory });
  }

  reopenStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const found = this.reopen.get(productId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  private readonly syncHolders = new Map<string, { statusId: string; statusCategory: StatusCategory }>();

  /** The holders of the INTERNAL_REVIEW (ON_HOLD by default) and PENDING_COMMUNICATION (OPEN) roles (ADR-0055 §5); they also count as the escalation statuses of ADR-0053 §7. */
  setEscalationSync(productId: string, review: string, pending: string): void {
    this.set(productId, review, 'ON_HOLD');
    this.set(productId, pending, 'OPEN');
    this.syncHolders.set(`${productId}|INTERNAL_REVIEW`, { statusId: review, statusCategory: 'ON_HOLD' });
    this.syncHolders.set(`${productId}|PENDING_COMMUNICATION`, { statusId: pending, statusCategory: 'OPEN' });
    this.setEscalationStatuses(productId, [review, pending]);
  }

  internalReviewStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const found = this.syncHolders.get(`${productId}|INTERNAL_REVIEW`);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  pendingCommunicationStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const found = this.syncHolders.get(`${productId}|PENDING_COMMUNICATION`);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  /** The holder of the INFORMATION_REQUESTED role (ADR-0125 §4), of category OPEN. A product that never set one has none. */
  setInformationRequested(productId: string, statusId: string): void {
    this.set(productId, statusId, 'OPEN');
    this.syncHolders.set(`${productId}|INFORMATION_REQUESTED`, { statusId, statusCategory: 'OPEN' });
  }

  informationRequestedStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const found = this.syncHolders.get(`${productId}|INFORMATION_REQUESTED`);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  private readonly waiting = new Map<string, string>();

  /** The status of the product a delivered reply puts a ticket in (P18), of category WAITING_CUSTOMER. A product that never set one has none. */
  setWaitingCustomer(productId: string, statusId: string): void {
    this.set(productId, statusId, 'WAITING_CUSTOMER');
    this.waiting.set(productId, statusId);
  }

  waitingCustomerStatusOf(productId: string): Promise<Option<{ readonly statusId: string; readonly statusCategory: StatusCategory }>> {
    const statusId = this.waiting.get(productId);
    return Promise.resolve(statusId === undefined ? None : Some({ statusId, statusCategory: 'WAITING_CUSTOMER' as const }));
  }
}

/** Team members, set by the test. */
/** The active agents of each product with their role (ADR-0063 §3); any other agent has none. */
export class FakeProductAgentDirectory implements ProductAgentDirectory {
  private readonly roles = new Map<string, ProductRole>();

  add(productId: string, agentId: string, role: ProductRole): void {
    this.roles.set(`${productId}|${agentId}`, role);
  }

  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    const role = this.roles.get(`${productId}|${agentId}`);
    return Promise.resolve(role === undefined ? None : Some(role));
  }
}

export class FakeTeamDirectory implements TeamDirectory {
  private readonly members = new Set<string>();

  add(teamId: string, agentId: string): void {
    this.members.add(`${teamId}|${agentId}`);
  }

  hasMember(teamId: string, agentId: string): Promise<boolean> {
    return Promise.resolve(this.members.has(`${teamId}|${agentId}`));
  }

  private readonly names = new Map<string, string>();

  name(teamId: string, name: string): void {
    this.names.set(teamId, name);
  }

  nameOf(teamId: string): Promise<Option<string>> {
    const found = this.names.get(teamId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** The teams of each product, set by the test (ADR-0078 §3); any other pair is no team of that product. */
export class FakeProductTeamDirectory implements ProductTeamDirectory {
  private readonly teams = new Set<string>();
  /** Every question, in order. */
  readonly asked: Array<{ productId: string; teamId: string }> = [];

  add(productId: string, teamId: string): void {
    this.teams.add(`${productId}|${teamId}`);
  }

  isTeamOf(productId: string, teamId: string): Promise<boolean> {
    this.asked.push({ productId, teamId });
    return Promise.resolve(this.teams.has(`${productId}|${teamId}`));
  }
}

/** The agents of the organization by address, active or not, set by the test (ADR-0078 §4); the lookup ignores letter case, as the identity context does. */
export class FakeImportAgentDirectory implements ImportAgentDirectory {
  private readonly byEmail = new Map<string, ImportedAgentMatch>();
  readonly asked: string[] = [];

  add(email: string, agentId: string, active = true): void {
    this.byEmail.set(email.toLowerCase(), { agentId, active });
  }

  findByEmail(email: string): Promise<Option<ImportedAgentMatch>> {
    this.asked.push(email);
    const found = this.byEmail.get(email.trim().toLowerCase());
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** The support mailboxes per product, by address, set by the test; records what it was asked. */
export class FakeImportMailboxDirectory implements ImportMailboxDirectory {
  private readonly mailboxes = new Map<string, boolean>();
  readonly asked: Array<{ productId: string; address: string }> = [];

  connect(productId: string, address: string, connected = true): void {
    this.mailboxes.set(`${productId}|${address.toLowerCase()}`, connected);
  }

  isConnectedMailboxOf(productId: string, address: string): Promise<boolean> {
    this.asked.push({ productId, address });
    return Promise.resolve(this.mailboxes.get(`${productId}|${address.trim().toLowerCase()}`) === true);
  }
}

export class FakePublicPageAppearanceDirectory implements PublicPageAppearanceDirectory {
  readonly asked: string[] = [];
  private readonly looks = new Map<string, PublicPageAppearance>();

  set(productId: string, look: Partial<PublicPageAppearance>): void {
    this.looks.set(productId, { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, ...look });
  }

  appearanceOf(productId: string): Promise<PublicPageAppearance> {
    this.asked.push(productId);
    return Promise.resolve(this.looks.get(productId) ?? DEFAULT_PUBLIC_PAGE_APPEARANCE);
  }
}

/** Reply settings per product, set by the test; a product it was not told about does not exist. */
export class FakeReplySettingsDirectory implements ReplySettingsDirectory {
  private readonly settings = new Map<string, ProductReplySettings>();

  set(
    productId: string,
    productName: string,
    overrides: Partial<ReplySettings> & {
      readonly acknowledgement?: AcknowledgementSettings;
      readonly escalationNotice?: EscalationNoticeSettings;
      readonly satisfactionSurvey?: SatisfactionSurveySettings;
      readonly signatureFiles?: ProductReplySettings['signatureFiles'];
    } = {},
  ): void {
    this.settings.set(productId, {
      ...DEFAULT_REPLY_SETTINGS,
      signatureFiles: [],
      acknowledgement: DEFAULT_ACKNOWLEDGEMENT_SETTINGS,
      escalationNotice: DEFAULT_ESCALATION_NOTICE_SETTINGS,
      satisfactionSurvey: DEFAULT_SATISFACTION_SURVEY_SETTINGS,
      ...overrides,
      productName,
    });
  }

  replySettingsFor(productId: string): Promise<Option<ProductReplySettings>> {
    const found = this.settings.get(productId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** Display names of agents, set by the test. */
export class FakeAgentDirectory implements AgentDirectory, AgentTimeZoneDirectory {
  private readonly names = new Map<string, string>();
  private readonly timeZones = new Map<string, string>();

  /** The time zone the agent chose (ADR-0128 §4). */
  setTimeZone(agentId: string, timeZone: string): void {
    this.timeZones.set(agentId, timeZone);
  }

  timeZoneOf(agentId: string): Promise<Option<string>> {
    const found = this.timeZones.get(agentId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }

  set(agentId: string, displayName: string): void {
    this.names.set(agentId, displayName);
  }

  displayNameOf(agentId: string): Promise<Option<string>> {
    const found = this.names.get(agentId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

export interface FakeTransition {
  readonly productId: string;
  readonly version: number;
  readonly from: string;
  readonly to: string;
  readonly toCategory: StatusCategory;
  readonly conditions: TransitionConditions;
  readonly validators?: readonly TransitionValidatorName[];
  /** The target was archived since the version was published. */
  readonly toArchived?: boolean;
}

/** The edges of the workflow versions, set by the test. Adding an edge again replaces it (the last one wins), so a test can change one. */
export class FakeWorkflowDirectory implements WorkflowDirectory {
  private readonly edges = new Map<string, TransitionRule>();

  add(edge: FakeTransition): void {
    this.edges.set(`${edge.productId}|${edge.version}|${edge.from}|${edge.to}`, {
      fromStatusId: edge.from,
      toStatusId: edge.to,
      toCategory: edge.toCategory,
      toArchived: edge.toArchived ?? false,
      conditions: edge.conditions,
      validators: edge.validators ?? [],
    });
  }

  transitionOf(productId: string, workflowVersion: number, fromStatusId: string, toStatusId: string): Promise<Option<TransitionRule>> {
    const edge = this.edges.get(`${productId}|${workflowVersion}|${fromStatusId}|${toStatusId}`);
    return Promise.resolve(edge === undefined ? None : Some(edge));
  }

  private readonly referenced = new Set<string>();

  /** The version references the status without a test having to add an edge for it (ADR-0035: a version published before the rule may not). */
  reference(productId: string, workflowVersion: number, statusId: string): void {
    this.referenced.add(`${productId}|${workflowVersion}|${statusId}`);
  }

  /** True when the test said so, or when an edge of that version starts or ends at the status. */
  referencesStatus(productId: string, workflowVersion: number, statusId: string): Promise<boolean> {
    const prefix = `${productId}|${workflowVersion}|`;
    const byEdge = [...this.edges.keys()].some((key) => key.startsWith(prefix) && key.slice(prefix.length).split('|').includes(statusId));
    return Promise.resolve(byEdge || this.referenced.has(`${prefix}${statusId}`));
  }
}

/** The tickets that have an open escalation, set by the test; remembers which tickets were asked about. */
export class FakeOpenEscalationsReader implements OpenEscalationsReader {
  readonly asked: string[] = [];
  private readonly withOpen = new Set<string>();

  private readonly windows = new Map<string, string>();
  private readonly awaiting = new Set<string>();

  /** The ticket has an open escalation; with a window key, that window is the ticket's open one. */
  open(ticketId: string, windowKey?: string): void {
    this.withOpen.add(ticketId);
    if (windowKey !== undefined) this.windows.set(ticketId, windowKey);
  }

  /** Every escalation of the ticket was closed: no window. */
  close(ticketId: string): void {
    this.withOpen.delete(ticketId);
    this.windows.delete(ticketId);
    this.awaiting.delete(ticketId);
  }

  /** An open escalation of the ticket asks its help desk (`true`) or got its answer (`false`). */
  awaitInformation(ticketId: string, waits = true): void {
    if (waits) this.awaiting.add(ticketId);
    else this.awaiting.delete(ticketId);
  }

  hasEscalationAwaitingInformation(ticketId: string): Promise<boolean> {
    return Promise.resolve(this.withOpen.has(ticketId) && this.awaiting.has(ticketId));
  }

  hasOpenEscalations(ticketId: string): Promise<boolean> {
    this.asked.push(ticketId);
    return Promise.resolve(this.withOpen.has(ticketId));
  }

  openWindowOf(ticketId: string): Promise<string | null> {
    return Promise.resolve(this.withOpen.has(ticketId) ? (this.windows.get(ticketId) ?? null) : null);
  }
}

export interface FakeContact {
  readonly contactId: string;
  readonly displayName: string;
  readonly email: string;
  readonly companyId?: string | null;
  /** ADR-0191 §5: their data are frozen. */
  readonly frozen?: true;
}

/** The contacts context as ticketing sees it: it finds or creates by address, remembers the calls and can be made to fail. */
export class FakeContactDirectory implements ContactDirectory {
  readonly resolveCalls: Array<{ actor: ActorRef; requester: RequesterClaims; senderAuthenticated: boolean }> = [];
  private readonly byEmail = new Map<string, FakeContact>();
  private readonly byId = new Map<string, FakeContact>();
  private failure: ResolveRequesterError | undefined;

  constructor(private readonly ids: IdGenerator) {}

  add(contact: FakeContact): FakeContact {
    this.byEmail.set(contact.email.toLowerCase(), contact);
    this.byId.set(contact.contactId, contact);
    return contact;
  }

  failWith(error: ResolveRequesterError | undefined): void {
    this.failure = error;
  }

  private readonly failures = new Map<string, ResolveRequesterError>();
  private readonly hidden = new Set<string>();

  /** Only this address fails to resolve, with this error. */
  failFor(email: string, error: ResolveRequesterError): void {
    this.failures.set(email.trim().toLowerCase(), error);
  }

  /** The contact of this id resolves but has no snapshot, as a contact deleted in between would. */
  hideSnapshotOf(contactId: string): void {
    this.hidden.add(contactId);
  }

  resolve(command: { readonly actor: ActorRef; readonly requester: RequesterClaims; readonly senderAuthenticated?: boolean }): Promise<Result<{ contactId: string }, ResolveRequesterError>> {
    this.resolveCalls.push({ actor: command.actor, requester: command.requester, senderAuthenticated: command.senderAuthenticated === true });
    if (this.failure !== undefined) return Promise.resolve(Err(this.failure));
    const email = command.requester.email.trim().toLowerCase();
    const failure = this.failures.get(email);
    if (failure !== undefined) return Promise.resolve(Err(failure));
    const known = this.byEmail.get(email) ?? this.add({ contactId: this.ids.next(), email, displayName: command.requester.displayName ?? email.split('@')[0] ?? email });
    return Promise.resolve(Ok({ contactId: known.contactId }));
  }

  snapshotOf(contactId: string): Promise<Option<TicketContactSnapshot>> {
    const contact = this.hidden.has(contactId) ? undefined : this.byId.get(contactId);
    return Promise.resolve(contact === undefined ? None : Some({ displayName: contact.displayName, email: contact.email, companyId: contact.companyId ?? null, ...(contact.frozen === true ? { frozen: true as const } : {}) }));
  }

  /** The bounced-address flags, set by the test (ADR-0061 §8). */
  readonly bounces = new Map<string, ContactAddressBounce>();

  addressBounceOf(contactId: string): Promise<Option<ContactAddressBounce>> {
    const bounce = this.bounces.get(contactId);
    return Promise.resolve(bounce === undefined ? None : Some(bounce));
  }
}

/**
 * The SLA of each product (ADR-0058), set by the test. A product that was never configured answers `None`, so a ticket gets no clock and the use cases that
 * keep clocks behave as before them. `slaOn` builds the terms the products context would answer for the default calendar and targets of ADR-0058 §8.
 */
export class FakeSlaTermsDirectory implements SlaTermsDirectory {
  private readonly terms = new Map<string, ProductSlaTerms>();
  private readonly byCompany = new Map<string, ProductSlaTerms>();
  private readonly names = new Map<string, ReadonlyMap<string, string>>();
  /** The `(productId, companyId)` of every question, in order. */
  readonly asked: Array<readonly [string, string | null]> = [];

  /** The SLA of the product with its default policy: what a ticket without company, or of a company without assignment, gets (ADR-0060 §3). */
  configure(productId: string, terms: ProductSlaTerms): void {
    this.terms.set(productId, terms);
  }

  /** ADR-0060 §3: the SLA a ticket of `companyId` gets in the product (the policy the company is assigned). */
  configureCompany(productId: string, companyId: string, terms: ProductSlaTerms): void {
    this.byCompany.set(`${productId}:${companyId}`, terms);
  }

  /** ADR-0060 §8.6: the live policies of the product by id and name (none unless set: every kept id reads as deleted). */
  namePolicies(productId: string, names: Readonly<Record<string, string>>): void {
    this.names.set(productId, new Map(Object.entries(names)));
  }

  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(this.names.get(productId) ?? new Map<string, string>());
  }

  termsOf(productId: string, companyId: string | null): Promise<Option<ProductSlaTerms>> {
    this.asked.push([productId, companyId]);
    const product = this.terms.get(productId);
    const terms = product === undefined ? undefined : companyId === null ? product : (this.byCompany.get(`${productId}:${companyId}`) ?? product);
    return Promise.resolve(terms === undefined ? None : Some(terms));
  }
}

/** The id of the default policy `slaOn` answers (ADR-0060 §1). */
export const DEFAULT_SLA_POLICY = '00000000-0000-7000-8000-00000000f0d0';

const ALL_DAY = [{ start: '00:00', end: '24:00' }];

/**
 * Terms of a product with its SLA on: by default every minute of every day counts in UTC (so the arithmetic of a test is plain), with the default targets
 * of ADR-0058 §8, and ON_HOLD does not pause.
 */
export function slaOn(override: Partial<ProductSlaTerms> = {}): ProductSlaTerms {
  return {
    policyId: DEFAULT_SLA_POLICY,
    enabled: true,
    enabledAt: new Date(0), // on since long before any ticket of a test
    pauseOnHold: false,
    measureFirstResponse: true,
    calendar: BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY } }).unwrap(),
    targets: {
      URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
      HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
      NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
      LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
    },
    ...override,
  };
}

/**
 * A `TicketSlaKeeper` over `terms`; by default over a directory that knows no product, so no ticket gets a clock. Its notice tasks go to `scheduler`, by
 * default one of its own that nobody reads.
 */
export const slaKeeper = (terms: SlaTermsDirectory = new FakeSlaTermsDirectory(), scheduler: Scheduler = new InMemoryScheduler(new FakeIdGenerator())): TicketSlaKeeper =>
  new TicketSlaKeeper(terms, new FakeAppLogger(), new SlaNoticeTasks(scheduler));

/** What the products context says of a product's workflow and statuses for a pass of tickets to the current version (ADR-0142), set by the test. */
export class FakeWorkflowMigrationDirectory implements WorkflowMigrationDirectory {
  private readonly sources = new Map<string, WorkflowMigrationSource>();

  set(productId: string, source: WorkflowMigrationSource): void {
    this.sources.set(productId, source);
  }

  sourceOf(productId: string): Promise<Option<WorkflowMigrationSource>> {
    const source = this.sources.get(productId);
    return Promise.resolve(source === undefined ? None : Some(source));
  }
}
