import { describe, expect, it } from 'vitest';
import { slackChannelKeyOf, slackChannelTargetOf } from '../slack-channel-binding.js';
import type { SlackChannelTarget } from '../slack-channel-binding.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';

/** The key of a channel binding is encoded and read back in one place only. */
describe('the key of a Slack channel binding', () => {
  it.each<[string, SlackChannelTarget]>([
    ['a product', { kind: 'PRODUCT', productId: PRODUCT }],
    ['a team', { kind: 'TEAM', teamId: TEAM }],
    ['the triage queue', { kind: 'TRIAGE' }],
  ])('reads back the target of %s from its key', (_, target) => {
    expect(slackChannelTargetOf(slackChannelKeyOf(target))).toEqual(target);
  });
});
