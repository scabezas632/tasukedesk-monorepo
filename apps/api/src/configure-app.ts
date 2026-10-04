import { VersioningType } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

/** Global HTTP setup shared by main.ts and the e2e tests (ADR-0016: major version in the path). */
export function configureApp(app: INestApplication): void {
  app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
}
