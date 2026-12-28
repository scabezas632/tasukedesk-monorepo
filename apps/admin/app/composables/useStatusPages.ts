import type { ConfigureStatusPagesRequest, StatusPages } from '@tasuke/sdk';
import { browserTimeZone } from '../utils/products';
import type { StatusPageAddress } from '../utils/status-pages';
import { useKept } from './useBulletins';

/** Everything the page of the public status pages changes (ADR-0173 §8), each page by its `key`. Each one rejects with the refusal of the API. */
export interface StatusPagesActions {
  turn(page: string, on: boolean): Promise<void>;
  /** Where a page answers. */
  move(page: string, address: StatusPageAddress): Promise<void>;
  /** What all of them share. */
  configure(settings: ConfigureStatusPagesRequest): Promise<void>;
}

/** The public status pages and the ways to change them. After a change, and after a refusal, they are read again: what is on screen may be old. */
export function useStatusPages() {
  const api = useApi();
  const url = '/api/status-pages';
  const kept = useKept(() => api<StatusPages>(url));
  async function send(path: string, method: 'PUT' | 'PATCH', body: Record<string, unknown>): Promise<void> {
    try {
      await api(`${url}/${path}`, { method, body });
    } finally {
      await kept.refresh();
    }
  }
  const of = (page: string): string => encodeURIComponent(page);
  const actions: StatusPagesActions = {
    // The pages take the zone of whoever turns the first one on, and keep the one they have.
    turn: (page, on) => send(`${of(page)}/switch`, 'PUT', on ? { on, timeZone: browserTimeZone() } : { on }),
    move: (page, address) => send(`${of(page)}/address`, 'PUT', { ...address }),
    configure: (settings) => send('settings', 'PATCH', { ...settings }),
  };
  return { ...kept, actions };
}
