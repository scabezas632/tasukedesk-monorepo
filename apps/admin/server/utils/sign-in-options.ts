import type { SignInOptionsItemsItem } from '@tasuke/sdk';
import { CODE_FLOW_KINDS, isAllowedSsoUrl, isCodeFlow } from './agent-providers';
import type { AgentProvider, CodeFlowProvider } from './agent-providers';

const isCodeFlowKind = (kind: string): kind is CodeFlowProvider['kind'] => (CODE_FLOW_KINDS as readonly string[]).includes(kind);

/** Whether the API names the provider itself: an environment entry without a `displayName` comes named by its slug, which is no name of its own. */
const hasOwnDisplayName = ({ slug, displayName }: SignInOptionsItemsItem): boolean => displayName.trim() !== '' && displayName !== slug;

/**
 * The buttons of the login page. The API's sign-in options (`GET /v1/auth/sign-in-options`, F63) decide them when the API answered: its enabled providers, by slug and display
 * name; an empty list is the organization's answer and shows no button. A bridge goes to the `ssoUrl` the API gives, else to the one of the panel's entry of the same name, and is
 * left out without one. A button is labelled with the API's display name when it sets one; the panel's entry of the same name gives the label only when the API gives none (a
 * blank one, or the slug itself: an environment entry without a `displayName` is named by its slug), and without that entry the API's display name stays. An `ssoUrl` the panel would refuse (plain http away from this machine, credentials) is never used. `NUXT_AGENT_PROVIDERS` is the whole list only when the
 * API could not be asked (`undefined`): the login page keeps working while the API's list is unavailable.
 */
export function signInButtons(options: readonly SignInOptionsItemsItem[] | undefined, fallback: readonly AgentProvider[]): AgentProvider[] {
  if (options === undefined) return [...fallback];
  return options.flatMap((option): AgentProvider[] => {
    const entry = fallback.find((candidate) => candidate.name === option.slug);
    const label = hasOwnDisplayName(option) ? option.displayName : (entry?.label ?? option.displayName);
    if (isCodeFlowKind(option.kind)) return [{ name: option.slug, label, kind: option.kind }];
    if (option.kind !== 'BRIDGE') return [];
    const ssoUrl = option.ssoUrl !== undefined && isAllowedSsoUrl(option.ssoUrl) ? option.ssoUrl : entry !== undefined && !isCodeFlow(entry) ? entry.ssoUrl : undefined;
    return ssoUrl === undefined ? [] : [{ name: option.slug, label, ssoUrl }];
  });
}

export interface SignInButtonSources {
  /** Asks the API for the sign-in options; it must give up when `signal` aborts. */
  readonly ask: (signal: AbortSignal) => Promise<readonly SignInOptionsItemsItem[]>;
  /** Reads `NUXT_AGENT_PROVIDERS`; it throws, naming the variable, when the value is malformed. */
  readonly fallback: () => readonly AgentProvider[];
  /** How long the API has to answer before the login page falls back. */
  readonly timeoutMs: number;
}

/**
 * Asks the API for the buttons with a deadline: an API that does not answer in time, or fails, makes the login page fall back to `NUXT_AGENT_PROVIDERS` (logged by a constant key),
 * and the call is cancelled. The panel's list is read only to complete an answer (a label the API does not give, a bridge's `ssoUrl`) or as that fallback; while the API answers, a malformed list is
 * ignored (logged) and never breaks the login page. Without an answer, a malformed list fails naming the variable: there is nothing else to show.
 */
export async function resolveSignInButtons({ ask, fallback, timeoutMs }: SignInButtonSources): Promise<AgentProvider[]> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  let options: readonly SignInOptionsItemsItem[] | undefined;
  try {
    options = await ask(deadline.signal);
  } catch {
    console.warn(deadline.signal.aborted ? 'sign_in_options_unavailable reason=timeout' : 'sign_in_options_unavailable');
  } finally {
    clearTimeout(timer);
  }
  if (options === undefined) return signInButtons(undefined, fallback());
  let entries: readonly AgentProvider[] = [];
  try {
    entries = fallback();
  } catch {
    console.warn('agent_providers_invalid');
  }
  return signInButtons(options, entries);
}
