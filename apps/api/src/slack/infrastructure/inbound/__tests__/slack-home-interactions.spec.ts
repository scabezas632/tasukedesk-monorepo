import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { EscalationTransitionNotAllowedError } from '../../../../escalations/domain/escalation.errors.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { PublishSlackHomeCommand } from '../../../application/publish-slack-home.js';
import { SlackHomeAction } from '../slack-actions.js';
import { slackInboundCopyOf } from '../slack-inbound-copy.js';
import type { SlackActors } from '../slack-inbound-ports.js';
import { SlackHomeInteractions } from '../slack-home-interactions.js';
import type { HomeInbound } from '../slack-home-interactions.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const copy = slackInboundCopyOf('es');

const agent = (agentId: string, teamIds: readonly string[]): AgentActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });
const ADA = agent('00000000-0000-7000-8000-0000000000a9', [HELP_DESK]);
const GRACE = agent('00000000-0000-7000-8000-0000000000a8', [SPECIALISTS]);

class Refused extends DomainError {
  constructor(readonly code: string) {
    super('refused');
  }
}

/** A use case that records what it was asked and answers what the test set. */
class Recorded<C, T> {
  readonly calls: C[] = [];
  next: Result<T, DomainError>;
  constructor(ok: T) {
    this.next = Ok(ok);
  }
  refuse(error: DomainError | string): void {
    this.next = Err(typeof error === 'string' ? new Refused(error) : error);
  }
  execute = (command: C): Promise<never> => {
    this.calls.push(command);
    return Promise.resolve(this.next as never);
  };
}

class FakeActors implements SlackActors {
  readonly agents = new Map<string, AgentActorRef>([
    ['U0ADA', ADA],
    ['U0GRACE', GRACE],
  ]);
  actorOf(slackUserId: string): Promise<AgentActorRef | undefined> {
    return Promise.resolve(this.agents.get(slackUserId));
  }
}

const useCasesOf = () => ({
  takeEscalation: new Recorded({ escalationId: ESCALATION, state: 'IN_PROGRESS' }),
});

const opened = (userId: string, hash?: string): HomeInbound => ({ kind: 'HOME_OPENED', userId, teamId: 'T0ACME', hash });
const refresh = (userId: string, hash?: string): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 't', viewId: 'V1', hash, action: SlackHomeAction.REFRESH, value: {} });
const take = (userId: string, escalationId = ESCALATION): HomeInbound => ({ kind: 'HOME_ACTION', userId, triggerId: 't', viewId: 'V1', hash: 'h1', action: SlackHomeAction.TAKE_ESCALATION, value: { escalationId } });

/** ADR-0074 §3-§5: what the agent does in their Home tab, the agent's own view and not a channel: no audience to check, only who the Slack user is. */
describe('SlackHomeInteractions', () => {
  let useCases: ReturnType<typeof useCasesOf>;
  let actors: FakeActors;
  let logger: FakeAppLogger;
  let homes: PublishSlackHomeCommand[];
  let interactions: SlackHomeInteractions;

  beforeEach(() => {
    homes = [];
    useCases = useCasesOf();
    actors = new FakeActors();
    logger = new FakeAppLogger();
    const publish = { execute: (command: PublishSlackHomeCommand) => (homes.push(command), Promise.resolve({ kind: 'PUBLISHED' as const })) };
    interactions = new SlackHomeInteractions({ tenantId: TEST_TENANT_ID, actors, publish, useCases, copy, logger });
  });

  const nothingExecuted = (): boolean => Object.values(useCases).every((useCase) => useCase.calls.length === 0);

  describe('opening and Refresh', () => {
    it.each([
      ['opened', opened('U0ADA', 'h1')],
      ['refreshed', refresh('U0ADA', 'h1')],
    ])('publishes the Home read as the mapped agent when it is %s, over the view Slack had', async (_, inbound) => {
      await interactions.handle(inbound);

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: 'h1' }]);
      expect(nothingExecuted()).toBe(true);
    });

    it('publishes the fixed view for a Slack user who maps to no agent, and nothing else', async () => {
      await interactions.handle(opened('U0NOBODY'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_actor_unmapped']);
    });

    it('lets a fault through for the sink to log', async () => {
      actors.actorOf = () => Promise.reject(new TypeError('slack down'));

      await expect(interactions.handle(opened('U0ADA'))).rejects.toThrow(TypeError);
    });
  });

  // ADR-0074 §3, ADR-0055 §1: «Take escalation» goes to TakeEscalation with the mapped agent; its policy decides, and the Home is published again either way.
  describe('«Take escalation»', () => {
    it('takes the escalation as the mapped agent and publishes their Home again with the outcome at the top', async () => {
      await interactions.handle(take('U0GRACE'));

      expect(useCases.takeEscalation.calls).toEqual([{ actor: GRACE, escalationId: ESCALATION }]);
      // Read again now: no hash, so the outcome is never lost to a publication made meanwhile.
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0GRACE', actor: GRACE, hash: undefined, notice: copy.escalationTaken }]);
    });

    it('executes nothing for a Slack user who maps to no agent, and publishes the fixed view', async () => {
      await interactions.handle(take('U0NOBODY'));

      expect(nothingExecuted()).toBe(true);
      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined }]);
      expect(logger.warnings.map((warning) => warning.event)).toEqual(['slack_actor_unmapped']);
    });

    it.each([
      ['a member of another team', 'ESCALATION_ACTION_NOT_ALLOWED', copy.escalationNotTargetMember],
      ['a closed escalation', new EscalationTransitionNotAllowedError('RESOLVED'), copy.escalationClosed],
      ['an escalation someone took first', new EscalationTransitionNotAllowedError('IN_PROGRESS'), copy.errors['INVALID_ESCALATION_TRANSITION']],
      ['an escalation that is not found', 'ESCALATION_NOT_FOUND', copy.errors['ESCALATION_NOT_FOUND']],
    ])('tells %s with today\'s texts at the top of the Home, logged with its code only', async (_, error, said) => {
      useCases.takeEscalation.refuse(error);

      await interactions.handle(take('U0ADA'));

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: said }]);
      expect(logger.warnings).toEqual([{ event: 'slack_action_refused', fields: { code: typeof error === 'string' ? error : error.code } }]);
    });

    it('uses the button value only to name ids: a forged value is parsed, not trusted (the use case decides)', async () => {
      const FORGED = '00000000-0000-7000-8000-0000000000ff';
      useCases.takeEscalation.refuse('ESCALATION_NOT_FOUND');

      await interactions.handle(take('U0ADA', FORGED));

      expect(useCases.takeEscalation.calls).toEqual([{ actor: ADA, escalationId: FORGED }]);
    });

    it('tells a fault at the top of the Home and lets it through for the sink to log', async () => {
      useCases.takeEscalation.execute = () => Promise.reject(new TypeError('mongo down'));

      await expect(interactions.handle(take('U0GRACE'))).rejects.toThrow(TypeError);

      expect(homes).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0GRACE', actor: GRACE, hash: undefined, notice: copy.failed }]);
    });
  });
});
