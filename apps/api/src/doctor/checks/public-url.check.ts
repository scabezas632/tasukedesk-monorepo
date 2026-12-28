import type { Clock } from '../../shared/kernel/clock.js';
import { safeErrorCode } from '../../shared/infrastructure/safe-error-code.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { PublicUrlProbe } from '../doctor-ports.js';
import { errorLabel } from './mongo.check.js';

/** A certificate that expires sooner than this has missed its automatic renewal (ACM renews 60 days ahead, Caddy 30). */
export const CERTIFICATE_RENEWAL_MARGIN_MS = 14 * 24 * 60 * 60 * 1000;

/** TLS failures that are the certificate's (wrong name, expired, untrusted), as opposed to a socket that never got there. */
const isCertificateError = (code: string): boolean => /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ALTNAME/.test(code);

const day = (date: Date): string => date.toISOString().slice(0, 10);

/** The addresses people open from outside, each a check of its own, and what is said of one that is not set. */
const UNSET = { 'public-url': 'PUBLIC_URL_UNSET', 'customer-public-url': 'CUSTOMER_PUBLIC_URL_UNSET', 'status-public-urls': 'STATUS_PUBLIC_URLS_UNSET', 'academy-public-urls': 'ACADEMY_PUBLIC_URLS_UNSET' } as const;

/**
 * `PUBLIC_URL`, the address for the customers (`CUSTOMER_PUBLIC_URL`, ADR-0170 §8) or one of the domains for the status pages (`STATUS_PUBLIC_URLS`, ADR-0173 §8) or for the portals of the academy (`ACADEMY_PUBLIC_URLS`, ADR-0176 §2), from inside the installation: its name resolves and, over https, a verified TLS handshake succeeds with a certificate that covers the host (Node's
 * own chain and host name verification). A local address (port-forward) has nothing to check. A socket that cannot connect only warns: many networks do not let a
 * server reach its own public address, while people outside can.
 *
 * `publicUrl`: the origin; `null` when it is not set; `undefined` when the configuration check refused it.
 */
export async function checkPublicUrl(publicUrl: string | null | undefined, probe: PublicUrlProbe, clock: Clock, check: keyof typeof UNSET = 'public-url'): Promise<DoctorFinding[]> {
  if (publicUrl === undefined) return [finding(check, DoctorStatus.SKIP, 'SKIPPED_INVALID_CONFIGURATION')];
  if (publicUrl === null) return [finding(check, DoctorStatus.SKIP, UNSET[check])];
  const url = new URL(publicUrl);
  if (url.protocol !== 'https:') return [finding(check, DoctorStatus.SKIP, 'PUBLIC_URL_LOCAL', { publicUrl })];
  const host = url.hostname;
  const port = url.port === '' ? 443 : Number(url.port);
  try {
    await probe.resolve(host);
  } catch (error) {
    return [finding(check, DoctorStatus.FAIL, 'PUBLIC_URL_DNS_UNRESOLVED', { host, error: errorLabel(error) })];
  }
  let validTo: Date;
  try {
    ({ validTo } = await probe.handshake(host, port));
  } catch (error) {
    const code = String(safeErrorCode(error) ?? errorLabel(error));
    return isCertificateError(code)
      ? [finding(check, DoctorStatus.FAIL, 'PUBLIC_URL_CERT_INVALID', { host, error: code })]
      : [finding(check, DoctorStatus.WARN, 'PUBLIC_URL_UNREACHABLE', { host, port, error: code })];
  }
  if (validTo.getTime() - clock.now().getTime() < CERTIFICATE_RENEWAL_MARGIN_MS) return [finding(check, DoctorStatus.WARN, 'PUBLIC_URL_CERT_EXPIRING', { host, expiresAt: day(validTo) })];
  return [finding(check, DoctorStatus.OK, 'PUBLIC_URL_READY', { publicUrl, host, expiresAt: day(validTo) })];
}
