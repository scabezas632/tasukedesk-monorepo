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
 * `GMAIL_OAUTH_REDIRECT_URI`). `gmailClient` says where the Gmail OAuth client comes from (`GMAIL_OAUTH_*`, or saved from the panel) and its id, never its secret.
 */
export const installationStatusSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    summary: z.enum(['ok', 'warn', 'fail']),
    findings: z.array(installationFindingSchema),
    publicUrl: z.string().nullable(),
    redirectUris: z.object({ signIn: z.string().nullable(), mailboxes: z.string().nullable() }),
    gmailClient: z.object({ source: z.enum(['ENVIRONMENT', 'INSTALLATION', 'NONE']), clientId: z.string().nullable() }),
  })
  .meta({ id: 'InstallationStatus' });
export type InstallationStatus = z.infer<typeof installationStatusSchema>;

/**
 * SP-13d: the «Primeros pasos» of a claimed self-hosted installation, for its administrator (TENANT_ADMIN, single mode). Each step is `done` from the real state of the
 * organization (read on every request): `CREATE_PRODUCT` a product exists, `CONNECT_MAILBOX` a support mailbox is connected, `ENABLE_JIT` just-in-time sign-in is on for the
 * administrator's e-mail domain, `REVIEW_TRIAGE` an agent belongs to a team (whoever has a team works triage), `INVITE_AGENTS` another active agent has a role. `dismissed`
 * once an administrator put them away. `justInTime` says what the one-click JIT step can do: the administrator's own e-mail domain (never the address; `null` when their
 * account keeps none), whether it is a public one (JIT is never offered for it) and each sign-in provider with whether the click works on it (`eligible`). Clients tolerate
 * new steps.
 */
export const firstStepsSchema = z
  .object({
    dismissed: z.boolean(),
    steps: z.array(z.object({ id: z.enum(['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS']), done: z.boolean() })),
    justInTime: z.object({
      emailDomain: z.string().nullable(),
      publicDomain: z.boolean(),
      providers: z.array(
        z.object({
          id: z.string(),
          slug: z.string(),
          displayName: z.string(),
          kind: z.enum(['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE']),
          managedBy: z.enum(['ENVIRONMENT', 'TENANT']),
          jitEnabled: z.boolean(),
          eligible: z.boolean(),
        }),
      ),
    }),
  })
  .meta({ id: 'FirstSteps' });
export type FirstSteps = z.infer<typeof firstStepsSchema>;

/** The provider in which to turn on just-in-time sign-in for the administrator's own e-mail domain. */
export const enableJustInTimeRequestSchema = z.strictObject({ providerId: z.string().min(1).max(100) }).meta({ id: 'EnableJustInTimeRequest' });
export type EnableJustInTimeRequest = z.infer<typeof enableJustInTimeRequestSchema>;

/** The domain just-in-time sign-in was turned on for. */
export const justInTimeEnabledSchema = z.object({ domain: z.string() }).meta({ id: 'JustInTimeEnabled' });
export type JustInTimeEnabled = z.infer<typeof justInTimeEnabledSchema>;

/**
 * ADR-0052 §5: the Gmail OAuth client of a self-hosted installation, for its administrator: where it comes from (`ENVIRONMENT`: `GMAIL_OAUTH_*`, which always win and make it
 * read-only here; `INSTALLATION`: saved from the panel, its secret sealed; `NONE`), its id (never the secret), the redirect URI to authorize in it, and how many mailboxes
 * are connected: a client with another id disconnects them (each is reconnected by consent).
 */
export const gmailClientSchema = z
  .object({
    source: z.enum(['ENVIRONMENT', 'INSTALLATION', 'NONE']),
    clientId: z.string().nullable(),
    redirectUri: z.string().nullable(),
    editable: z.boolean(),
    connectedMailboxes: z.number().int().min(0),
  })
  .meta({ id: 'GmailClient' });
export type GmailClient = z.infer<typeof gmailClientSchema>;

/** The client to save: its id and its secret (write-only: sealed at once, never answered back). */
export const configureGmailClientRequestSchema = z.strictObject({ clientId: z.string().min(1).max(255), clientSecret: z.string().min(1).max(1024) }).meta({ id: 'ConfigureGmailClientRequest' });
export type ConfigureGmailClientRequest = z.infer<typeof configureGmailClientRequestSchema>;

/** How many connected mailboxes a new client id disconnected (0 for the same client with a new secret). */
export const gmailClientConfiguredSchema = z.object({ disconnectedMailboxes: z.number().int().min(0) }).meta({ id: 'GmailClientConfigured' });
export type GmailClientConfigured = z.infer<typeof gmailClientConfiguredSchema>;

/**
 * ADR-0070: «Mostrar el contenido de los mensajes en las integraciones», one setting per organization, off by default (`updatedAt` null: never set). On, the
 * internal Slack threads show the text of the escalation steps and the names of the attachments; already posted messages are never edited (§4).
 */
export const integrationContentSchema = z
  .object({ contentInIntegrations: z.boolean(), updatedAt: z.iso.datetime().nullable() })
  .meta({ id: 'IntegrationContent' });
export type IntegrationContent = z.infer<typeof integrationContentSchema>;

