import { refuseOnHostedPanel, setupProviders } from '../utils/installation-setup';

/**
 * ADR-0052 §4: whether this self-hosted installation still waits for its first administrator (`GET /v1/installation/setup`) and, while it does, the providers of the code
 * flow the setup screen offers. Public: nobody can sign in yet. A hosted panel answers 404.
 */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  try {
    const { status } = await sessionClient().installationSetup(forwardedFor(clientAddressOf(event)));
    if (status === 'CLAIMED') return { status, providers: [] };
    return { status, providers: (await setupProviders(event)).map(({ name, label }) => ({ name, label })) };
  } catch (error) {
    return throwProblem(event, error);
  }
});
