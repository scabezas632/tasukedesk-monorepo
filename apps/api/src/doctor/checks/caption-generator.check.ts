import { randomUUID } from 'node:crypto';
import { CaptionGeneratorRefusedError } from '../../knowledge/application/ports/caption-generator.js';
import type { CaptionGenerator } from '../../knowledge/application/ports/caption-generator.js';
import { TenantId } from '../../shared/kernel/tenant-id.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import { errorLabel } from './mongo.check.js';

/** What Amazon answers when the video cannot be read, and here there is none. Any other refusal is about whoever asks. */
const NO_SUCH_VIDEO = 'BadRequestException';

/**
 * The service that writes the subtitles of the videos (ADR-0179 §7), asked for each thing the API asks of it, about a video and a work that do not exist: there is nothing to listen to. That
 * it learns nothing from the audios is a policy of the organization in AWS, which cannot be asked from here: the message says so.
 */
export async function checkCaptionGenerator(generator: CaptionGenerator, service: string): Promise<DoctorFinding[]> {
  const id = randomUUID();
  const attempts: ReadonlyArray<readonly [permission: string, attempt: () => Promise<unknown>]> = [
    ['transcribe:StartTranscriptionJob', () => generator.start({ id, file: { tenantId: TenantId(randomUUID()), videoId: randomUUID(), quality: '480p' }, language: 'es' })],
    ['transcribe:GetTranscriptionJob', () => generator.read(id)],
    ['transcribe:DeleteTranscriptionJob', () => generator.forget(id)],
  ];
  const failures: DoctorFinding[] = [];
  for (const [permission, attempt] of attempts) {
    try {
      await attempt();
    } catch (error) {
      const refused = error instanceof CaptionGeneratorRefusedError;
      if (refused && error.code === NO_SUCH_VIDEO) continue;
      failures.push(finding('captions', DoctorStatus.FAIL, 'CAPTION_GENERATOR_FAILED', { service, permission, error: refused ? error.code : errorLabel(error) }));
      if (!refused) break; // the network or the credentials: the rest would fail for the same
    }
  }
  return failures.length > 0 ? failures : [finding('captions', DoctorStatus.OK, 'CAPTION_GENERATOR_READY', { service })];
}
