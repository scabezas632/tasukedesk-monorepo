import { buildCompanies, platformAdminAgent, fullNames, shareTickets } from './builders.js';
import type { AgentSpec, CompanySpec } from './builders.js';
import { BLUEPRINTS } from './content.js';
import type { Options } from './options.js';
import { runTag } from './random.js';
import type { Random } from './random.js';
import { createPlatformAdmin, seedProduct } from './seed-config.js';
import type { ConfigContext, ProductWorld } from './seed-config.js';
import { seedEscalations } from './seed-escalations.js';
import { seedTickets } from './seed-tickets.js';
import { Sessions, SignInError } from './session.js';
import { Tally } from './tally.js';
import type { TasukeClient } from '@tasuke/sdk';

export interface SeedResult {
  readonly tag: string;
  readonly tally: Tally;
  readonly products: readonly ProductWorld[];
  /** Who can sign in through the development provider, by subject (not personal data). */
  readonly signIn: readonly { readonly role: AgentSpec['role']; readonly product: string | null; readonly subject: string; readonly email: string }[];
}

interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

/** Every item of a paged listing. */
async function all<T>(page: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const next = await page(cursor);
    items.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return items;
}

async function createCompanies(admin: TasukeClient, tally: Tally, random: Random, tag: string): Promise<{ specs: CompanySpec[]; ids: string[] }> {
  const existing = await all((cursor) => admin.companiesList({ limit: 100, ...(cursor === undefined ? {} : { cursor }) }));
  const specs = buildCompanies(random, tag, new Set(existing.map((company) => company.name.toLowerCase())));
  const ids: string[] = [];
  for (const spec of specs) {
    const { id } = await admin.companiesCreate({ name: spec.name });
    tally.add('companies');
    for (const domain of spec.domains) {
      await admin.companiesAddDomain(id, { domain });
      tally.add('companyDomains');
    }
    ids.push(id);
  }
  return { specs, ids };
}

/** One batch of dummy data, all through the API. Safe to run again: every name that must be unique carries the tag of the run. */
export async function runSeed(options: Options, random: Random, log: (line: string) => void, fetchFn?: typeof fetch): Promise<SeedResult> {
  const tag = runTag(random);
  const tally = new Tally();
  const sessions = new Sessions({ api: options.api, idp: options.idp, ...(fetchFn === undefined ? {} : { fetch: fetchFn }) });

  try {
    await sessions.anonymous().healthLive();
  } catch {
    throw new SignInError(`The API does not answer at ${options.api}. Is it running (pnpm --filter api dev)?`);
  }
  const admin = await sessions.signIn({ subject: options.adminSubject, email: options.adminEmail });
  log(`batch ${tag}`);

  const context: ConfigContext = { admin, sessions, tally, random, tag, provider: options.provider, log };

  const platformAdmin = await createPlatformAdmin(context, platformAdminAgent(tag, fullNames(random, 1)[0] as string));

  const products = await all((cursor) => admin.productsList({ limit: 100, ...(cursor === undefined ? {} : { cursor }) }));
  const taken = { names: new Set(products.map((product) => product.name.toLowerCase())), prefixes: new Set(products.map((product) => product.prefix)) };

  const worlds: ProductWorld[] = [];
  for (const blueprint of BLUEPRINTS.slice(0, options.products)) {
    const world = await seedProduct(context, blueprint, taken);
    taken.names.add(world.identity.name.toLowerCase());
    taken.prefixes.add(world.identity.prefix);
    worlds.push(world);
  }

  const companies = await createCompanies(admin, tally, random, tag);
  log(`companies: ${String(companies.ids.length)}`);

  const shares = shareTickets(options.tickets, worlds.length);
  for (const [index, world] of worlds.entries()) {
    const seeded = await seedTickets({ sessions, tally, random, tag, companies: companies.specs, companyIds: companies.ids, log }, world, shares[index] ?? 0, index === 0);
    if (seeded !== undefined) await seedEscalations({ tally, random, log }, world, seeded);
  }

  const signIn = [
    { role: platformAdmin.role, product: null, subject: platformAdmin.subject, email: platformAdmin.email },
    ...worlds.flatMap((world) => world.agents.map((agent) => ({ role: agent.role, product: world.identity.prefix, subject: agent.subject, email: agent.email }))),
  ];
  return { tag, tally, products: worlds, signIn };
}
