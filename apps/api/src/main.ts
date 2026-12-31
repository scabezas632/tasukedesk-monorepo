import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { useMonitoringRawBody } from './bulletins/infrastructure/http/monitoring-signal-body.js';
import { appOptionsFromEnv, configureApp } from './configure-app.js';
import { useLinearRawBodies } from './linear/infrastructure/webhooks/linear-webhook-raw-body.js';
import { useMcpRawBodies } from './mcp/infrastructure/http/mcp-raw-body.js';
import { runDoctorCommand } from './doctor/doctor.command.js';
import { copyArticleImages } from './knowledge/infrastructure/article-images/copy-article-images.js';
import { copyErasureRegister } from './privacy/infrastructure/reapply/copy-erasure-register.js';
import { runPrivacyCommand } from './privacy/infrastructure/reapply/privacy.command.js';
import { runMigrateCommand } from './shared/infrastructure/migrations/migrate.command.js';
import { runAttachmentsCommand } from './ticketing/infrastructure/attachments/copy-store/attachments.command.js';
import { runZendeskImportCommand } from './ticketing/infrastructure/import/zendesk-import.command.js';

async function bootstrap(): Promise<void> {
  const options = appOptionsFromEnv(process.env); // a malformed list fails the boot before anything opens
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app, options);
  // Before `listen` initializes the app: the MCP gates, Linear's webhooks and the signals of the monitoring read their bodies raw, before Nest's JSON parser (ADR-0077 §5,
  // ADR-0124 §7, ADR-0173 §6).
  useMcpRawBodies(app);
  useLinearRawBodies(app);
  useMonitoringRawBody(app);
  app.enableShutdownHooks();
  await app.listen(Number(process.env['PORT'] ?? 3000));
}

// `node dist/main.js migrate` runs the pending data migrations and exits (the image's `migrate` role, docs/14); `doctor` diagnoses the installation and
// exits with its verdict (the `doctor` role, docs/14); `attachments copy-store [--verify]` copies the attachments and the images of the articles to the current store
// during a change of store and exits with its verdict (the `attachments` role, ADR-0072 §4); `import zendesk ...` brings the tickets of a Zendesk account into an organization
// and exits with its verdict (ADR-0078); `privacy reapply` erases again, after a restored backup, everybody who was erased (the `privacy` role, ADR-0191 §8).
// Anything else starts the API.
const command = process.argv[2];
if (command === 'migrate') await runMigrateCommand();
// Exits at once: an idle keep-alive socket of a provider's discovery must not hold a `helm test` pod open. stdout is synchronous on files and pipes (Linux).
else if (command === 'doctor') process.exit(await runDoctorCommand(process.argv.slice(3)));
else if (command === 'attachments') process.exit(await runAttachmentsCommand(process.argv.slice(3), process.env, process.stdout, [copyArticleImages, copyErasureRegister]));
else if (command === 'privacy') process.exit(await runPrivacyCommand(process.argv.slice(3)));
else if (command === 'import') process.exit(await runZendeskImportCommand(process.argv.slice(3)));
else await bootstrap();
