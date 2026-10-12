import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { appOptionsFromEnv, configureApp } from './configure-app.js';
import { runDoctorCommand } from './doctor/doctor.command.js';
import { runMigrateCommand } from './shared/infrastructure/migrations/migrate.command.js';

async function bootstrap(): Promise<void> {
  const options = appOptionsFromEnv(process.env); // a malformed list fails the boot before anything opens
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app, options);
  app.enableShutdownHooks();
  await app.listen(Number(process.env['PORT'] ?? 3000));
}

// `node dist/main.js migrate` runs the pending data migrations and exits (the image's `migrate` role, docs/14); `doctor` diagnoses the installation and
// exits with its verdict (the `doctor` role, docs/14). Anything else starts the API.
const command = process.argv[2];
if (command === 'migrate') await runMigrateCommand();
// Exits at once: an idle keep-alive socket of a provider's discovery must not hold a `helm test` pod open. stdout is synchronous on files and pipes (Linux).
else if (command === 'doctor') process.exit(await runDoctorCommand(process.argv.slice(3)));
else await bootstrap();
