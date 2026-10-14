import type { SlackChannelBindings } from '../../src/slack/application/ports/slack-channels.js';
import type { SlackChannelBinding, SlackChannelKey } from '../../src/slack/domain/slack-channel-binding.js';

/** The in-memory twin of `MongoSlackChannelBindings`, for use case tests: one organization, one binding per key. */
export class InMemorySlackChannelBindings implements SlackChannelBindings {
  private readonly bindings = new Map<SlackChannelKey, SlackChannelBinding>();

  find(key: SlackChannelKey): Promise<SlackChannelBinding | undefined> {
    return Promise.resolve(this.bindings.get(key));
  }

  teamsAt(channelId: string): Promise<readonly string[]> {
    return Promise.resolve([...this.bindings.values()].filter((binding) => binding.channelId === channelId && binding.key.startsWith('TEAM:')).map((binding) => binding.key.slice('TEAM:'.length)));
  }

  put(binding: SlackChannelBinding): Promise<void> {
    this.bindings.set(binding.key, binding);
    return Promise.resolve();
  }

  remove(key: SlackChannelKey): Promise<void> {
    this.bindings.delete(key);
    return Promise.resolve();
  }

  all(): SlackChannelBinding[] {
    return [...this.bindings.values()];
  }
}
