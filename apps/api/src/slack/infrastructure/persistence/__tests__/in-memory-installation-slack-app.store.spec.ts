import { describe } from 'vitest';
import { InMemoryInstallationSlackAppStore } from '../../../../../test/fakes/in-memory-installation-slack-app-store.js';
import { installationSlackAppStoreContract } from './installation-slack-app-store.contract.js';

describe('InMemoryInstallationSlackAppStore', () => {
  installationSlackAppStoreContract(() => Promise.resolve(new InMemoryInstallationSlackAppStore()));
});
