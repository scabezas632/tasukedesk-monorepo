import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';
import { PROBLEM_MEDIA_TYPE } from '../problem-media-type.js';

const JSON_MEDIA_TYPE = 'application/json';

interface ResponseWithContent {
  content?: Record<string, unknown>;
}
interface OperationWithResponses {
  responses?: Record<string, ResponseWithContent>;
}

/** Error responses are `application/problem+json` (ADR-0014): rename the media type of every 4xx/5xx/default. */
function applyProblemMediaType(document: OpenAPIObject): void {
  for (const pathItem of Object.values(document.paths)) {
    for (const operation of Object.values(pathItem) as unknown[]) {
      if (typeof operation !== 'object' || operation === null) continue;
      for (const [status, response] of Object.entries((operation as OperationWithResponses).responses ?? {})) {
        const isError = status === 'default' || Number(status) >= 400;
        const media = response.content;
        if (!isError || media === undefined || !(JSON_MEDIA_TYPE in media)) continue;
        const { [JSON_MEDIA_TYPE]: json, ...rest } = media;
        response.content = { ...rest, [PROBLEM_MEDIA_TYPE]: json };
      }
    }
  }
}

/** Recursively sorts object keys (arrays keep their order) so the written document is deterministic. */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => [key, sortKeysDeep(child)]),
  );
}

export function serializeOpenApi(document: OpenAPIObject): string {
  return `${JSON.stringify(sortKeysDeep(document), null, 2)}\n`;
}

/** `HealthController.live` becomes `healthLive`: the name orval uses for the SDK function. */
export function operationId(controllerKey: string, methodKey: string): string {
  const resource = controllerKey.replace(/Controller$/, '');
  return `${resource.charAt(0).toLowerCase()}${resource.slice(1)}${methodKey.charAt(0).toUpperCase()}${methodKey.slice(1)}`;
}

/**
 * Builds the OpenAPI 3.0 document of an already configured app without calling `listen`.
 * Used by the `openapi` script and by Swagger UI, so both publish the same media types.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('Tasuke Desk API').setVersion('1').build();
  const document = SwaggerModule.createDocument(app, config, { operationIdFactory: operationId });
  applyProblemMediaType(document);
  return document;
}
