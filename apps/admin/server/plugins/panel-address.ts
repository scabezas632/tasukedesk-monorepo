import { assertOnePanelAddress } from '../utils/panel-tenancy';

/**
 * S9: a bad `NUXT_PANEL_BASE_URL`, or one set together with `NUXT_PANEL_ORIGIN` or `PUBLIC_URL` (ADR-0052), and a bad `PUBLIC_URL`, fail the start of the panel, naming the
 * variables and never their values.
 */
export default defineNitroPlugin(() => {
  const config = useRuntimeConfig();
  assertOnePanelAddress({ panelBaseUrl: config.panelBaseUrl, panelOrigin: config.panelOrigin });
});
