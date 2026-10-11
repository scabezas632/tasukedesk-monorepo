import type { SignInOptionsItemsItem } from '@tasuke/sdk';
import { CODE_FLOW_KINDS, isAllowedSsoUrl, isCodeFlow } from './agent-providers';
import type { AgentProvider, CodeFlowProvider } from './agent-providers';

const isCodeFlowKind = (kind: string): kind is CodeFlowProvider['kind'] => (CODE_FLOW_KINDS as readonly string[]).includes(kind);

/**
 * The buttons of the login page. The API's sign-in options (`GET /v1/auth/sign-in-options`, F63) decide them when the API answered: its enabled providers, by slug and display
 * name; an empty list is the organization's answer and shows no button. A bridge goes to the `ssoUrl` the API gives, else to the one of the panel's entry of the same name, and is
 * left out without one. A button is labelled as the panel's entry of the same name when there is one (the API's environment providers have no display name of their own, only
 * their slug), else with the API's display name. An `ssoUrl` the panel would refuse (plain http away from this machine, credentials) is never used. `NUXT_AGENT_PROVIDERS` is the whole list only when the
 * API could not be asked (`undefined`): the login page keeps working while the API's list is unavailable.
 */
export function signInButtons(options: readonly SignInOptionsItemsItem[] | undefined, fallback: readonly AgentProvider[]): AgentProvider[] {
  if (options === undefined) return [...fallback];
  return options.flatMap((option): AgentProvider[] => {
    const entry = fallback.find((candidate) => candidate.name === option.slug);
    const label = entry?.label ?? option.displayName;
    if (isCodeFlowKind(option.kind)) return [{ name: option.slug, label, kind: option.kind }];
    if (option.kind !== 'BRIDGE') return [];
    const ssoUrl = option.ssoUrl !== undefined && isAllowedSsoUrl(option.ssoUrl) ? option.ssoUrl : entry !== undefined && !isCodeFlow(entry) ? entry.ssoUrl : undefined;
    return ssoUrl === undefined ? [] : [{ name: option.slug, label, ssoUrl }];
  });
}
