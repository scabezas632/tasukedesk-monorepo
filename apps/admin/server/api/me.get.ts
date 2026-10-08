/** Who the agent is, as Tasuke Desk knows it for this request (roles, memberships, teams): `GET /v1/me`. */
export default defineEventHandler((event) => callApi(event, (client, options) => client.meGet(options)));
