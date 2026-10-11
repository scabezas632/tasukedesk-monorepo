import { signInProviders } from '../../utils/login-providers';

/** The identity providers the login page offers (the API's sign-in options, else `NUXT_AGENT_PROVIDERS`): name and label only. Where each one lives stays on the server. */
export default defineEventHandler(async (event) => (await signInProviders(event)).map(({ name, label }) => ({ name, label })));
