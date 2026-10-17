import type { PublishWorkflowVersionRequestTransitionsItem, Status, TasukeClient, WorkflowVersionTransitionsItem } from '@tasuke/sdk';
import { chooseProductIdentity, fullNames, productAgents, slugOf } from './builders.js';
import type { AgentSpec, ProductIdentity, TakenProducts } from './builders.js';
import type { ProductBlueprint } from './content.js';
import type { Random } from './random.js';
import type { Sessions } from './session.js';
import type { Tally } from './tally.js';

export interface AgentRef extends AgentSpec {
  readonly id: string;
}

export interface StatusIds {
  readonly inProgress: string;
  readonly waitingCustomer: string;
  readonly internalReview: string;
  readonly custom: string;
  readonly solved: string;
  readonly closed: string;
}

/** A product as the seed left it: what the ticket step needs to work on it. */
export interface ProductWorld {
  readonly blueprint: ProductBlueprint;
  readonly identity: ProductIdentity;
  readonly productId: string;
  readonly topicIds: readonly string[];
  readonly statuses: StatusIds;
  readonly agents: readonly AgentRef[];
  /** The specialist teams (level 2 and up), in the order of the blueprint. Its PRODUCT_ADMIN is a member of every one of them. */
  readonly specialistTeamIds: readonly string[];
  /** The key of the product's backend: it opens the tickets. Never printed. */
  readonly serviceKey: string;
  readonly keyIds: readonly string[];
}

export interface ConfigContext {
  readonly admin: TasukeClient;
  readonly sessions: Sessions;
  readonly tally: Tally;
  readonly random: Random;
  readonly tag: string;
  readonly provider: string;
  readonly log: (line: string) => void;
}

const HELP_DESK = 'Mesa de ayuda';
/** ADR-0058 §8: the zone of the SLA calendar of every seeded product (required by the API); the products are born with the default SLA in it. */
export const SEED_TIME_ZONE = 'America/Santiago';

/** A status the seed needs is not in the catalog the API returned. Names a role or category and a product id, nothing else. */
export class StatusNotFoundError extends Error {}

/** The statuses the seed moves tickets through, found by their role or category in the catalog (the product's own status is `customId`, apart). */
export function statusIdsOf(catalog: readonly Status[], customId: string, productId: string): StatusIds {
  const find = (what: string, matches: (status: Status) => boolean): string => {
    const found = catalog.find((status) => !status.archived && status.id !== customId && matches(status));
    if (found === undefined) throw new StatusNotFoundError(`status for ${what} not found in product ${productId}`);
    return found.id;
  };
  const byRole = (role: string): string => find(`role ${role}`, (status) => status.syncRole === role);
  const byCategory = (category: string): string => find(`category ${category}`, (status) => status.category === category);
  return {
    inProgress: byRole('REOPEN'),
    waitingCustomer: byCategory('WAITING_CUSTOMER'),
    internalReview: byRole('INTERNAL_REVIEW'),
    custom: customId,
    solved: byCategory('SOLVED'),
    closed: byCategory('CLOSED'),
  };
}

/** Registers an agent, links the development identity and grants the role, as the platform admin. */
async function createAgent(context: ConfigContext, spec: AgentSpec, productId: string | null): Promise<AgentRef> {
  const { id } = await context.admin.agentsRegister({ displayName: spec.displayName, email: spec.email });
  await context.admin.agentsLinkIdentity(id, { provider: context.provider, subject: spec.subject });
  context.tally.add('agents');
  if (spec.role === 'PLATFORM_ADMIN') {
    await context.admin.agentsMarkPlatformAdmin(id);
    context.tally.add('platformAdmins');
  } else if (productId !== null) {
    await context.admin.agentsGrantRole(id, productId, { role: spec.role });
    context.tally.add('roleGrants');
  }
  return { ...spec, id };
}

export async function createPlatformAdmin(context: ConfigContext, spec: AgentSpec): Promise<AgentRef> {
  return createAgent(context, spec, null);
}

/** Every transition of the first version plus the way in and out of the product's own status: the flow of a second published version (ADR-0020). */
export function nextWorkflow(current: readonly WorkflowVersionTransitionsItem[], inProgress: string, custom: string): PublishWorkflowVersionRequestTransitionsItem[] {
  const kept = current.map(
    (transition): PublishWorkflowVersionRequestTransitionsItem => ({
      fromStatusId: transition.fromStatusId,
      toStatusId: transition.toStatusId,
      conditions: { assigneeOnly: transition.conditions.assigneeOnly, ...(transition.conditions.minimumRole === null ? {} : { minimumRole: transition.conditions.minimumRole }), teamIds: transition.conditions.teamIds },
      validators: transition.validators,
    }),
  );
  return [...kept, { fromStatusId: inProgress, toStatusId: custom }, { fromStatusId: custom, toStatusId: inProgress }];
}

