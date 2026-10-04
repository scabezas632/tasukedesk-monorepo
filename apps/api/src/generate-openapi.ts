import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { createOpenApiDocument, serializeOpenApi } from './shared/infrastructure/http/openapi/create-openapi-document.js';

/**
 * Builds the OpenAPI text without calling `listen` and without `init()`: no lifecycle hook runs, so
 * infrastructure providers (Mongo, RabbitMQ) never connect when they exist.
 */
export async function generateOpenApi(): Promise<string> {
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    configureApp(app);
    return serializeOpenApi(createOpenApiDocument(app));
  } finally {
    await app.close();
  }
}
