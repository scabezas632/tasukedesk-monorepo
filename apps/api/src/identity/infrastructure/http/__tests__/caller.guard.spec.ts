import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ContactAuthGuard } from '../../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { AgentAuthGuard } from '../agent-auth.guard.js';
import { CallerGuard } from '../caller.guard.js';

/** The header that is present says which guard authenticates: a customer names a product or (ADR-0116 §2) a group, an agent names neither. */
describe('CallerGuard (who asks: an agent or a customer)', () => {
  const guardsFor = (headers: Record<string, string>) => {
    const contact = { canActivate: vi.fn(() => Promise.resolve(true)) };
    const agent = { canActivate: vi.fn(() => Promise.resolve(true)) };
    const context = { switchToHttp: () => ({ getRequest: () => ({ headers }) }) } as unknown as ExecutionContext;
    return { contact, agent, run: () => new CallerGuard(contact as unknown as ContactAuthGuard, agent as unknown as AgentAuthGuard).canActivate(context) };
  };

  it.each([
    ['a product key', { 'product-key': 'p' }],
    ['a group key', { 'group-key': 'g' }],
    ['both keys (the customer guard refuses them with its generic 401)', { 'product-key': 'p', 'group-key': 'g' }],
  ])('asks the customer guard for a request with %s', async (_, headers) => {
    const { contact, agent, run } = guardsFor(headers);
    await run();
    expect(contact.canActivate).toHaveBeenCalledOnce();
    expect(agent.canActivate).not.toHaveBeenCalled();
  });

  it('asks the agent guard for a request that names no product nor group', async () => {
    const { contact, agent, run } = guardsFor({ authorization: 'Bearer a.b.c' });
    await run();
    expect(agent.canActivate).toHaveBeenCalledOnce();
    expect(contact.canActivate).not.toHaveBeenCalled();
  });
});
