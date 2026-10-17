import { describe, expect, it, vi } from 'vitest';
import type { WorkflowVersion } from '@tasuke/sdk';
import { createWorkflowVersions, workflowVersionUrl } from '../workflow-versions';

const version = (productId: string, number: number): WorkflowVersion => ({ id: `${productId}-${String(number)}`, number, productId, publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] });

describe('the workflow versions a screen reads', () => {
  it('reads a version once per product and number, however many tickets ask for it at the same time', async () => {
    const fetch = vi.fn((productId: string, number: number) => Promise.resolve(version(productId, number)));
    const workflows = createWorkflowVersions(fetch);
    const [a, b] = await Promise.all([workflows.load('p', 2), workflows.load('p', 2)]);
    expect(a).toEqual(version('p', 2));
    expect(b).toBe(a);
    await workflows.load('p', 3);
    await workflows.load('q', 2);
    expect(fetch.mock.calls).toEqual([
      ['p', 2],
      ['p', 3],
      ['q', 2],
    ]);
  });

  it('answers a version it already read at once, and nothing for one it has not read yet', async () => {
    let answer: (value: WorkflowVersion) => void = () => undefined;
    const workflows = createWorkflowVersions(() => new Promise((resolve) => (answer = resolve)));
    expect(workflows.peek('p', 2)).toBeUndefined();
    const loading = workflows.load('p', 2);
    expect(workflows.peek('p', 2)).toBeUndefined(); // asked for, not there yet
    answer(version('p', 2));
    await loading;
    expect(workflows.peek('p', 2)).toEqual(version('p', 2));
  });

  it('does not keep a failure: the next request asks again', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(version('p', 2));
    const workflows = createWorkflowVersions(fetch);
    await expect(workflows.load('p', 2)).rejects.toThrow('offline');
    expect(workflows.peek('p', 2)).toBeUndefined();
    await expect(workflows.load('p', 2)).resolves.toEqual(version('p', 2));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reads through the BFF route of a version', () => {
    expect(workflowVersionUrl('p', 2)).toBe('/api/products/p/workflow-versions/2');
  });
});
