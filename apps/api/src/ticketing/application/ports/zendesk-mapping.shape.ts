import type { Result } from '../../../shared/kernel/result.js';
import type { InvalidZendeskImportSetupError } from '../../domain/zendesk-import.errors.js';
import type { ZendeskMappingFile } from '../zendesk-import-setup.js';

/**
 * The shape a run reads a mapping with (ADR-0078 §3, ADR-0079 §3): the command's file format, checked by the same schema the run uses, so a mapping the panel
 * saves never fails when a run reads it. The refusal names the first refused section, never a key or a value.
 */
export interface ZendeskMappingShape {
  check(mapping: ZendeskMappingFile): Result<void, InvalidZendeskImportSetupError>;
}
