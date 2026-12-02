/** ADR-0131 §4: whether the organization lets its agents create personal access tokens (off by default), for its administrator. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.personalAccessTokensSettingRead(options)));
