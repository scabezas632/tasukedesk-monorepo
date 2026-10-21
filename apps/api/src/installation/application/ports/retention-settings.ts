/** ADR-0072 §6: from when the retention of a file counts. Installation's own words for it; ticketing has the same two (`AttachmentRetentionStart`). */
export const RetentionStartsFrom = { TICKET_RESOLVED: 'TICKET_RESOLVED', UPLOADED: 'UPLOADED' } as const;
export type RetentionStartsFrom = (typeof RetentionStartsFrom)[keyof typeof RetentionStartsFrom];

/** ADR-0072 §5: «Conservar los adjuntos» of the organization as it is kept: the days, the mode, and when and by whom it was saved. */
export interface AttachmentRetentionSetting {
  readonly days: number;
  readonly startsFrom: RetentionStartsFrom;
  readonly configuredAt: Date;
  readonly configuredBy: string;
}

/**
 * Application port: the organization's retention settings (`retention_settings`, one document per organization, ADR-0072 §5). Numbers, ids and instants only.
 * `undefined`: the organization never saved it, so the defaults rule and the expiry only reports (§10).
 */
export interface RetentionSettings {
  attachmentRetention(): Promise<AttachmentRetentionSetting | undefined>;
  configureAttachmentRetention(setting: AttachmentRetentionSetting): Promise<void>;
}
