import type { SlackConnection } from '../../src/installation/application/ports/slack-connection.js';

/** `SlackConnection` set by the test: whether the installation has a Slack app connected right now. */
export class FakeSlackConnection implements SlackConnection {
  constructor(public connected = false) {}

  isConnected(): Promise<boolean> {
    return Promise.resolve(this.connected);
  }
}
