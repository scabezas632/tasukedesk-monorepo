import { applyDecorators, HttpCode } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';

export interface ApiNoContentOptions {
  readonly description?: string;
}

/**
 * Declares the success of a command that has nothing to answer (a role granted, an agent deactivated): a 204 with no body, in the document and on the wire. Sibling of
 * `ApiOk`; with no schema there is nothing to serialize and nothing a response allowlist has to protect.
 */
export function ApiNoContent(options: ApiNoContentOptions = {}): MethodDecorator & ClassDecorator {
  return applyDecorators(HttpCode(204), ApiResponse({ status: 204, description: options.description ?? 'No Content' }));
}
