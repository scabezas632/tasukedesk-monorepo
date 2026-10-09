// `corepack pnpm --filter @tasuke/widget dev`: the demo host page on http://127.0.0.1:3523 (WIDGET_DEMO_PORT).
// Default: the in-memory fake API with a few demo requests. TASUKE_API_URL=http://127.0.0.1:3000 proxies /v1 to a running API
// instead (same origin, so the browser needs no CORS); see the package README for what that API must be configured with.
// Build first (`corepack pnpm --filter @tasuke/widget build`): the page loads dist/tasuke-widget.js.
import { startDevServer } from '../dev/dev-server.ts';

const target = process.env['TASUKE_API_URL'];
const server = await startDevServer({
  port: Number(process.env['WIDGET_DEMO_PORT'] ?? 3523),
  api: target === undefined || target === '' ? { kind: 'fake', seed: true } : { kind: 'proxy', target },
  ...(process.env['WIDGET_PRODUCT_KEY'] ? { productKey: process.env['WIDGET_PRODUCT_KEY'] } : {}),
  ...(process.env['WIDGET_DEMO_SIGNING_KEY'] ? { signingKeyPem: process.env['WIDGET_DEMO_SIGNING_KEY'] } : {}),
});
console.log(`Widget demo host: ${server.url} (${target ? `API proxied to ${target}` : 'fake API'}, product key ${server.productKey})`);
