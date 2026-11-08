import { generateKeyPair, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { mcpSigningKeyContextOf } from '../../application/ports/mcp-signing-key-factory.js';
import type { McpSigningKeyFactory } from '../../application/ports/mcp-signing-key-factory.js';
import type { UnpublishedMcpSigningKey } from '../../domain/mcp-signing-key-ring.js';

const generate = promisify(generateKeyPair);

/** EdDSA over Ed25519, as the panel's own tokens (`jose-agent-tokens.ts`): the MCP is its own verifier, so no provider decides the algorithm. */
export const MCP_TOKEN_ALGORITHM = 'EdDSA';

/** `McpSigningKeyFactory` with Node's crypto: an Ed25519 key pair, a random `kid`, the private key exported as PKCS #8 and sealed for its organization and kid. */
export class Ed25519McpSigningKeyFactory implements McpSigningKeyFactory {
  constructor(
    private readonly sealer: SecretSealer,
    private readonly tenants: { current(): TenantId },
  ) {}

  async create(createdAt: Date): Promise<Result<UnpublishedMcpSigningKey, SecretSealingNotConfiguredError>> {
    const kid = randomBytes(16).toString('base64url');
    const { publicKey, privateKey } = await generate('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const sealed = await this.sealer.seal(pem, mcpSigningKeyContextOf(this.tenants.current(), kid));
    if (sealed.isErr()) return sealed;
    const { x } = publicKey.export({ format: 'jwk' });
    if (typeof x !== 'string') throw new Error('An Ed25519 public key exported without its x'); // unreachable: Node exports it
    return Ok({ kid, publicJwk: { kty: 'OKP', crv: 'Ed25519', x, kid, alg: MCP_TOKEN_ALGORITHM, use: 'sig' }, privateKey: sealed.unwrap(), createdAt });
  }
}
