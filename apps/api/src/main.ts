import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { appOptionsFromEnv, configureApp } from './configure-app.js';

async function bootstrap(): Promise<void> {
  const options = appOptionsFromEnv(process.env); // a malformed list fails the boot before anything opens
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app, options);
  app.enableShutdownHooks();
  await app.listen(Number(process.env['PORT'] ?? 3000));
}

await bootstrap();
