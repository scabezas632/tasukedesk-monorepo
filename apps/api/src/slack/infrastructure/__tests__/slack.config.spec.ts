import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { DEFAULT_SLACK_CONFIG, parseSlackEnv } from '../slack.config.js';

/** ADR-0054 §3: no variable is needed to turn Slack on (the tokens come from the panel); these only tune the adapter. */
describe('the Slack configuration', () => {
  it('needs nothing: Slack is configured from the panel', () => {
    expect(parseSlackEnv({})).toEqual(DEFAULT_SLACK_CONFIG);
    expect(DEFAULT_SLACK_CONFIG).toMatchObject({ apiUrl: 'https://slack.com/api/', socketMode: true, locale: 'es', panelUrl: undefined });
  });

  it('reads a fake of the Web API for tests (loopback http), with the slash the SDK expects', () => {
    expect(parseSlackEnv({ SLACK_API_URL: 'http://127.0.0.1:3730/api' }).apiUrl).toBe('http://127.0.0.1:3730/api/');
  });

  it('takes the panel links from PUBLIC_URL, and the language of the messages', () => {
    expect(parseSlackEnv({ PUBLIC_URL: 'https://desk.example.com', SLACK_LOCALE: 'en', SLACK_SOCKET_MODE_ENABLED: 'false' })).toMatchObject({ panelUrl: 'https://desk.example.com', locale: 'en', socketMode: false });
  });

  it.each([
    ['SLACK_API_URL', { SLACK_API_URL: 'http://slack.example.com/api/' }],
    ['SLACK_LOCALE', { SLACK_LOCALE: 'fr' }],
    ['SLACK_SOCKET_MODE_ENABLED', { SLACK_SOCKET_MODE_ENABLED: 'yes' }],
  ])('fails the boot on a bad %s, naming it', (variable, env) => {
    expect(() => parseSlackEnv(env)).toThrow(InvalidEnvironmentError);
    expect(() => parseSlackEnv(env)).toThrow(variable);
  });
});
