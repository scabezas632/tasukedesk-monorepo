import { z } from 'zod';

/**
 * ADR-0052: whether a self-hosted installation still waits for its first administrator (`UNCLAIMED`: the panel offers «Configurar Tasuke», claimed with the setup code
 * the API wrote to its log) or has one (`CLAIMED`). Single mode only.
 */
export const installationSetupSchema = z.object({ status: z.enum(['UNCLAIMED', 'CLAIMED']) }).meta({ id: 'InstallationSetup' });
export type InstallationSetup = z.infer<typeof installationSetupSchema>;

/** A fact of a finding: names, counts, versions and addresses of the installation. Never a secret value. */
const diagnosisFactSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

/**
 * One finding of the install diagnosis (the checks of `doctor`, ADR-0052 §5): `code` is stable (the docs and `doctor` name it), `check` names the check and `title` says it
 * for people. `text`, `cause` and `fix` are the operator's sentences of `doctor` (Spanish, docs/13); `cause` and `fix` only for a problem (`warn`, `fail`). `facts` are the
 * values no sentence says (the redirect URIs to authorize, for example). Clients tolerate new checks, codes and statuses.
 */
export const installationFindingSchema = z
  .object({
    check: z.string(),
    status: z.enum(['ok', 'warn', 'fail', 'skip']),
    code: z.string(),
    title: z.string(),
    text: z.string(),
    cause: z.string().optional(),
    fix: z.string().optional(),
    facts: z.record(z.string(), diagnosisFactSchema),
  })
  .meta({ id: 'InstallationFinding' });
export type InstallationFinding = z.infer<typeof installationFindingSchema>;

/**
 * ADR-0052 §5: the state of a self-hosted installation for its «Instalación» page (TENANT_ADMIN, single mode only). `checkedAt` is when the diagnosis ran (it is cached for
 * a short while); `summary` its worst outcome. `publicUrl` is `PUBLIC_URL` (`null` when the installation uses two names) and `redirectUris` the return addresses derived from
 * it, to copy into the OAuth clients: the agents' sign-in (`<PUBLIC_URL>/auth/oidc/callback`) and the Gmail client (`<PUBLIC_URL>/mailboxes/callback`, or
 * `GMAIL_OAUTH_REDIRECT_URI`). `gmailClient` says where the Gmail OAuth client comes from and its id, never its secret.
 */
export const installationStatusSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    summary: z.enum(['ok', 'warn', 'fail']),
    findings: z.array(installationFindingSchema),
    publicUrl: z.string().nullable(),
    redirectUris: z.object({ signIn: z.string().nullable(), mailboxes: z.string().nullable() }),
    gmailClient: z.object({ source: z.enum(['ENVIRONMENT', 'NONE']), clientId: z.string().nullable() }),
  })
  .meta({ id: 'InstallationStatus' });
export type InstallationStatus = z.infer<typeof installationStatusSchema>;
