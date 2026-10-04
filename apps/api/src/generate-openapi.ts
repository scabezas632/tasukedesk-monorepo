import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { createOpenApiDocument, serializeOpenApi } from './shared/infrastructure/http/openapi/create-openapi-document.js';

/**
 * Builds the OpenAPI text without calling `listen` and without `init()`: no lifecycle hook runs, so
 * infrastructure providers (Mongo, RabbitMQ) never connect when they exist.
 */
export async function generateOpenApi(): Promise<string> {
  // The typed Mongo config validates the environment when the app is created. The document needs no database,
  // so a placeholder satisfies it; it is never connected to because the app is not initialised. A real value
  // is left alone and a placeholder is removed again afterwards.
  const needsPlaceholder = process.env['MONGODB_URI'] === undefined;
  if (needsPlaceholder) process.env['MONGODB_URI'] = 'mongodb://127.0.0.1:27017/openapi-placeholder';
  try {
    const app = await NestFactory.create(AppModule, { logger: false });
    try {
      configureApp(app);
      return serializeOpenApi(createOpenApiDocument(app));
    } finally {
      await app.close();
    }
  } finally {
    if (needsPlaceholder) delete process.env['MONGODB_URI'];
  }
}
