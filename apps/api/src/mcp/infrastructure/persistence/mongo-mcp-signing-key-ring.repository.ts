import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { McpSigningKeyRing } from '../../domain/mcp-signing-key-ring.js';
import type { McpSigningKey } from '../../domain/mcp-signing-key-ring.js';
import type { McpSigningKeyRingRepository } from '../../domain/mcp-signing-key-ring.repository.js';
import { MCP_SIGNING_KEY_RING_INDEX_KEY } from './mcp-signing-key-ring.schema.js';
import type { McpSigningKeyDoc, McpSigningKeyRingDoc } from './mcp-signing-key-ring.schema.js';

const AGGREGATE_TYPE = 'McpSigningKeyRing';

const toKey = (doc: McpSigningKeyDoc): McpSigningKey => ({
  kid: doc.kid,
  publicJwk: { ...doc.publicJwk },
  privateKey: doc.privateKey as SealedSecret,
  createdAt: doc.createdAt,
  signsFrom: doc.signsFrom,
});

const toKeyDoc = (key: McpSigningKey): McpSigningKeyDoc => ({
  kid: key.kid,
  publicJwk: { ...key.publicJwk },
  privateKey: key.privateKey,
  createdAt: key.createdAt,
  signsFrom: key.signsFrom,
});

/**
 * `mcp_signing_key_rings` (ADR-0103 §3, Firma) behind the tenant chokepoint, conditional on the version. No events: a ring is created by the first token the
 * organization's MCP signs, and its keys are never audited as content. The unique index on the tenant keeps one ring per organization: two first rings at once leave
 * one, the other is a ConcurrencyError.
 */
export class MongoMcpSigningKeyRingRepository implements McpSigningKeyRingRepository {
  constructor(private readonly rings: TenantScopedCollection<McpSigningKeyRingDoc>) {}

  async find(): Promise<Option<McpSigningKeyRing>> {
    const doc = await this.rings.findOne({}, { readPreference: 'primary' });
    if (doc === null) return None;
    if (doc.keys.length === 0) throw new Error(`The stored MCP key ring ${fromBinary(doc._id)} is corrupt: it has no key`);
    return Some(McpSigningKeyRing.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, keys: doc.keys.map(toKey) }));
  }

  async save(ring: McpSigningKeyRing): Promise<Result<void, ConcurrencyError>> {
    const { id, version, keys } = ring.toSnapshot();
    const conflict = Err(new ConcurrencyError(AGGREGATE_TYPE, id));
    if (version === 0) {
      try {
        await this.rings.create([{ _id: toBinary(id), version: 1, keys: keys.map(toKeyDoc) }]);
        return Ok(undefined);
      } catch (error) {
        if (isDuplicateKeyOn(error, ...(Object.keys(MCP_SIGNING_KEY_RING_INDEX_KEY) as [string]))) return conflict;
        throw error;
      }
    }
    const { matchedCount } = await this.rings.updateOne({ _id: toBinary(id), version }, { $set: { keys: keys.map(toKeyDoc), version: version + 1 } });
    return matchedCount === 1 ? Ok(undefined) : conflict;
  }
}
