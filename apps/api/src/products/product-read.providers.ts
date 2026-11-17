import type { Provider } from '@nestjs/common';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Model } from 'mongoose';
import { GetProduct } from './application/get-product.js';
import { GetTeam } from './application/get-team.js';
import { GetWorkflowVersion } from './application/get-workflow-version.js';
import { ListProducts } from './application/list-products.js';
import { ListTeams } from './application/list-teams.js';
import { ListCustomerTopics } from './application/list-customer-topics.js';
import { ListInternalRequestTargets } from './application/list-internal-request-targets.js';
import { ListTicketMoveTargets } from './application/list-ticket-move-targets.js';
import type { InternalRequestTargetsReader } from './application/ports/internal-request-targets.reader.js';
import type { ProductGroupMembershipReader } from './application/ports/product-group-membership.reader.js';
import type { TicketMoveTargetsReader } from './application/ports/ticket-move-targets.reader.js';
import { ListTopics } from './application/list-topics.js';
import { ListWorkflowVersions } from './application/list-workflow-versions.js';
import type { ProductReader } from './application/ports/product.reader.js';
import type { TeamReader } from './application/ports/team.reader.js';
import type { TopicReader } from './application/ports/topic.reader.js';
import type { WorkflowReader } from './application/ports/workflow.reader.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import { MongoInternalRequestTargetsReader } from './infrastructure/persistence/mongo-internal-request-targets.reader.js';
import { MongoProductReader } from './infrastructure/persistence/mongo-product.reader.js';
import { MongoTicketMoveTargetsReader } from './infrastructure/persistence/mongo-ticket-move-targets.reader.js';
import { MongoTeamReader } from './infrastructure/persistence/mongo-team.reader.js';
import { MongoTopicReader } from './infrastructure/persistence/mongo-topic.reader.js';
import { MongoWorkflowReader } from './infrastructure/persistence/mongo-workflow.reader.js';
import type { ProductDoc } from './infrastructure/persistence/product.schema.js';
import type { TeamDoc } from './infrastructure/persistence/team.schema.js';
import type { TopicTreeDoc } from './infrastructure/persistence/topic-tree.schema.js';
import type { WorkflowDoc } from './infrastructure/persistence/workflow.schema.js';
import { GROUP_MEMBERSHIP_DIRECTORY, INTERNAL_REQUEST_TARGETS_READER, PRODUCT_MODEL, PRODUCT_READER, TEAM_MODEL, TEAM_READER, TICKET_MOVE_TARGETS_READER, TOPIC_TREE_MODEL, TOPIC_READER, WORKFLOW_MODEL, WORKFLOW_READER } from './products.tokens.js';

