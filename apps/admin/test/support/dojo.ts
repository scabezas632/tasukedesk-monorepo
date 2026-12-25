import { platformAdminClient } from './admin-api';
import { agent as administrator } from './ports';
import type { Workspace } from './seed';

/** Somebody with a role only in Dojo, in the product of `world` (ADR-0170 §9). */
export async function dojoPersonOf(world: Workspace, name: string, role: 'AUTHOR' | 'EDITOR'): Promise<{ id: string; subject: string; email: string; name: string }> {
  const admin = await platformAdminClient();
  const subject = `e2e-${name.toLowerCase()}-${world.prefix.toLowerCase()}`;
  const person = { subject, email: `${subject}@example.test`, name: `${name} ${world.prefix}` };
  const { id } = await admin.agentsRegister({ displayName: person.name, email: person.email });
  await admin.agentsLinkIdentity(id, { provider: administrator.provider, subject });
  await admin.agentsGrantKnowledgeRole(id, world.productId, { role });
  return { id, ...person };
}
