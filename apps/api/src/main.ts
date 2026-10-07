import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { parseTrustedProxiesEnv } from './config/trusted-proxies.config.js';
import { configureApp } from './configure-app.js';

async function bootstrap(): Promise<void> {
  const trustedProxies = parseTrustedProxiesEnv(process.env); // a malformed list fails the boot before anything opens
  const app = await NestFactory.create(AppModule);
  configureApp(app, { trustedProxies });
  app.enableShutdownHooks();
  await app.listen(Number(process.env['PORT'] ?? 3000));
}

await bootstrap();
