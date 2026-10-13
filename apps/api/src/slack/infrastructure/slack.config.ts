import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../config/env.js';
import { parsePublicUrlEnv } from '../../config/public-url.config.js';

export const SlackLocale = { ES: 'es', EN: 'en' } as const;
export type SlackLocale = (typeof SlackLocale)[keyof typeof SlackLocale];

/**
 * The Slack adapter (ADR-0054). Nothing here turns Slack on: the tokens are pasted in the panel (§3) and an installation without them runs without Slack
 * (ADR-0037). These variables only tune the adapter.
 */
export interface SlackConfig {
  /** `SLACK_API_URL`: Slack's Web API. Replaced by a fake for tests and local development only. */
  readonly apiUrl: string;
  /** `SLACK_SOCKET_MODE_ENABLED`: whether this process competes for the one Socket Mode connection (§4). `true` by default; a process that must never hold it says `false`. */
  readonly socketMode: boolean;
  /** `SLACK_LOCALE`: the language of what Tasuke posts in Slack, `es` (default) or `en`. */
  readonly locale: SlackLocale;
  /** `PUBLIC_URL`: the panel, for the link of each thread. Without it a thread carries no link. */
  readonly panelUrl: string | undefined;
  /** How long one call of the Web API may take. */
  readonly timeoutMs: number;
}

export const DEFAULT_SLACK_CONFIG: SlackConfig = { apiUrl: 'https://slack.com/api/', socketMode: true, locale: SlackLocale.ES, panelUrl: undefined, timeoutMs: 10_000 };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const read = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';

/** https, or http on loopback (a fake on this machine); no credentials, query or fragment. Always ends with a slash. */
function apiUrlOf(env: NodeJS.ProcessEnv): string {
  const raw = read(env, 'SLACK_API_URL');
  if (raw === '') return DEFAULT_SLACK_CONFIG.apiUrl;
  if (!URL.canParse(raw)) throw new InvalidEnvironmentError(['SLACK_API_URL']);
  const url = new URL(raw);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!secure || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || raw.includes('#')) throw new InvalidEnvironmentError(['SLACK_API_URL']);
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}

function socketModeOf(env: NodeJS.ProcessEnv): boolean {
  const raw = read(env, 'SLACK_SOCKET_MODE_ENABLED').toLowerCase();
  if (raw === '' || raw === 'true') return true;
  if (raw === 'false') return false;
  throw new InvalidEnvironmentError(['SLACK_SOCKET_MODE_ENABLED']);
}

function localeOf(env: NodeJS.ProcessEnv): SlackLocale {
  const raw = read(env, 'SLACK_LOCALE').toLowerCase();
  if (raw === '') return DEFAULT_SLACK_CONFIG.locale;
  if (raw === SlackLocale.ES || raw === SlackLocale.EN) return raw;
  throw new InvalidEnvironmentError(['SLACK_LOCALE']);
}

export function parseSlackEnv(env: NodeJS.ProcessEnv): SlackConfig {
  return { apiUrl: apiUrlOf(env), socketMode: socketModeOf(env), locale: localeOf(env), panelUrl: parsePublicUrlEnv(env), timeoutMs: DEFAULT_SLACK_CONFIG.timeoutMs };
}

export const slackConfig = registerAs('slack', (): SlackConfig => parseSlackEnv(process.env));
