import type { IssuedCertificate } from '@tasuke/sdk';
import { attemptChange } from './articles';
import type { FormOutcome, KnowledgeApi } from './articles';

/** The certificates of Dojo (ADR-0170 §7), as whoever publishes in the product sees them. */

// The limit of the API, written again: the panel only imports the SDK.
export const MAX_ANNULMENT_REASON = 300;

/** Annuls the certificate of somebody, for good; a refusal is an answer, never a rejection. */
export const annulCertificate = (api: KnowledgeApi, id: string, reason: string): Promise<FormOutcome<IssuedCertificate, 'reason'>> =>
  attemptChange<IssuedCertificate, 'reason'>(api(`/api/knowledge/certificates/${encodeURIComponent(id)}/annulment`, { method: 'POST', body: { reason } }), ['reason']);