/** ADR-0070 §5: turns the message content in integrations on or off (TENANT_ADMIN only, decided by the API). */
export const configureIntegrationContentRequestSchema = z.strictObject({ contentInIntegrations: z.boolean() }).meta({ id: 'ConfigureIntegrationContentRequest' });
export type ConfigureIntegrationContentRequest = z.infer<typeof configureIntegrationContentRequestSchema>;

/**
 * ADR-0131 §4: whether the organization lets its agents create personal access tokens, and when it last changed (`null`: never set, so off). Off by default; turning it off
 * stops every token at once.
 */
export const personalAccessTokensSettingSchema = z.object({ enabled: z.boolean(), updatedAt: z.iso.datetime().nullable() }).meta({ id: 'PersonalAccessTokensSetting' });
export type PersonalAccessTokensSetting = z.infer<typeof personalAccessTokensSettingSchema>;

/** ADR-0131 §4: turns the personal access tokens on or off (TENANT_ADMIN only, decided by the API). Strict. */
export const configurePersonalAccessTokensSettingRequestSchema = z.strictObject({ enabled: z.boolean() }).meta({ id: 'ConfigurePersonalAccessTokensSettingRequest' });
export type ConfigurePersonalAccessTokensSettingRequest = z.infer<typeof configurePersonalAccessTokensSettingRequestSchema>;

/**
 * ADR-0140 §5: whether the organization turned on the direct messages of Slack («Mensajes directos»), and when it last changed (`null`: never set, so off). Off by default:
 * the organization turns it on after it updated the manifest of its Slack app, which Tasuke Desk cannot read.
 */
export const slackDirectMessagesSettingSchema = z.object({ enabled: z.boolean(), updatedAt: z.iso.datetime().nullable() }).meta({ id: 'SlackDirectMessagesSetting' });
export type SlackDirectMessagesSetting = z.infer<typeof slackDirectMessagesSettingSchema>;

/** ADR-0140 §5: turns the direct messages of Slack on or off (TENANT_ADMIN only, decided by the API). Strict. */
export const configureSlackDirectMessagesRequestSchema = z.strictObject({ enabled: z.boolean() }).meta({ id: 'ConfigureSlackDirectMessagesRequest' });
export type ConfigureSlackDirectMessagesRequest = z.infer<typeof configureSlackDirectMessagesRequestSchema>;

/** ADR-0072 §6: from when the retention of a file counts: the last time its ticket was resolved (solved, closed or discarded), or its upload. */
export const attachmentRetentionStartsFromSchema = z.enum(['TICKET_RESOLVED', 'UPLOADED']).meta({ id: 'AttachmentRetentionStartsFrom' });
export type AttachmentRetentionStartsFrom = z.infer<typeof attachmentRetentionStartsFromSchema>;

/** ADR-0072 §5: whole days, from 7 to 3650; there is no «keep forever». */
const attachmentRetentionDaysSchema = z.number().int().min(7).max(3650);

/**
 * ADR-0072 §5, §10: «Conservar los adjuntos», one setting per organization. `configured` false (and `configuredAt` null): never saved, so the defaults (90 days
 * from the resolved ticket) rule and nothing is deleted yet.
 */
export const attachmentRetentionSchema = z
  .object({ days: attachmentRetentionDaysSchema, startsFrom: attachmentRetentionStartsFromSchema, configured: z.boolean(), configuredAt: z.iso.datetime().nullable() })
  .meta({ id: 'AttachmentRetention' });
export type AttachmentRetention = z.infer<typeof attachmentRetentionSchema>;

/** ADR-0072 §10: the values to preview, from the query string. */
export const attachmentRetentionPreviewQuerySchema = z.strictObject({ days: z.coerce.number().int().min(7).max(3650), startsFrom: attachmentRetentionStartsFromSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type AttachmentRetentionPreviewQuery = z.infer<typeof attachmentRetentionPreviewQuerySchema>;

const fileTotalsSchema = { count: z.number().int().min(0), bytes: z.number().int().min(0) };

/**
 * ADR-0072 §10: how many files, and how many bytes, the next runs would delete with those values. Counts only. `count` and `bytes` are the total of everything
 * that would be deleted, the number the administrator confirms: the tickets' attachments and the files the products' signatures dropped (ADR-0087 §5).
 * `signatureFiles` is the part of that total that are signature files, which count from their detachment whatever `startsFrom` says (optional: an older API
 * leaves it out, and then the total has none).
 */
export const attachmentRetentionPreviewSchema = z
  .object({ ...fileTotalsSchema, signatureFiles: z.object(fileTotalsSchema).optional() })
  .meta({ id: 'AttachmentRetentionPreview' });
export type AttachmentRetentionPreview = z.infer<typeof attachmentRetentionPreviewSchema>;

/** ADR-0072 §5, §10: saves the retention (TENANT_ADMIN only, decided by the API) with the count the administrator saw and confirmed. */
export const configureAttachmentRetentionRequestSchema = z
  .strictObject({ days: attachmentRetentionDaysSchema, startsFrom: attachmentRetentionStartsFromSchema, confirmedCount: z.number().int().min(0) })
  .meta({ id: 'ConfigureAttachmentRetentionRequest' });
export type ConfigureAttachmentRetentionRequest = z.infer<typeof configureAttachmentRetentionRequestSchema>;
