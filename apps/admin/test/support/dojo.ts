import { platformAdminClient } from './admin-api';
import { agent as administrator } from './ports';
import type { Workspace } from './seed';

interface Person {
  readonly id: string;
  readonly subject: string;
  readonly email: string;
  readonly name: string;
}

async function personOf(world: Workspace, name: string): Promise<Person> {
  const admin = await platformAdminClient();
  const subject = `e2e-${name.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase()}-${world.prefix.toLowerCase()}`;
  const person = { subject, email: `${subject}@example.test`, name: `${name} ${world.prefix}` };
  const { id } = await admin.agentsRegister({ displayName: person.name, email: person.email });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject });
  return { id, ...person };
}

/** Somebody with a role only in Dojo, in the product of `world` (ADR-0170 §9). */
export async function dojoPersonOf(world: Workspace, name: string, role: 'AUTHOR' | 'EDITOR'): Promise<Person> {
  const person = await personOf(world, name);
  await (await platformAdminClient()).agentsGrantKnowledgeRole(person.id, world.productId, { role });
  return person;
}

/** Somebody who only answers tickets: of Dojo they read what is published. */
export async function deskPersonOf(world: Workspace, name: string): Promise<Person> {
  const person = await personOf(world, name);
  await (await platformAdminClient()).agentsGrantRole(person.id, world.productId, { role: 'AGENT' });
  return person;
}

/** Somebody whose only role is «Publicador» of Shirase, of the organization (ADR-0173 §9). */
export async function publisherOf(world: Workspace, name: string): Promise<Person> {
  const person = await personOf(world, name);
  await (await platformAdminClient()).agentsGrantBulletinPublisher(person.id);
  return person;
}
