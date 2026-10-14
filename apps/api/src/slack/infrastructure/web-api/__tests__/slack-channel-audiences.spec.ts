import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { Option, Result } from '../../../../shared/kernel/result.js';
import { SlackNotConnectedError, SlackUnavailableError } from '../../../domain/slack.errors.js';
import type { SlackChannel, SlackChannelDirectory } from '../../../application/ports/slack-channels.js';
import { CachedSlackChannelAudiences } from '../slack-channel-audiences.js';

const NOW = new Date('2026-10-13T12:00:00.000Z');

class FakeDirectory implements Pick<SlackChannelDirectory, 'memberChannel'> {
  answer: Result<Option<SlackChannel>, SlackNotConnectedError | SlackUnavailableError> = Ok(Some({ id: 'C1', name: 'support', isPrivate: false, external: false }));
  calls = 0;
  memberChannel(): Promise<Result<Option<SlackChannel>, SlackNotConnectedError | SlackUnavailableError>> {
    this.calls += 1;
    return Promise.resolve(this.answer);
  }
}

/** Golden rule 2: whether a channel is shared with another organization is asked of Slack, not only kept from when it was chosen. */
describe('the audience of a Slack channel', () => {
  let clock: FakeClock;
  let directory: FakeDirectory;
  let audiences: CachedSlackChannelAudiences;
  let workspace: string | undefined;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    directory = new FakeDirectory();
    workspace = 'T1';
    audiences = new CachedSlackChannelAudiences(directory, clock, () => workspace);
  });

  it('is internal for a channel of the workspace only, and external once Slack says it is shared (Slack Connect)', async () => {
    expect(await audiences.audienceOf('C1')).toBe('INTERNAL');

    directory.answer = Ok(Some({ id: 'C1', name: 'support', isPrivate: false, external: true }));
    clock.advance({ seconds: 61 });

    expect(await audiences.audienceOf('C1')).toBe('EXTERNAL');
  });

  it('asks Slack at most once a minute per channel', async () => {
    await audiences.audienceOf('C1');
    clock.advance({ seconds: 59 });
    await audiences.audienceOf('C1');

    expect(directory.calls).toBe(1);
  });

  it('is external for a channel Slack no longer shows to the bot: nothing internal is risked on it', async () => {
    directory.answer = Ok(None);

    expect(await audiences.audienceOf('C1')).toBe('EXTERNAL');
  });

  it('is unknown, and not kept, when Slack does not answer', async () => {
    directory.answer = Err(new SlackUnavailableError());
    expect(await audiences.audienceOf('C1')).toBeUndefined();

    directory.answer = Ok(Some({ id: 'C1', name: 'support', isPrivate: false, external: false }));
    expect(await audiences.audienceOf('C1')).toBe('INTERNAL');
  });

  it('asks Slack again once the app is connected to another workspace: what one workspace said of a channel id belongs to no other', async () => {
    await audiences.audienceOf('C1');
    directory.answer = Ok(Some({ id: 'C1', name: 'support', isPrivate: false, external: true }));
    workspace = 'T2';

    expect(await audiences.audienceOf('C1')).toBe('EXTERNAL');
    expect(directory.calls).toBe(2);
  });

  it('is external when the token is refused: a retry cannot fix it, and nothing internal is risked', async () => {
    directory.answer = Err(new SlackNotConnectedError());

    expect(await audiences.audienceOf('C1')).toBe('EXTERNAL');
  });
});
