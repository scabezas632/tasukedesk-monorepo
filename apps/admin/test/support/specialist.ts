import { platformAdminClient } from './admin-api';
import { agent } from './ports';
import type { Workspace } from './seed';

/** An agent of the world's product who works a specialist team of level 2 and not its help desk (ADR-0055): Grace, the world's agent, is the help desk. */
export interface Specialist {
  readonly id: string;
  readonly subject: string;
  readonly email: string;
  readonly teamId: string;
  readonly teamName: string;
}

/** Registers «Tomás Técnico» with a role in the world's product and puts him in a new level-2 team «Tecnología». */
export async function specialistOf(world: Workspace): Promise<Specialist> {
  const admin = await platformAdminClient();
  const subject = `e2e-tech-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const person = { subject, email: `${subject}@example.test` };
  const { id } = await admin.agentsRegister({ displayName: 'Tomás Técnico', email: person.email });
  await admin.agentsLinkIdentity(id, { provider: agent.provider, subject });
  await admin.agentsGrantRole(id, world.productId, { role: 'AGENT' });
  const teamName = 'Tecnología';
  const { id: teamId } = await world.asAgent.teamsCreate(world.productId, { name: teamName, level: 2 });
  await world.asAgent.teamsAddMember(teamId, { agentId: id });
  return { id, ...person, teamId, teamName };
}
