/** `InstallationDiagnosis`: the checks of `doctor` in this process (`DoctorInstallationDiagnosis`); the tests give a fake. */
export const INSTALLATION_DIAGNOSIS = Symbol('InstallationDiagnosis');
/** `RateLimiter` of the «Instalación» reads per administrator (`InMemoryRateLimiter`, per process). */
export const INSTALLATION_RATE_LIMITER = Symbol('InstallationRateLimiter');
/** `InstallationAddresses`: `PUBLIC_URL` and the return addresses, from the configuration the boot read. */
export const INSTALLATION_ADDRESSES = Symbol('InstallationAddresses');
/** `FirstStepsFacts` (SP-13d): what the first steps read of the organization. */
export const FIRST_STEPS_FACTS = Symbol('FirstStepsFacts');
/** `FirstStepsDismissal` (SP-13d): `installation_settings`, per organization. */
export const FIRST_STEPS_DISMISSAL = Symbol('FirstStepsDismissal');
/** `ConnectedMailboxes`: the organization's connected mailboxes, through the email context. */
export const CONNECTED_MAILBOXES = Symbol('ConnectedMailboxes');
/** `IntegrationSettings` (ADR-0070 §8): `integration_settings`, per organization. */
export const INTEGRATION_SETTINGS = Symbol('IntegrationSettings');
/** `RetentionSettings` (ADR-0072 §5): `retention_settings`, per organization. */
export const RETENTION_SETTINGS = Symbol('RetentionSettings');
/** `SlackConnection` (ADR-0077 §8): whether the installation has a Slack app connected, provided by the Slack context (`SlackAppModule`). */
export const SLACK_CONNECTION = Symbol('SlackConnection');
/** `WidgetBundleSource` (ADR-0113 §3): the widget bundle read from `WIDGET_BUNDLE_DIR` at start (`FileWidgetBundleSource`). */
export const WIDGET_BUNDLE_SOURCE = Symbol('WidgetBundleSource');
/** `WidgetAppearanceSettings` (ADR-0107 §22): `widget_appearance_settings`, per organization (`WidgetAppearanceSettingsModule`, read by products too). */
export const WIDGET_APPEARANCE_SETTINGS = Symbol('WidgetAppearanceSettings');
