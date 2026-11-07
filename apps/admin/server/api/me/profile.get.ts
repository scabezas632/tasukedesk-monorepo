/** ADR-0102 §8: everything the profile page shows, the e-mail included (here only, for the agent themself): `GET /v1/me/profile`. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.profileGet(options)));
