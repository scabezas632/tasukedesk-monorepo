/**
 * Ports of the widget's browser tests. The development host serves the test pages and the fake API on `E2E_WIDGET_PORT` (3524 by default, apart from the demo's 3523);
 * the real stack (W5e) takes the next two: the API and the development identity provider. Only E2E_WIDGET_PORT passes through turbo, so the others are derived from it.
 */
export const widgetPort = Number(process.env['E2E_WIDGET_PORT'] ?? 3524);
export const widgetUrl = `http://127.0.0.1:${widgetPort}`;
export const apiPort = widgetPort + 1;
export const idpPort = widgetPort + 2;
/** `localhost` for the API: another origin than the page (127.0.0.1), as in production, so every call of the widget crosses CORS. */
export const apiUrl = `http://localhost:${apiPort}`;
export const idpUrl = `http://127.0.0.1:${idpPort}`;
