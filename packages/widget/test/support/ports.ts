/** Port of the widget's test host. Different from the demo one (3523 by default) when both run: set E2E_WIDGET_PORT. */
export const widgetPort = Number(process.env['E2E_WIDGET_PORT'] ?? 3524);
export const widgetUrl = `http://127.0.0.1:${widgetPort}`;
