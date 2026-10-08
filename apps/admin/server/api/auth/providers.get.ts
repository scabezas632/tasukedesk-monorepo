/** The identity providers the login page offers: name and label only. Where each one lives (`ssoUrl`) stays on the server. */
export default defineEventHandler((event) => adminConfig(event).providers.map(({ name, label }) => ({ name, label })));