/**
 * One product with its configuration, through the API: the product (by the platform admin), its people (a pair of agents, a
 * supervisor and a product admin), and, as the product admin who runs it, the teams, topics, a status of its own and a second workflow version.
 */
export async function seedProduct(context: ConfigContext, blueprint: ProductBlueprint, taken: TakenProducts): Promise<ProductWorld> {
  const { admin, tally, random, tag } = context;
  const identity = chooseProductIdentity(blueprint, taken, random, tag);
  const { id: productId } = await admin.productsCreate({ ...identity, timeZone: SEED_TIME_ZONE });
  tally.add('products');

  const [a, b, c, d] = fullNames(random, 4) as [string, string, string, string];
  const agents: AgentRef[] = [];
  for (const spec of productAgents(identity.prefix, tag, [a, b, c, d])) agents.push(await createAgent(context, spec, productId));
  const [agentOne, agentTwo, supervisor, productAdmin] = agents as [AgentRef, AgentRef, AgentRef, AgentRef];

  // The product is configured by its own administrator, with the token they have now that the role is theirs.
  const configurer = await context.sessions.signIn(productAdmin);
  // ADR-0030: a product may already have its level-1 help desk (CreateProduct seeds one); create it only when it is missing.
  const seeded = (await configurer.teamsList(productId)).items.find((team) => team.level === 1);
  const helpDeskId = seeded?.id ?? (await configurer.teamsCreate(productId, { name: HELP_DESK, level: 1 })).id;
  tally.add('teams');
  for (const member of [agentOne, agentTwo, supervisor]) {
    await configurer.teamsAddMember(helpDeskId, { agentId: member.id });
    tally.add('teamMembers');
  }
  const specialistMembers: readonly (readonly AgentRef[])[] = [[productAdmin, supervisor], [productAdmin, agentTwo]];
  const specialistTeamIds: string[] = [];
  for (const [index, name] of blueprint.specialistTeams.entries()) {
    const { id: teamId } = await configurer.teamsCreate(productId, { name, level: index + 2 });
    specialistTeamIds.push(teamId);
    tally.add('teams');
    for (const member of specialistMembers[index] ?? [productAdmin]) {
      await configurer.teamsAddMember(teamId, { agentId: member.id });
      tally.add('teamMembers');
    }
  }

  // The main topics first, then their subtopics (ADR-0042: two levels, service and problem): a template points into this list by index.
  const topicIds: string[] = [];
  for (const name of blueprint.topics) {
    topicIds.push((await configurer.topicsAdd(productId, { name })).id);
    tally.add('topics');
  }
  for (const { parent, name } of blueprint.subtopics) {
    const parentTopicId = topicIds[parent];
    if (parentTopicId === undefined) throw new Error(`The blueprint ${blueprint.key} has a subtopic under a main topic it does not have`);
    topicIds.push((await configurer.topicsAdd(productId, { name, parentTopicId })).id);
    tally.add('topics');
  }

  const { id: customStatusId } = await configurer.statusesAdd(productId, { category: blueprint.customStatus.category, name: blueprint.customStatus.name });
  tally.add('statuses');
  const catalog = await configurer.statusesRead(productId);
  const statuses = statusIdsOf(catalog.statuses, customStatusId, productId);

  const first = await configurer.workflowsRead(productId, '1');
  await configurer.workflowsPublish(productId, { basedOnVersion: first.number, transitions: nextWorkflow(first.transitions, statuses.inProgress, customStatusId) });
  tally.add('workflowVersions');

  // The identity the product's customers sign in with. The API only takes an https address, so this is a placeholder that shows the screen filled in.
  const issuer = `https://clientes.${slugOf(blueprint.name)}-${tag}.example.test`;
  const configured = await tally.attempt('customer identity', async () => {
    await configurer.productsConfigureIdentity(productId, { issuer, jwksUri: `${issuer}/.well-known/jwks.json` });
    return true;
  });
  if (configured === true) tally.add('customerIdentities');

  const backend = await admin.apiKeysCreate({ label: `Backoffice ${identity.name}`, productId, scopes: ['tickets:create', 'tickets:read'] });
  const analytics = await admin.apiKeysCreate({ label: `Analítica ${identity.name}`, productId, scopes: ['analytics:read'] });
  tally.add('apiKeys', 2);

  context.log(`product ${identity.prefix}: ${productId}`);
  return { blueprint, identity, productId, topicIds, statuses, agents, specialistTeamIds, serviceKey: backend.key, keyIds: [backend.id, analytics.id] };
}
