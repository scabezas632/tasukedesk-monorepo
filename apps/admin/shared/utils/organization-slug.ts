/** A lowercase DNS label (RFC 1123), the shape of an organization's slug. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether `label` can be an organization's slug (S9, the API's rule): a lowercase DNS label that is not an IDNA one (`xn--`, hyphens in the third and fourth places). The
 * one copy of the rule for the BFF (which subdomain is an organization) and the SPA (where the base domain's form sends a person), F83d.
 */
export function isOrganizationSlug(label: string): boolean {
  return DNS_LABEL.test(label) && label.slice(2, 4) !== '--';
}
