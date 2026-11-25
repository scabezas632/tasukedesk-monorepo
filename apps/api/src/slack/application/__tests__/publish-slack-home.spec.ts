import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { HomeContent, SlackHomePublication, SlackHomePublishOutcome, SlackHomeView } from '../ports/slack-home.js';
import { PublishSlackHome } from '../publish-slack-home.js';
import { SLACK_HOME_REFRESH_TASK } from '../slack-home-refresh.js';

const ADA: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a9', tenantAdmin: false, memberships: [], teamIds: [] };
const CONTENT: HomeContent = {
  at: new Date('2026-10-20T14:00:00.000Z'),
  slaAtRisk: { kind: 'HIDDEN' },
  myTickets: { kind: 'HIDDEN' },
  pendingCommunication: { kind: 'HIDDEN' },
  pendingUnassigned: null,
  myEscalations: { kind: 'HIDDEN' }, teamEscalations: { kind: 'HIDDEN' },
  teamIds: [],
  teamProductId: null,
  productTickets: [],
};
const HOME: SlackHomeView = { type: 'home', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'home of Ana Pérez' } }] };
const NOW = new Date('2026-10-20T14:00:00.000Z');
const UNMAPPED: SlackHomeView = { type: 'home', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'unmapped' } }] };

function setup(outcome: SlackHomePublishOutcome = { kind: 'PUBLISHED' }) {
  const composed: AgentActorRef[] = [];
  const published: SlackHomePublication[] = [];
  const notices: Array<string | undefined> = [];
  const logger = new FakeAppLogger();
  const paced: string[] = [];
  const pace = {
    takeNow: (installation: string, now: Date) => void paced.push(`now ${installation} ${now.toISOString()}`),
    pauseUntil: (installation: string, until: Date) => void paced.push(`pause ${installation} ${until.toISOString()}`),
  };
  const scheduler = new InMemoryScheduler(new FakeIdGenerator());
  const publish = new PublishSlackHome({
    pace,
    scheduler,
    clock: new FakeClock(NOW),
    compose: { execute: ({ actor }) => (composed.push(actor), Promise.resolve(CONTENT)) },
    views: { home: (content, notice) => (notices.push(notice), content === CONTENT ? HOME : UNMAPPED), unmapped: () => UNMAPPED },
    publisher: { publish: (publication) => (published.push(publication), Promise.resolve(outcome)) },
    logger,
  });
  return { composed, published, notices, logger, publish, paced, scheduler };
}

/** ADR-0074 §4, §5, §6: the Home of one Slack user, read as their agent, or the fixed view when they map to none. */
describe('PublishSlackHome', () => {
  it('publishes the Home read as the agent, for that Slack user only, over the view Slack had', async () => {
    const { composed, published, publish } = setup();

    expect(await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: 'h1' })).toEqual({ kind: 'PUBLISHED' });

    expect(composed).toEqual([ADA]);
    expect(published).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', view: HOME, hash: 'h1' }]);
  });

  it('writes the notice of the agent\'s last action at the top of their Home', async () => {
    const { notices, publish } = setup();

    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, notice: 'Tomaste la derivación.' });
    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined });

    expect(notices).toEqual(['Tomaste la derivación.', undefined]);
  });

  it('publishes the fixed view, reading nothing, for a Slack user without an agent', async () => {
    const { composed, published, publish } = setup();

    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', actor: undefined, hash: undefined });

    expect(composed).toEqual([]);
    expect(published).toEqual([{ tenantId: TEST_TENANT_ID, slackUserId: 'U0NOBODY', view: UNMAPPED, hash: undefined }]);
  });

  // ADR-0074 §5: an opening or a Refresh goes first; the queued republications yield their next slot to it.
  it('takes the next slot of the pace for an opening or a Refresh, and none for a queued republication (it reserved its own)', async () => {
    const { paced, publish } = setup();

    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: 'h1' });
    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, queued: true });

    expect(paced).toEqual([`now ${TEST_TENANT_ID} ${NOW.toISOString()}`]);
  });

  it('answers a 429 of an opening with a republication at Retry-After, read then, and holds the queued ones until that instant', async () => {
    const { paced, publish, scheduler } = setup({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 });

    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: 'h1' });

    const until = new Date(NOW.getTime() + 30_000);
    expect(paced).toEqual([`now ${TEST_TENANT_ID} ${NOW.toISOString()}`, `pause ${TEST_TENANT_ID} ${until.toISOString()}`]);
    expect(scheduler.pending().map(({ type, payload, runAt, dedupeKey }) => ({ type, payload, runAt, dedupeKey }))).toEqual([
      { type: SLACK_HOME_REFRESH_TASK, payload: { slackUserId: 'U0ADA' }, runAt: until, dedupeKey: 'slack-home:U0ADA' },
    ]);
  });

  it('leaves the 429 of a queued republication to its task (deferred at Retry-After), and holds the others until then', async () => {
    const { paced, publish, scheduler } = setup({ kind: 'RATE_LIMITED', retryAfterSeconds: 30 });

    await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined, queued: true });

    expect(paced).toEqual([`pause ${TEST_TENANT_ID} ${new Date(NOW.getTime() + 30_000).toISOString()}`]);
    expect(scheduler.pending()).toEqual([]);
  });

  it.each([
    [{ kind: 'RATE_LIMITED', retryAfterSeconds: 9 } as const, 'warn', { outcome: 'RATE_LIMITED', retryAfterSeconds: 9 }],
    [{ kind: 'FAILED', failure: 'PLATFORM', code: 'invalid_blocks' } as const, 'warn', { outcome: 'FAILED', failure: 'PLATFORM', code: 'invalid_blocks' }],
    [{ kind: 'HASH_CONFLICT' } as const, 'info', { outcome: 'HASH_CONFLICT' }],
  ])('logs a publication that did not happen (%o) with codes only, never the view', async (outcome, level, fields) => {
    const { logger, publish } = setup(outcome);

    expect(await publish.execute({ tenantId: TEST_TENANT_ID, slackUserId: 'U0ADA', actor: ADA, hash: undefined })).toEqual(outcome);

    const lines = level === 'warn' ? logger.warnings : logger.infos;
    expect(lines).toEqual([{ event: 'slack_home_not_published', fields }]);
    expect(JSON.stringify(logger.lines())).not.toContain('Ana');
  });
});
