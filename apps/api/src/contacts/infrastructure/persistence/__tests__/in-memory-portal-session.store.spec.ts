import { describe } from 'vitest';
import { InMemoryPortalSessionStore } from '../../../../../test/fakes/in-memory-portal-session.store.js';
import { portalSessionStoreContract } from './portal-session.store.contract.js';

describe('the in-memory sessions of the portals', () => portalSessionStoreContract(() => Promise.resolve(new InMemoryPortalSessionStore())));
