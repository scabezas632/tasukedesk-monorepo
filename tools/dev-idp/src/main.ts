import { startDevIdp } from './dev-idp.js';
import { parseDevIdpEnv } from './dev-idp-env.js';

const idp = await startDevIdp(parseDevIdpEnv(process.env));
console.log(`dev-idp listening on ${idp.origin}`);
console.log(`  issuer:   ${idp.issuer}`);
console.log(`  jwksUri:  ${idp.origin}/.well-known/jwks.json`);
console.log(`  sso url:  ${idp.origin}/tasuke/sso`);
console.log(`  oidc:     ${idp.oidcIssuer} (${idp.oidcIssuer}/.well-known/openid-configuration)`);

const stop = (): void => {
  void idp.close().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
