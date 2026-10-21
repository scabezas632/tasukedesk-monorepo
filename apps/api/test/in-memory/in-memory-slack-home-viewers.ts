import type { SlackHomeViewers } from '../../src/slack/application/ports/slack-home.js';

/** The in-memory twin of `MongoSlackHomeViewers`: one organization, one entry per Slack user. */
export class InMemorySlackHomeViewers implements SlackHomeViewers {
  readonly entries = new Map<string, { readonly agentId: string; readonly lastOpenedAt: Date }>();

  opened(slackUserId: string, agentId: string, at: Date): Promise<void> {
    const entry = this.entries.get(slackUserId);
    if (entry === undefined || entry.lastOpenedAt.getTime() <= at.getTime()) this.entries.set(slackUserId, { agentId, lastOpenedAt: at });
    return Promise.resolve();
  }

  forget(slackUserId: string): Promise<void> {
    this.entries.delete(slackUserId);
    return Promise.resolve();
  }

  slackUsersOf(agentIds: readonly string[], since: Date): Promise<string[]> {
    const found = [...this.entries].filter(([, entry]) => agentIds.includes(entry.agentId) && entry.lastOpenedAt.getTime() >= since.getTime()).map(([slackUserId]) => slackUserId);
    return Promise.resolve(found);
  }
}
