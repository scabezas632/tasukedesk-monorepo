/** The identity providers the login page offers: name and label only. Where each one lives (`ssoUrl`) stays on the server. */
export default defineEventHandler((event) => loginProviders(event).map(({ name, label }) => ({ name, label })));
