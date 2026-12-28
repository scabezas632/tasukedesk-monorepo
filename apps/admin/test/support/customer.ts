import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import { urls } from './ports';
import type { Workspace } from './seed';

/**
 * A customer of the product of `world`, as its widget talks to the API (ADR-0023): the product gets a public key of its own, and the token of the person is signed here with the other
 * half, as the backend of the product would. Called again for a product, only the last customer signs in: each call changes its key.
 */
export async function customerOf(world: Workspace, name: string): Promise<TasukeClient> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const issuer = `https://${world.prefix.toLowerCase()}.example.test`;
  const jwk = publicKey.export({ format: 'jwk' });
  await world.asAgent.productsConfigureIdentity(world.productId, { issuer, publicKeys: [{ kid: 'e2e', kty: jwk.kty ?? 'OKP', ...(jwk.crv === undefined ? {} : { crv: jwk.crv }), ...(jwk.x === undefined ? {} : { x: jwk.x }) }], algorithms: ['EdDSA'] });
  const subject = `customer-${randomBytes(4).toString('hex')}`;
  const getToken = (): string => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: 'tasuke-contact', sub: subject, email: `${subject}@example.test`, name, iat: now, exp: now + 300 };
    const signed = [{ alg: 'EdDSA', kid: 'e2e', typ: 'JWT' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    return `${signed}.${sign(null, Buffer.from(signed), privateKey).toString('base64url')}`;
  };
  return createClient({ baseUrl: urls.api, productKey: world.productId, auth: { type: 'bearer', getToken } });
}
