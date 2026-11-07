import type { AgentTicketView, TicketView } from '@tasuke/sdk';
import { createTicketCache } from '../utils/ticket-cache';
import { forgetAgentPreferences } from './useAgentPreferences';

let cache: ReturnType<typeof createTicketCache<AgentTicketView>> | undefined;

/** The one cache of open and prefetched tickets of this window. The next ticket is fetched ahead, so j, k and a swipe show it at once. */
export function useTicketCache(): ReturnType<typeof createTicketCache<AgentTicketView>> {
  cache ??= createTicketCache<AgentTicketView>(async (id) => {
    const ticket: TicketView = await useApi()<TicketView>(`/api/tickets/${encodeURIComponent(id)}`);
    if (ticket.viewer !== 'AGENT') throw createError({ statusCode: 403, data: { code: 'TICKET_NOT_FOUND' } }); // the panel is for agents
    return ticket;
  }, 60_000);
  return cache;
}

/** What one agent opened is not there for the next one: forget it when the session ends. */
export function clearTicketCache(): void {
  cache?.clear();
}

/**
 * Everything the client holds for the agent: the open and prefetched tickets and every keyed fetch of the app (who they are, their products, the directory). Called when the session ends
 * (logout, a 401, the login page) and when another agent shows up; the panel never serves the data of one agent to the next.
 */
export function forgetAgentData(): void {
  clearTicketCache();
  forgetAgentPreferences();
  clearNuxtData((key) => key !== 'auth-providers'); // the login page's own list of providers is nobody's data
}
