/**
 * Whether the organization lets its agents create personal access tokens (ADR-0131 §4), as the identity context asks it. The installation context owns the setting and
 * implements this port (`PersonalAccessTokensSwitch`); identity never imports its storage.
 */
export interface PersonalAccessTokenSwitch {
  isOn(): Promise<boolean>;
}
