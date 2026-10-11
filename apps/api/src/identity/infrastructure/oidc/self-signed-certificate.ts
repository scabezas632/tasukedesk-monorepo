import { randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** What a client key's certificate names (F39): the provider and the key, never a person. The organization is always Tasuke Desk. */
export interface CertificateSubject {
  readonly commonName: string;
  readonly organizationalUnit: string;
}

export interface SelfSignedCertificateInput {
  readonly publicKey: KeyObject;
  readonly privateKey: KeyObject;
  readonly subject: CertificateSubject;
  readonly notBefore: Date;
  readonly notAfter: Date;
}

const ORGANIZATION = 'Tasuke Desk';

// ASN.1 DER (X.690), just what an X.509 v3 certificate needs.
const length = (size: number): Buffer => {
  if (size < 0x80) return Buffer.from([size]);
  const bytes: number[] = [];
  for (let rest = size; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, content: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), length(content.length), content]);
const sequence = (...items: Buffer[]): Buffer => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]): Buffer => tlv(0x31, Buffer.concat(items));
const explicit = (index: number, content: Buffer): Buffer => tlv(0xa0 + index, content);
const integer = (value: Buffer): Buffer => tlv(0x02, (value[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), value]) : value);
const bitString = (content: Buffer, unusedBits = 0): Buffer => tlv(0x03, Buffer.concat([Buffer.from([unusedBits]), content]));
const octetString = (content: Buffer): Buffer => tlv(0x04, content);
const utf8 = (text: string): Buffer => tlv(0x0c, Buffer.from(text, 'utf8'));
const boolean = (value: true): Buffer => tlv(0x01, Buffer.from([value ? 0xff : 0x00]));
const NULL = Buffer.from([0x05, 0x00]);

function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const bytes = [first * 40 + second];
  for (const arc of rest) {
    const chunk = [arc & 0x7f];
    for (let value = Math.floor(arc / 128); value > 0; value = Math.floor(value / 128)) chunk.unshift((value & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** RFC 5280 §4.1.2.5: UTCTime through 2049, GeneralizedTime from 2050. Seconds precision, always Zulu. */
function time(date: Date): Buffer {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:MM:SS.sssZ
  const digits = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return date.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(digits.slice(2), 'ascii')) : tlv(0x18, Buffer.from(digits, 'ascii'));
}

const OID = {
  sha256WithRsa: '1.2.840.113549.1.1.11',
  organization: '2.5.4.10',
  organizationalUnit: '2.5.4.11',
  commonName: '2.5.4.3',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extendedKeyUsage: '2.5.29.37',
  clientAuth: '1.3.6.1.5.5.7.3.2',
} as const;

const attribute = (type: string, value: string): Buffer => set(sequence(oid(type), utf8(value)));
/** DER leaves out a value equal to its DEFAULT: `critical` (DEFAULT FALSE) is written only when true, or the signed bytes differ from what a parser re-encodes. */
const extension = (type: string, critical: boolean, value: Buffer): Buffer => (critical ? sequence(oid(type), boolean(true), octetString(value)) : sequence(oid(type), octetString(value)));

/**
 * A self-signed X.509 v3 certificate over an RSA key pair, DER (F39): what Entra ID asks to be uploaded for `private_key_jwt`, and what `x5c` carries in the published key
 * set. Subject and issuer are the same name (`O=Tasuke Desk, OU=<kid>, CN=<provider slug>`); an end entity (`CA:false`) whose key only signs (digitalSignature) for client
 * authentication; a random positive 128-bit serial; signed with SHA-256 and RSA PKCS #1 v1.5. Built with Node's crypto alone: no X.509 library is a dependency of the API.
 */
export function selfSignedCertificate(input: SelfSignedCertificateInput): Buffer {
  const algorithm = sequence(oid(OID.sha256WithRsa), NULL);
  const serial = randomBytes(16);
  // Positive (RFC 5280 §4.1.2.2) and already minimal for DER (X.690 §8.3.2): a first byte of 0x01-0x7f. A zero one would leave a redundant leading byte that parsers refuse.
  serial[0] = ((serial[0] ?? 0) & 0x7f) || 0x01;
  const name = sequence(attribute(OID.organization, ORGANIZATION), attribute(OID.organizationalUnit, input.subject.organizationalUnit), attribute(OID.commonName, input.subject.commonName));
  const extensions = sequence(
    extension(OID.basicConstraints, true, sequence()),
    extension(OID.keyUsage, true, bitString(Buffer.from([0x80]), 7)), // digitalSignature
    extension(OID.extendedKeyUsage, false, sequence(oid(OID.clientAuth))),
  );
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))), // v3
    integer(serial),
    algorithm,
    name,
    sequence(time(input.notBefore), time(input.notAfter)),
    name,
    input.publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, extensions),
  );
  return sequence(tbs, algorithm, bitString(sign('sha256', tbs, input.privateKey)));
}
