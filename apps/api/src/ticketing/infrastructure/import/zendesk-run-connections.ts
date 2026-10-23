import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { parseZendeskMapping } from './zendesk/zendesk-mapping.js';
import type { ZendeskMapping } from './zendesk/zendesk-mapping.js';
import { zendeskConnectionSchema } from './zendesk/zendesk.client.js';
import type { ZendeskConnection } from './zendesk/zendesk.client.js';

/** What a run needs to reach the organization's Zendesk account: the client's connection and the mapping of brands, groups, statuses and priorities. */
export interface ZendeskRunConnection {
  readonly connection: ZendeskConnection;
  readonly mapping: ZendeskMapping;
}

/**
 * Where a run of the import finds the Zendesk account of its organization (ADR-0079 §2, §3). None when the organization has none (never connected, or the
 * migration finished and the token was deleted): the run fails with `CONNECTION_UNAVAILABLE`. The connection carries a secret: never logged or stored by the run.
 */
export interface ZendeskRunConnections {
  connectionFor(tenantId: TenantId): Promise<Option<ZendeskRunConnection>>;
}

/** The one connection the `import zendesk` command was given (its `ZENDESK_*` variables and `--mapping` file), for the run it drives in the foreground. */
export const fixedZendeskRunConnections = (connection: ZendeskRunConnection): ZendeskRunConnections => ({ connectionFor: () => Promise.resolve(Some(connection)) });

/** The lowest request rate of a Zendesk plan (Team): the default of the command and of a connection (ADR-0079 §9). */
const DEFAULT_REQUESTS_PER_MINUTE = 200;

const envSchema = z.object({
  ZENDESK_SUBDOMAIN: zendeskConnectionSchema.shape.subdomain,
  ZENDESK_EMAIL: zendeskConnectionSchema.shape.email,
  ZENDESK_API_TOKEN: zendeskConnectionSchema.shape.apiToken,
  ZENDESK_REQUESTS_PER_MINUTE: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().positive()).optional(),
  ZENDESK_MAPPING_FILE: z.string().min(1),
});

/**
 * Until the sealed connection and the mapping of each organization exist (ADR-0079 §2-3, a later slice), the installation's own environment: the
 * `ZENDESK_*` variables of the command and `ZENDESK_MAPPING_FILE`, the path of a mapping file in the command's format, for every organization. None when a
 * variable is missing or invalid, or the file cannot be read or is not a valid mapping.
 */
export class EnvZendeskRunConnections implements ZendeskRunConnections {
  constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly read: (path: string) => Promise<string> = (path) => readFile(path, 'utf8'),
  ) {}

  async connectionFor(): Promise<Option<ZendeskRunConnection>> {
    const parsed = envSchema.safeParse(this.env);
    if (!parsed.success) return None;
    let json: unknown;
    try {
      json = JSON.parse(await this.read(parsed.data.ZENDESK_MAPPING_FILE));
    } catch {
      return None;
    }
    const mapping = parseZendeskMapping(json);
    if (mapping.isErr()) return None;
    return Some({
      connection: {
        subdomain: parsed.data.ZENDESK_SUBDOMAIN,
        email: parsed.data.ZENDESK_EMAIL,
        apiToken: parsed.data.ZENDESK_API_TOKEN,
        requestsPerMinute: parsed.data.ZENDESK_REQUESTS_PER_MINUTE ?? DEFAULT_REQUESTS_PER_MINUTE,
      },
      mapping: mapping.unwrap(),
    });
  }
}
