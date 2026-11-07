import type { SealedSecret } from '../../src/shared/kernel/sealed-secret.js';
import type { StoredSlackApp, StoredSlackAppStore, StoredSlackAppTokens } from '../../src/slack/infrastructure/installation-slack-app.js';

/**
 * `StoredSlackAppStore` in memory, for the tests of the installation's Slack app: each write is one synchronous step, so it is as atomic as the Mongo store.
 * `failing: true` plays a store that cannot be read.
 */
export class InMemoryInstallationSlackAppStore implements StoredSlackAppStore {
  stored: StoredSlackApp | undefined;
  failing = false;

  get(): Promise<StoredSlackApp | undefined> {
    return this.failing ? Promise.reject(new Error('down')) : Promise.resolve(this.stored);
  }

  putTokens(app: StoredSlackAppTokens): Promise<StoredSlackApp> {
    const kept = this.stored?.workspace.teamId === app.workspace.teamId ? this.stored.signingSecret : undefined;
    const { botToken, appToken, workspace, connectedAt } = app;
    this.stored = { botToken, appToken, workspace, connectedAt, ...(kept === undefined ? {} : { signingSecret: kept }) };
    return Promise.resolve(this.stored);
  }

  putSigningSecret(signingSecret: SealedSecret): Promise<StoredSlackApp | undefined> {
    if (this.stored === undefined) return Promise.resolve(undefined);
    this.stored = { ...this.stored, signingSecret };
    return Promise.resolve(this.stored);
  }

  delete(): Promise<void> {
    this.stored = undefined;
    return Promise.resolve();
  }
}
