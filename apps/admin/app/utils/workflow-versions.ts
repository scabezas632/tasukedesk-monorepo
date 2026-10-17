import type { WorkflowVersion } from '@tasuke/sdk';

export type FetchWorkflowVersion = (productId: string, number: number) => Promise<WorkflowVersion>;

/** The BFF route of one published version of a product's workflow. */
export const workflowVersionUrl = (productId: string, number: number): string => `/api/products/${productId}/workflow-versions/${String(number)}`;

/**
 * The workflow versions a screen read. A ticket keeps the version it was created with and a published version never changes, so each one (by product and number) is read once,
 * however many tickets ask for it at the same time; a failure is not kept, and the next request asks again. `peek` answers a version already read, at once.
 */
export function createWorkflowVersions(fetch: FetchWorkflowVersion) {
  const pending = new Map<string, Promise<WorkflowVersion>>();
  const read = new Map<string, WorkflowVersion>();
  const keyOf = (productId: string, number: number): string => `${productId}:${String(number)}`;

  function load(productId: string, number: number): Promise<WorkflowVersion> {
    const key = keyOf(productId, number);
    let request = pending.get(key);
    if (request === undefined) {
      request = fetch(productId, number);
      pending.set(key, request);
      request.then(
        (workflow) => void read.set(key, workflow),
        () => void pending.delete(key), // a failure is not kept
      );
    }
    return request;
  }

  return { load, peek: (productId: string, number: number): WorkflowVersion | undefined => read.get(keyOf(productId, number)) };
}

export type WorkflowVersions = ReturnType<typeof createWorkflowVersions>;
