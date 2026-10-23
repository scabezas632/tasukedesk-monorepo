import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { classifyError } from '../../../shared/infrastructure/safe-error-code.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { zendeskImportTokenContext } from '../../application/zendesk-import-connection.js';
import { DEFAULT_ZENDESK_REQUESTS_PER_MINUTE } from '../../domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../../domain/zendesk-import-connection.repository.js';
import type { ZendeskImportSetupRepository } from '../../domain/zendesk-import-setup.repository.js';
import { zendeskMappingFileOf } from '../../application/zendesk-import-setup.js';
import { parseZendeskMapping, sectionOf } from './zendesk/zendesk-mapping.js';
import type { ZendeskMapping } from './zendesk/zendesk-mapping.js';
import { zendeskConnectionSchema } from './zendesk/zendesk.client.js';
import type { ZendeskConnection } from './zendesk/zendesk.client.js';

/** What a run needs to reach the organization's Zendesk account: the client's connection and the mapping of brands, groups, statuses and priorities. */
export interface ZendeskRunConnection {
  readonly connection: ZendeskConnection;
  readonly mapping: ZendeskMapping;
}

/** Why a run has no connection, as the reason it fails with: none to use (never connected, migration finished, a token that does not open), or a mapping it cannot read. */
export type ZendeskRunConnectionFailure = 'CONNECTION_UNAVAILABLE' | 'MAPPING_INVALID';

/**
 * Where a run of the import finds the Zendesk account of its organization (ADR-0079 §2, §3). `CONNECTION_UNAVAILABLE` when the organization has none (never
 * connected, or the migration finished and the token was deleted), `MAPPING_INVALID` when its mapping is not one a run reads: the run fails with that reason.
 * The connection carries a secret: never logged or stored by the run.
 */
export interface ZendeskRunConnections {
  /** `context.runId`: the run asking, for the log line of a connection that cannot be used (never a credential). */
  connectionFor(tenantId: TenantId, context?: { readonly runId: string }): Promise<Result<ZendeskRunConnection, ZendeskRunConnectionFailure>>;
}

/** The one connection the `import zendesk` command was given (its `ZENDESK_*` variables and `--mapping` file), for the run it drives in the foreground. */
export const fixedZendeskRunConnections = (connection: ZendeskRunConnection): ZendeskRunConnections => ({ connectionFor: () => Promise.resolve(Ok(connection)) });

const readUtf8 = (path: string): Promise<string> => readFile(path, 'utf8');

/** The mapping of the file `ZENDESK_MAPPING_FILE` names (the command's format): unavailable when it is unset or unreadable, invalid when it is no valid mapping. */
async function mappingFromFile(env: NodeJS.ProcessEnv, read: (path: string) => Promise<string>): Promise<Result<ZendeskMapping, ZendeskRunConnectionFailure>> {
  const path = env['ZENDESK_MAPPING_FILE'];
  if (path === undefined || path.trim() === '') return Err('CONNECTION_UNAVAILABLE');
  let json: unknown;
  try {
    json = JSON.parse(await read(path));
  } catch {
    return Err('CONNECTION_UNAVAILABLE');
  }
  const mapping = parseZendeskMapping(json);
  return mapping.isErr() ? Err('MAPPING_INVALID') : Ok(mapping.unwrap());
}

const envSchema = z.object({
  ZENDESK_SUBDOMAIN: zendeskConnectionSchema.shape.subdomain,
  ZENDESK_EMAIL: zendeskConnectionSchema.shape.email,
  ZENDESK_API_TOKEN: zendeskConnectionSchema.shape.apiToken,
  ZENDESK_REQUESTS_PER_MINUTE: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().positive()).optional(),
  ZENDESK_MAPPING_FILE: z.string().min(1),
});

/**
 * The installation's own environment for every organization: the `ZENDESK_*` variables of the command and `ZENDESK_MAPPING_FILE`, the path of a mapping file
 * in the command's format. Unavailable when a variable is missing or invalid or the file cannot be read; invalid when it is no valid mapping. The API's runs use the
 * organization's sealed connection and setup instead (`StoredZendeskRunConnections`).
 */
export class EnvZendeskRunConnections implements ZendeskRunConnections {
  constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly read: (path: string) => Promise<string> = readUtf8,
  ) {}

  async connectionFor(): Promise<Result<ZendeskRunConnection, ZendeskRunConnectionFailure>> {
    const parsed = envSchema.safeParse(this.env);
    if (!parsed.success) return Err('CONNECTION_UNAVAILABLE');
    const mapping = await mappingFromFile(this.env, this.read);
    if (mapping.isErr()) return mapping;
    return Ok({
      connection: {
        subdomain: parsed.data.ZENDESK_SUBDOMAIN,
        email: parsed.data.ZENDESK_EMAIL,
        apiToken: parsed.data.ZENDESK_API_TOKEN,
        requestsPerMinute: parsed.data.ZENDESK_REQUESTS_PER_MINUTE ?? DEFAULT_ZENDESK_REQUESTS_PER_MINUTE,
      },
      mapping: mapping.unwrap(),
    });
  }
}

/**
 * The runs the API drives (ADR-0079 §2, §3): the organization's own connection, its token unsealed for this run only (`zendesk-import:<organization>`), never
 * kept or logged, and the mapping of its setup read the way the command reads its file (`parseZendeskMapping`), so both import the same.
 * `CONNECTION_UNAVAILABLE` when the organization has no connection (never connected, disconnected, migration finished) or no setup with a brand, and for a
 * sealed token that no longer opens (an unknown or rotated-out key: logged with the run id and the class of the fault only); `MAPPING_INVALID` for a stored
 * mapping that reading refuses (logged with the refused sections only). It reads the stores of the organization of the context, which the scheduler sets to
 * the run's.
 */
export class StoredZendeskRunConnections implements ZendeskRunConnections {
  constructor(
    private readonly connections: ZendeskImportConnectionRepository,
    private readonly setups: ZendeskImportSetupRepository,
    private readonly sealer: SecretSealer,
    private readonly logger: AppLogger,
  ) {}

  async connectionFor(tenantId: TenantId, context?: { readonly runId: string }): Promise<Result<ZendeskRunConnection, ZendeskRunConnectionFailure>> {
    const runOf = context === undefined ? {} : { runId: context.runId };
    const found = await this.connections.find();
    const stored = found.isSome() ? found.unwrap().credentials : undefined;
    if (stored === undefined) return Err('CONNECTION_UNAVAILABLE');
    const setup = await this.setups.find();
    if (setup.isNone() || !setup.unwrap().isComplete) return Err('CONNECTION_UNAVAILABLE');
    const mapping = parseZendeskMapping(zendeskMappingFileOf(setup.unwrap().mapping));
    if (mapping.isErr()) {
      this.logger.warn('zendesk_import_mapping_invalid', { ...runOf, sections: [...new Set(mapping.unwrapErr().issues.map((issue) => sectionOf(issue.pointer)))].join(',') });
      return Err('MAPPING_INVALID');
    }
    let apiToken: string;
    try {
      apiToken = await this.sealer.unseal(stored.token, zendeskImportTokenContext(tenantId));
    } catch (error) {
      this.logger.warn('zendesk_import_connection_unsealable', { ...runOf, reason: classifyError(error).name });
      return Err('CONNECTION_UNAVAILABLE');
    }
    return Ok({ connection: { subdomain: stored.subdomain, email: stored.email, apiToken, requestsPerMinute: stored.requestsPerMinute }, mapping: mapping.unwrap() });
  }
}
