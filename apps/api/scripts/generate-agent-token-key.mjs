// Prints a fresh Ed25519 key pair for the Tasuke agent tokens, ready to paste into a local `.env`.
// It writes to stdout only: it never touches any file. The private key is a secret: do not commit it.
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const keyId = `tasuke-agent-${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString('hex')}`;

console.log('# Paste into .env (single line: newlines are written as \\n and restored when read).');
console.log(`AGENT_TOKEN_SIGNING_KEY="${pem.replaceAll('\n', '\\n')}"`);
console.log(`AGENT_TOKEN_KEY_ID=${keyId}`);
console.log('');
console.log('# Public key (informational: the API derives it from the private key).');
console.log(publicKey.export({ type: 'spki', format: 'pem' }).toString().trim());
