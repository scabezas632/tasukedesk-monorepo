import type { SlackConnection } from '../../src/installation/application/ports/slack-connection.js';

/** `SlackConnection` set by the test: whether the installation has a Slack app connected right now, and whether its signing secret is saved. */
export class FakeSlackConnection implements SlackConnection {
  constructor(
    public connected = false,
    public signingSecretSaved = connected,
  ) {}

  isConnected(): Promise<boolean> {
    return Promise.resolve(this.connected);
  }

  hasSigningSecret(): Promise<boolean> {
    return Promise.resolve(this.connected && this.signingSecretSaved);
  }
}
