import type { H3Event } from 'h3';

/**
 * No answer of the panel names its framework, like the API's (`X-Powered-By: Express` is off there). Nuxt's renderer writes
 * `x-powered-by: Nuxt` on every page itself, after the route rules' headers and with no option to turn it off, so the header is
 * removed in `beforeResponse`: after every handler, the renderer included, and before the answer leaves. An error page is
 * covered too: Nuxt's error handler renders it with an internal request to `/__nuxt_error`, which passes through this same
 * hook, and copies that answer's headers, already without this one.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('beforeResponse', (event: H3Event) => {
    removeResponseHeader(event, 'x-powered-by');
  });
});
