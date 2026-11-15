// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { useMoveDestinations } from '../useMoveDestinations';

let api: Mock<(url: string, options?: Record<string, unknown>) => Promise<unknown>>;
beforeEach(() => {
  api = vi.fn();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const OBRAS = { id: 'p2', name: 'Obras', topics: [{ id: 't1', name: 'Cuenta', parentTopicId: null, depth: 1 }] };

// ADR-0095 section 2: the destinations come from the organization's list (the BFF's /api/ticket-move-targets), any product that takes tickets, even one where the agent
// holds no role.
describe('useMoveDestinations', () => {
  it('reads the destinations once from the BFF and leaves out the product of the ticket', async () => {
    api.mockResolvedValue({ items: [{ id: 'p1', name: 'Portal', topics: [] }, OBRAS] });
    const { destinations, status, read } = useMoveDestinations();
    expect(status.value).toBe('loading');
    await read('p1');
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/api/ticket-move-targets');
    expect(destinations.value).toEqual([OBRAS]);
    expect(status.value).toBe('ready');
  });

  it('says the read failed and keeps no destination, and a retry reads again', async () => {
    api.mockRejectedValueOnce(new Error('down'));
    const { destinations, status, read } = useMoveDestinations();
    await read('p1');
    expect(status.value).toBe('error');
    expect(destinations.value).toEqual([]);

    api.mockResolvedValueOnce({ items: [OBRAS] });
    await read('p1');
    expect(status.value).toBe('ready');
    expect(destinations.value).toEqual([OBRAS]);
  });

  it('keeps only the answer of the latest read', async () => {
    let finishFirst!: (value: unknown) => void;
    api.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
    api.mockResolvedValueOnce({ items: [OBRAS] });
    const { destinations, status, read } = useMoveDestinations();
    const first = read('p1');
    await read('p3');
    finishFirst({ items: [{ id: 'p9', name: 'Tarde', topics: [] }] });
    await first;
    await flushPromises();
    expect(destinations.value).toEqual([OBRAS]);
    expect(status.value).toBe('ready');
  });
});
