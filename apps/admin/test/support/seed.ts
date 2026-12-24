import { randomBytes } from 'node:crypto';
import { createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './admin-api';
import { message } from './messages';
import { agent, urls } from './ports';
import { providerToken } from './provider-token';

/**
 * What a browser test needs in the API, created through the API itself: a product with its help desk, an agent who works it (and administers it), a company, topics and an API key to
 * open tickets as an external service would. Every call to `seedWorkspace` makes a world of its own (a random prefix, a random agent), so tests never share data.
 */
export interface Workspace {
  readonly productId: string;
  readonly prefix: string;
  readonly teamId: string;
  /** Two main topics, and a subtopic under Acceso (ADR-0042: «Acceso › Problema de Login»). */
  readonly topics: { readonly access: string; readonly billing: string; readonly login: string };
  readonly company: string;
  readonly agent: { readonly id: string; readonly subject: string; readonly email: string; readonly displayName: string };
  /** The API as that agent. */
  readonly asAgent: TasukeClient;
  /** Opens a ticket as the product's backoffice would; returns its id and number. The requester is «Jane Customer» unless `requesterName` names them. */
  openTicket(input: { body: string; subject?: string; requester?: string; requesterName?: string; topicId?: string; priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' }): Promise<{ id: string; number: string }>;
}

const letters = (length: number): string => Array.from(randomBytes(length), (byte) => String.fromCharCode(65 + (byte % 26))).join('');
const suffix = (): string => randomBytes(4).toString('hex');

export async function agentClient(subject: string, email: string): Promise<TasukeClient> {
  const anonymous = createClient({ baseUrl: urls.api, auth: { type: 'none' } });
  const { accessToken } = await anonymous.authExchange({ subjectToken: await providerToken(subject, email) });
  return createClient({ baseUrl: urls.api, auth: { type: 'bearer', getToken: () => accessToken } });
}

export async function seedWorkspace(options: { companyName?: string } = {}): Promise<Workspace> {
  const admin = await platformAdminClient();
  const tag = suffix();
  const prefix = letters(5); // 2 to 5 letters, unique: five keeps two worlds of one run from ever meeting
  const { id: productId } = await admin.productsCreate({ name: `Producto ${prefix}`, prefix, timeZone: 'America/Santiago', ownerMembership: false }); // the people of the test run it, not the initial admin
  const company = (await admin.companiesCreate({ name: options.companyName ?? `Acme ${tag}` })).id;
  await admin.companiesAddDomain(company, { domain: `acme-${tag}.test` });

  const person = { subject: `e2e-agent-${tag}`, email: `grace-${tag}@example.test`, displayName: 'Grace Hopper' };
  const { id: agentId } = await admin.agentsRegister({ displayName: person.displayName, email: person.email });
  await admin.agentsLinkIdentity(agentId, { provider: agent.provider, subject: person.subject });
  await admin.agentsGrantRole(agentId, productId, { role: 'PRODUCT_ADMIN' });
  const configurer = await agentClient(person.subject, person.email);

  // A platform admin creates the product and its people; the product is configured by its own administrator.
  // ADR-0030: the product may already have its level-1 help desk (CreateProduct seeds one); create it only when it is missing.
  const seeded = (await configurer.teamsList(productId)).items.find((team) => team.level === 1);
  const teamId = seeded?.id ?? (await configurer.teamsCreate(productId, { name: 'Mesa de ayuda', level: 1 })).id;
  await configurer.teamsAddMember(teamId, { agentId });
  const access = (await configurer.topicsAdd(productId, { name: 'Acceso' })).id;
  const billing = (await configurer.topicsAdd(productId, { name: 'Facturación' })).id;
  const login = (await configurer.topicsAdd(productId, { name: 'Problema de Login', parentTopicId: access })).id;

  const asAgent = await agentClient(person.subject, person.email); // after the membership: a new token for the agent as they are now
  const { key } = await admin.apiKeysCreate({ label: 'e2e backoffice', productId, scopes: ['tickets:create'] });
  // ADR-0085 §9: a product gets its rules when the API's dispatcher handles its creation, a moment after the request and behind the events of every other test of the run. The panel reads
  // the list once, so a test that opened it first would see an empty list for good. They commit together: the first one means all of them.
  await expect.poll(async () => (await asAgent.automationRulesList(productId)).items.length, { message: 'the rules a new product starts with', timeout: 25_000 }).toBeGreaterThan(0);
  const service = createClient({ baseUrl: urls.api, auth: { type: 'apiKey', key } });

  return {
    productId,
    prefix,
    teamId,
    topics: { access, billing, login },
    company,
    agent: { id: agentId, ...person },
    asAgent,
    async openTicket({ body, subject, requester, requesterName, topicId, priority }) {
      const email = requester ?? `jane-${suffix()}@acme-${tag}.test`;
      const opened = await service.ticketsOpen({ body, requester: { email, displayName: requesterName ?? 'Jane Customer' }, ...(subject === undefined ? {} : { subject }), ...(topicId === undefined ? {} : { topicId }) });
      if (priority !== undefined && priority !== 'NORMAL') await asAgent.ticketsChangePriority(opened.id, { priority });
      return opened;
    },
  };
}

const ALL_DAY = [{ start: '00:00', end: '24:00' }];

/**
 * Gives the product a calendar that never closes. Off its default hours (9 to 18 in the product's zone) the SLA badges of a ticket and of its escalations do not read
 * as in working hours, so a test that measures the layout of a ticket would pass or fail by the hour it runs (the release runs after 18:00 measured the escalations of
 * a ticket 4 px taller). Call it before the tickets are opened: their clocks start on the calendar of that moment.
 */
export async function neverClosing(world: Workspace): Promise<void> {
  const sla = await world.asAgent.productsSla(world.productId);
  const weeklySchedule = { MONDAY: ALL_DAY, TUESDAY: ALL_DAY, WEDNESDAY: ALL_DAY, THURSDAY: ALL_DAY, FRIDAY: ALL_DAY, SATURDAY: ALL_DAY, SUNDAY: ALL_DAY };
  await world.asAgent.productsConfigureSla(world.productId, { ...sla, calendar: { ...sla.calendar, weeklySchedule, holidays: [] } });
}

/** Signs in through the development provider as this agent and waits for the workspace. */
/** Signs in and waits for the page the agent lands on: the inbox, unless `landing` names another (who only has Dojo). */
export async function signIn(page: Page, person: { subject: string; email: string }, landing: RegExp = /\/inbox$/): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
  await page.getByLabel('Subject').fill(person.subject);
  await page.getByLabel('Email').fill(person.email);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(landing);
}
