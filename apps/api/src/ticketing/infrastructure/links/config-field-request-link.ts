import { FIELD_REQUEST_PATH } from '../../../shared/kernel/field-request-link.js';
import type { FieldRequestLink } from '../../application/ports/field-request-link.js';
import type { FieldRequestTokens } from './field-request-tokens.js';

/** The link of a request: the public address of the API (ADR-0052 §2) and its signed token. */
export class ConfigFieldRequestLink implements FieldRequestLink {
  constructor(
    private readonly publicApiBaseUrl: string,
    private readonly tokens: Pick<FieldRequestTokens, 'available' | 'issue'>,
  ) {}

  get canIssue(): boolean {
    return this.tokens.available;
  }

  async linkFor(input: Parameters<FieldRequestLink['linkFor']>[0]): Promise<string> {
    return `${this.publicApiBaseUrl.replace(/\/+$/, '')}${FIELD_REQUEST_PATH}${await this.tokens.issue(input)}`;
  }
}
