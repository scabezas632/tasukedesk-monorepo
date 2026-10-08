import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_AGENT_SESSION_CONFIG, parseAgentSessionEnv } from '../agent-session.config.js';

/** The numbers docs/07 and ADR-0040 state for the panel session: this is the gate between them and the code the module builds. */
describe('parseAgentSessionEnv (ADR-0040, docs/07)', () => {
  it('defaults to a session of at most 10 hours that dies after 2 idle hours, refreshed at most 10 times a minute', () => {
    expect(parseAgentSessionEnv({})).toEqual({
      policy: { maxSeconds: 36_000, idleSeconds: 7_200 },
      refreshBudget: { limit: 10, windowSeconds: 60, maxKeys: 10_000 },
    });
    expect(parseAgentSessionEnv({})).toEqual(DEFAULT_AGENT_SESSION_CONFIG);
  });

  it('reads every number from the environment, blank values meaning the default', () => {
    expect(
      parseAgentSessionEnv({
        AGENT_SESSION_MAX_SECONDS: '43200',
        AGENT_SESSION_IDLE_SECONDS: '3600',
        AGENT_SESSION_REFRESH_LIMIT: '4',
        AGENT_SESSION_REFRESH_WINDOW_SECONDS: '  ',
      }),
    ).toEqual({ policy: { maxSeconds: 43_200, idleSeconds: 3_600 }, refreshBudget: { limit: 4, windowSeconds: 60, maxKeys: 10_000 } });
  });

  it.each([
    ['AGENT_SESSION_MAX_SECONDS', '899'],
    ['AGENT_SESSION_MAX_SECONDS', '2592001'],
    ['AGENT_SESSION_MAX_SECONDS', 'a day'],
    ['AGENT_SESSION_IDLE_SECONDS', '0'],
    ['AGENT_SESSION_IDLE_SECONDS', '899'], // shorter than the access token: the BFF could never refresh in time
    ['AGENT_SESSION_IDLE_SECONDS', '1.5'],
    ['AGENT_SESSION_REFRESH_LIMIT', '0'],
    ['AGENT_SESSION_REFRESH_LIMIT', '100000000'],
    ['AGENT_SESSION_REFRESH_WINDOW_SECONDS', '86401'],
  ])('fails the boot, naming only the variable, when %s is %s', (name, value) => {
    let thrown: unknown;
    try {
      parseAgentSessionEnv({ [name]: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidEnvironmentError);
    expect((thrown as InvalidEnvironmentError).variables).toEqual([name]);
    expect((thrown as Error).message).not.toContain(value);
  });
});
