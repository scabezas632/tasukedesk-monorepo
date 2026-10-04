import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { InMemoryAgentRepository } from '../../../../../test/in-memory/in-memory-agent.repository.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { ActorRefAssembler } from '../../../application/actor-ref.assembler.js';
import { AuthenticationNotConfiguredError } from '../../../domain/identity.errors.js';
import { AgentAuthGuard } from '../agent-auth.guard.js';

const context = (headers: Record<string, string> = {}): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

describe('AgentAuthGuard in a deployment without the signing key', () => {
  let errorLog: MockInstance<Logger['error']>;
  let guard: AgentAuthGuard;

  beforeEach(() => {
    errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guard = new AgentAuthGuard(undefined, new InMemoryAgentRepository(), new ActorRefAssembler({ teamIdsOf: () => Promise.resolve([]) }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers the not-configured problem to every request', async () => {
    for (let i = 0; i < 3; i += 1) {
      const failure = await guard.canActivate(context()).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(DomainProblemException);
      expect((failure as DomainProblemException).domainError).toBeInstanceOf(AuthenticationNotConfiguredError);
    }
  });

  it('logs the misconfiguration once, not on every request (an operator problem must not become a log flood)', async () => {
    for (let i = 0; i < 50; i += 1) await guard.canActivate(context()).catch(() => undefined);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(String(errorLog.mock.calls[0]?.[0])).toContain('agent_auth_not_configured variable=AGENT_TOKEN_SIGNING_KEY');
  });
});
