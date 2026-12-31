import type { PrivacyOfficers } from '../../privacy/application/ports/privacy-officers.js';
import type { AgentReader } from '../application/ports/agent.reader.js';
import { activeIdsOf } from './active-ids.js';

/** Implements the privacy port `PrivacyOfficers` (ADR-0191 §2): who holds the permission and is active. */
export class ActivePrivacyOfficers implements PrivacyOfficers {
  constructor(private readonly agents: Pick<AgentReader, 'page'>) {}

  officerIds(): Promise<readonly string[]> {
    return activeIdsOf(this.agents, { privacyOfficer: true });
  }
}
