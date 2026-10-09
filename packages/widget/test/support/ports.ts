/**
 * Ports of the widget's browser tests. The development host serves the test pages and the fake API on `E2E_WIDGET_PORT` (3524 by default, apart from the demo's 3523).
 * Each browser project that runs the real-API spec starts a real stack of its own (W5e) on two ports after it: the API and the development identity provider, so
 * Chromium, Firefox and WebKit can run at once (the first project takes +1/+2, the next +3/+4...). Only E2E_WIDGET_PORT passes through turbo, so the rest is derived.
 */
export const widgetPort = Number(process.env['E2E_WIDGET_PORT'] ?? 3524);
export const widgetUrl = `http://127.0.0.1:${widgetPort}`;

/** The browser projects, in the order that gives each its ports. */
export const BROWSER_PROJECTS = ['chromium', 'firefox', 'webkit'] as const;

export interface StackPorts {
  readonly apiPort: number;
  readonly idpPort: number;
  /** `localhost` for the API: another origin than the page (127.0.0.1), as in production, so every call of the widget crosses CORS. */
  readonly apiUrl: string;
  readonly idpUrl: string;
}

export function stackPorts(projectName: string): StackPorts {
  const index = Math.max(0, BROWSER_PROJECTS.indexOf(projectName as (typeof BROWSER_PROJECTS)[number]));
  const apiPort = widgetPort + 1 + index * 2;
  const idpPort = apiPort + 1;
  return { apiPort, idpPort, apiUrl: `http://localhost:${apiPort}`, idpUrl: `http://127.0.0.1:${idpPort}` };
}
