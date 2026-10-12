import type { Connection } from 'mongoose';

/** The driver's database handle, as a Mongoose connection exposes it. */
type Db = NonNullable<Connection['db']>;

export declare const DEFAULT_TENANT_ID: string;

export interface TriageSeedInput {
  readonly tenantId?: string;
  readonly subject?: string | null;
  readonly body?: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  readonly at?: Date;
}

/** Writes one ticket in triage (ADR-0018) with its first customer message, straight into the database: development and tests only. */
export declare function seedTriageTicket(db: Db, input?: TriageSeedInput): Promise<{ id: string; number: string }>;