/** The read side of the products context: read ports over their own projections, and the queries that use them (the policy of each decides who reads). */
export const PRODUCT_READ_PROVIDERS: readonly Provider[] = [
  { provide: ProductReadPolicy, useFactory: () => new ProductReadPolicy() },
  { provide: ProductMemberReadPolicy, useFactory: () => new ProductMemberReadPolicy() },
  { provide: PRODUCT_READER, useFactory: (model: Model<ProductDoc>, tenants: TenantContext) => new MongoProductReader(new TenantScopedCollection(model, tenants)), inject: [PRODUCT_MODEL, TENANT_CONTEXT] },
  { provide: ListProducts, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new ListProducts(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
  { provide: GetProduct, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new GetProduct(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
  { provide: TEAM_READER, useFactory: (model: Model<TeamDoc>, tenants: TenantContext) => new MongoTeamReader(new TenantScopedCollection(model, tenants)), inject: [TEAM_MODEL, TENANT_CONTEXT] },
  { provide: ListTeams, useFactory: (reader: TeamReader, policy: ProductMemberReadPolicy) => new ListTeams(reader, policy), inject: [TEAM_READER, ProductMemberReadPolicy] },
  { provide: GetTeam, useFactory: (reader: TeamReader, policy: ProductMemberReadPolicy) => new GetTeam(reader, policy), inject: [TEAM_READER, ProductMemberReadPolicy] },
  { provide: TOPIC_READER, useFactory: (model: Model<TopicTreeDoc>, tenants: TenantContext) => new MongoTopicReader(new TenantScopedCollection(model, tenants)), inject: [TOPIC_TREE_MODEL, TENANT_CONTEXT] },
  { provide: ListCustomerTopics, useFactory: (reader: TopicReader) => new ListCustomerTopics(reader), inject: [TOPIC_READER] },
  // ADR-0110 §2: the products an agent may open an internal request in, with their active topics.
  {
    provide: INTERNAL_REQUEST_TARGETS_READER,
    useFactory: (products: Model<ProductDoc>, trees: Model<TopicTreeDoc>, tenants: TenantContext) =>
      new MongoInternalRequestTargetsReader(new TenantScopedCollection(products, tenants), new TenantScopedCollection(trees, tenants)),
    inject: [PRODUCT_MODEL, TOPIC_TREE_MODEL, TENANT_CONTEXT],
  },
  { provide: ListInternalRequestTargets, useFactory: (reader: InternalRequestTargetsReader) => new ListInternalRequestTargets(reader), inject: [INTERNAL_REQUEST_TARGETS_READER] },
  // ADR-0095 section 2: the products a ticket may be moved to, with their active topics.
  {
    provide: TICKET_MOVE_TARGETS_READER,
    useFactory: (products: Model<ProductDoc>, teams: Model<TeamDoc>, trees: Model<TopicTreeDoc>, tenants: TenantContext) =>
      new MongoTicketMoveTargetsReader(new TenantScopedCollection(products, tenants), new TenantScopedCollection(teams, tenants), new TenantScopedCollection(trees, tenants)),
    inject: [PRODUCT_MODEL, TEAM_MODEL, TOPIC_TREE_MODEL, TENANT_CONTEXT],
  },
  {
    provide: ListTicketMoveTargets,
    useFactory: (reader: TicketMoveTargetsReader, groups: ProductGroupMembershipReader) => new ListTicketMoveTargets(reader, groups), // ADR-0116 §13
    inject: [TICKET_MOVE_TARGETS_READER, GROUP_MEMBERSHIP_DIRECTORY],
  },
  {
    provide: ListTopics,
    useFactory: (reader: TopicReader, policy: ProductMemberReadPolicy) => new ListTopics(reader, policy),
    inject: [TOPIC_READER, ProductMemberReadPolicy],
  },
  { provide: WORKFLOW_READER, useFactory: (model: Model<WorkflowDoc>, tenants: TenantContext) => new MongoWorkflowReader(new TenantScopedCollection(model, tenants)), inject: [WORKFLOW_MODEL, TENANT_CONTEXT] },
  {
    provide: ListWorkflowVersions,
    useFactory: (reader: WorkflowReader, policy: ProductMemberReadPolicy) => new ListWorkflowVersions(reader, policy),
    inject: [WORKFLOW_READER, ProductMemberReadPolicy],
  },
  {
    provide: GetWorkflowVersion,
    useFactory: (reader: WorkflowReader, policy: ProductMemberReadPolicy) => new GetWorkflowVersion(reader, policy),
    inject: [WORKFLOW_READER, ProductMemberReadPolicy],
  },
];

/** Exported for the HTTP module of the products context; the team reader also for the targets of the Zendesk import (ADR-0079), which skip the read policy. */
export const PRODUCT_READ_EXPORTS = [ListProducts, GetProduct, ListTeams, GetTeam, ListWorkflowVersions, GetWorkflowVersion, ListTopics, ListCustomerTopics, ListInternalRequestTargets, ListTicketMoveTargets, TEAM_READER, INTERNAL_REQUEST_TARGETS_READER];
