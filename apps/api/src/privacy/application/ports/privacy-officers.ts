/** Implemented by the identity context: who is responsible for privacy now, the active ones only (ADR-0191 §2). */
export interface PrivacyOfficers {
  officerIds(): Promise<readonly string[]>;
}
