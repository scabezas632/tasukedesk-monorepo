import type { Option } from '../../../shared/kernel/result.js';
import type { HomeAudience } from '../../application/ports/slack-home.js';

/** What the audience reads of a ticket (the ticketing context's `TicketRepository` answers it): its assignee only. */
interface TicketStore {
  findById(id: string): Promise<Option<{ readonly assigneeId: string | null }>>;
}

/** What the audience reads of a team (the products context's `TeamRepository` answers it): its members only. */
interface TeamStore {
  findById(id: string): Promise<Option<{ toSnapshot(): { readonly members: readonly string[] } }>>;
}

/** `HomeAudience` over the ticketing and products stores, as things stand now (ADR-0074 §5): ids only, nothing else of a ticket or a team. */
export class RepositoryHomeAudience implements HomeAudience {
  constructor(
    private readonly tickets: TicketStore,
    private readonly teams: TeamStore,
  ) {}

  async assigneeOf(ticketId: string): Promise<string | null> {
    const found = await this.tickets.findById(ticketId);
    return found.isSome() ? found.unwrap().assigneeId : null;
  }

  async membersOf(teamId: string): Promise<readonly string[]> {
    const found = await this.teams.findById(teamId);
    return found.isSome() ? found.unwrap().toSnapshot().members : [];
  }
}
