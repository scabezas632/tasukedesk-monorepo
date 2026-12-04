// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlackDirectMessages } from '../useSlackDirectMessages';

let api: ReturnType<typeof vi.fn>;
let answer: () => Promise<unknown>;

beforeEach(() => {
  answer = () => Promise.resolve({ status: 'AVAILABLE' });
  api = vi.fn(() => answer());
  Object.assign(globalThis, { useApi: () => api });
});

/** ADR-0140 §3, §5: whether this agent can receive Slack direct messages, read from the BFF. */
describe('whether Slack direct messages reach the agent', () => {
  it('knows nothing until it is read', () => {
    const slack = useSlackDirectMessages();
    expect(slack.status.value).toBeUndefined();
    expect(slack.failed.value).toBe(false);
    expect(api).not.toHaveBeenCalled();
  });

  it.each(['AVAILABLE', 'ORGANIZATION_OFF', 'NO_SLACK_USER'])('reads %s', async (status) => {
    answer = () => Promise.resolve({ status });
    const slack = useSlackDirectMessages();
    await slack.load();
    expect(api).toHaveBeenCalledWith('/api/me/slack-direct-messages');
    expect(slack.status.value).toBe(status);
    expect(slack.failed.value).toBe(false);
  });

  it('says the read failed (Slack cannot be reached), and recovers on the next read', async () => {
    answer = () => Promise.reject(Object.assign(new Error('503'), { statusCode: 503 }));
    const slack = useSlackDirectMessages();
    await slack.load();
    expect(slack.failed.value).toBe(true);
    expect(slack.status.value).toBeUndefined();
    answer = () => Promise.resolve({ status: 'AVAILABLE' });
    await slack.load();
    expect(slack.failed.value).toBe(false);
    expect(slack.status.value).toBe('AVAILABLE');
  });
});
