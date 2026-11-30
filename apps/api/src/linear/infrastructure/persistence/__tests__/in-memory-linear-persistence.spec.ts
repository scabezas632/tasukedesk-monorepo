import { describe } from 'vitest';
import { InMemoryLinearCommentLinkRepository, InMemoryLinearCommentRefusalRepository, InMemoryLinearConnectionAttemptStore, InMemoryLinearConnectionRepository, InMemoryLinearIssueStateChanges, InMemoryLinearProductLinkRepository, InMemoryLinearTicketIssueRepository, InMemoryLinearWebhookDeliveries, InMemoryLinearWorkspaceTenants } from '../../../../../test/fakes/in-memory-linear.js';
import { linearCommentLinkRepositoryContract } from './linear-comment-link-persistence.contract.js';
import { linearCommentRefusalRepositoryContract } from './linear-comment-refusal-persistence.contract.js';
import { linearTicketIssueRepositoryContract } from './linear-ticket-issue-persistence.contract.js';
import { linearProductLinkRepositoryContract } from './linear-product-link-persistence.contract.js';
import { linearWebhookDeliveriesContract } from './linear-webhook-deliveries.contract.js';
import { linearIssueStateChangesContract } from './linear-issue-state-changes.contract.js';
import { linearWorkspaceTenantsContract } from './linear-workspace-tenants.contract.js';
import { linearConnectionAttemptStoreContract, linearConnectionRepositoryContract } from './linear-persistence.contract.js';

describe('InMemoryLinearConnectionRepository', () => {
  linearConnectionRepositoryContract(() => {
    const repository = new InMemoryLinearConnectionRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearConnectionAttemptStore', () => {
  linearConnectionAttemptStoreContract(() => Promise.resolve({ store: new InMemoryLinearConnectionAttemptStore(), reset: () => Promise.resolve() }));
});

describe('InMemoryLinearProductLinkRepository', () => {
  linearProductLinkRepositoryContract(() => {
    const repository = new InMemoryLinearProductLinkRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearTicketIssueRepository', () => {
  linearTicketIssueRepositoryContract(() => {
    const repository = new InMemoryLinearTicketIssueRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearCommentLinkRepository', () => {
  linearCommentLinkRepositoryContract(() => {
    const repository = new InMemoryLinearCommentLinkRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearWorkspaceTenants', () => {
  linearWorkspaceTenantsContract(() => Promise.resolve({ workspaces: new InMemoryLinearWorkspaceTenants(), reset: () => Promise.resolve() }));
});

describe('InMemoryLinearWebhookDeliveries', () => {
  linearWebhookDeliveriesContract(() => Promise.resolve({ deliveries: new InMemoryLinearWebhookDeliveries(), reset: () => Promise.resolve() }));
});

describe('InMemoryLinearCommentRefusalRepository', () => {
  linearCommentRefusalRepositoryContract(() => {
    const repository = new InMemoryLinearCommentRefusalRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryLinearIssueStateChanges', () => {
  linearIssueStateChangesContract(() => Promise.resolve({ changes: new InMemoryLinearIssueStateChanges(), reset: () => Promise.resolve() }));
});
