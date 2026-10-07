import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import { GetProduct } from './application/get-product.js';
import { GetTeam } from './application/get-team.js';
import { GetWorkflowVersion } from './application/get-workflow-version.js';
import { ListProducts } from './application/list-products.js';
import { ListTeams } from './application/list-teams.js';
import { ListTopics } from './application/list-topics.js';
import { ListWorkflowVersions } from './application/list-workflow-versions.js';
import type { ProductReader } from './application/ports/product.reader.js';
import type { TeamReader } from './application/ports/team.reader.js';
import type { TopicReader } from './application/ports/topic.reader.js';
import type { WorkflowReader } from './application/ports/workflow.reader.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import { TeamAdministrationPolicy } from './application/team-administration.policy.js';
import { MongoProductReader } from './infrastructure/persistence/mongo-product.reader.js';
import { MongoTeamReader } from './infrastructure/persistence/mongo-team.reader.js';
import { MongoTopicReader } from './infrastructure/persistence/mongo-topic.reader.js';
import { MongoWorkflowReader } from './infrastructure/persistence/mongo-workflow.reader.js';
import type { ProductDoc } from './infrastructure/persistence/product.schema.js';
import type { TeamDoc } from './infrastructure/persistence/team.schema.js';
import type { TopicDoc } from './infrastructure/persistence/topic.schema.js';
import type { WorkflowDoc } from './infrastructure/persistence/workflow.schema.js';
import { PRODUCT_MODEL, PRODUCT_READER, TEAM_MODEL, TEAM_READER, TOPIC_MODEL, TOPIC_READER, WORKFLOW_MODEL, WORKFLOW_READER } from './products.tokens.js';

/** The read side of the products context: read ports over their own projections, and the queries that use them (the policy of each decides who reads). */
export const PRODUCT_READ_PROVIDERS: readonly Provider[] = [
  { provide: ProductReadPolicy, useFactory: () => new ProductReadPolicy() },
  { provide: PRODUCT_READER, useFactory: (model: Model<ProductDoc>) => new MongoProductReader(model), inject: [PRODUCT_MODEL] },
  { provide: ListProducts, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new ListProducts(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
  { provide: GetProduct, useFactory: (reader: ProductReader, policy: ProductReadPolicy) => new GetProduct(reader, policy), inject: [PRODUCT_READER, ProductReadPolicy] },
  { provide: TEAM_READER, useFactory: (model: Model<TeamDoc>) => new MongoTeamReader(model), inject: [TEAM_MODEL] },
  { provide: ListTeams, useFactory: (reader: TeamReader, policy: TeamAdministrationPolicy) => new ListTeams(reader, policy), inject: [TEAM_READER, TeamAdministrationPolicy] },
  { provide: GetTeam, useFactory: (reader: TeamReader, policy: TeamAdministrationPolicy) => new GetTeam(reader, policy), inject: [TEAM_READER, TeamAdministrationPolicy] },
  { provide: TOPIC_READER, useFactory: (model: Model<TopicDoc>) => new MongoTopicReader(model), inject: [TOPIC_MODEL] },
  {
    provide: ListTopics,
    useFactory: (reader: TopicReader, policy: ProductConfigurationPolicy) => new ListTopics(reader, policy),
    inject: [TOPIC_READER, ProductConfigurationPolicy],
  },
  { provide: WORKFLOW_READER, useFactory: (model: Model<WorkflowDoc>) => new MongoWorkflowReader(model), inject: [WORKFLOW_MODEL] },
  {
    provide: ListWorkflowVersions,
    useFactory: (reader: WorkflowReader, policy: ProductConfigurationPolicy) => new ListWorkflowVersions(reader, policy),
    inject: [WORKFLOW_READER, ProductConfigurationPolicy],
  },
  {
    provide: GetWorkflowVersion,
    useFactory: (reader: WorkflowReader, policy: ProductConfigurationPolicy) => new GetWorkflowVersion(reader, policy),
    inject: [WORKFLOW_READER, ProductConfigurationPolicy],
  },
];

/** Exported for the HTTP module of the products context. */
export const PRODUCT_READ_EXPORTS = [ListProducts, GetProduct, ListTeams, GetTeam, ListWorkflowVersions, GetWorkflowVersion, ListTopics];
