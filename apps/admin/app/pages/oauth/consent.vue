<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { McpConsent } from '@tasuke/sdk';
import AuthFrame from '../../components/auth/AuthFrame.vue';
import McpConsentFacts from '../../components/auth/McpConsentFacts.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import { mcpClientDisplayName } from '../../utils/ai-assistants';
import { isConsentRedirect, isRetryableMcpFailure, isSignInLocation, mcpErrorLocation, mcpErrorReferenceOf, mcpFailureReferenceOf, mcpTransactionOf } from '../../utils/mcp-consent';
import { providerWeight } from '../../utils/provider-weight';

/**
 * ADR-0103 §2 steps 2-5 and §7: the consent of an MCP authorization (`/oauth/consent?transaction=<reference>`, where the API's `/v1/oauth/authorize` sent the browser).
 * Always interactive: first the agent signs in with one of the organization's providers, as on the login page (even with a panel session: the grant keeps the provider
 * it was authorized with); the provider returns to the panel's callback, which binds the identity and comes back here. Then the facts of the authorization (the
 * organization, who signs in, the host the browser returns to) and what the AI may and may not do, with «Permitir» and «Cancelar». A decision is a full navigation to
 * the address the BFF answered, only when its host is the one the consent showed. Anything that fails, here or in the BFF, is the one error page (§8): this page never
 * says which check failed. The one exception is a decision the BFF says may pass if tried again (it kept the CSRF token): the page stays, says the decision did not go
 * through, with the BFF's reference, and offers its choices again, up to the third such failure in a row, which is the error page too (never a loop). The CSRF
 * token of the consent stays in the BFF.
 */
definePageMeta({ layout: false });

const { t, te } = useI18n();
const api = useApi();
const route = useRoute();
useHead({ meta: [{ name: 'referrer', content: 'no-referrer' }] });

interface Provider {
  readonly name: string;
  readonly label: string;
}

const transaction = mcpTransactionOf(route.query.transaction);
const consent = ref<McpConsent>();
const providers = ref<readonly Provider[]>([]);

/**
 * Where the page stands: free to choose (`retry`: after a decision that may pass if tried again, with the reference the BFF answered), a move under way (a sign-in
 * with a provider, or a decision), or failed (on its way to the error page). While it is not idle every choice waits, so a decision is sent once.
 */
type Step = { readonly kind: 'idle'; readonly retry?: { readonly reference: string | undefined } } | { readonly kind: 'signingIn'; readonly provider: string } | { readonly kind: 'deciding'; readonly choice: 'allow' | 'cancel' } | { readonly kind: 'failed' };
const step = ref<Step>({ kind: 'idle' });
const busy = computed(() => step.value.kind !== 'idle');
const signingInWith = (provider: string): boolean => step.value.kind === 'signingIn' && step.value.provider === provider;
const deciding = (choice: 'allow' | 'cancel'): boolean => step.value.kind === 'deciding' && step.value.choice === choice;
const retrying = computed(() => step.value.kind === 'idle' && step.value.retry !== undefined);
/** The reference of the last decision that may pass, grouped as the error page shows it. */
const retryReference = computed(() => (step.value.kind === 'idle' ? mcpErrorReferenceOf(step.value.retry?.reference) : undefined));

/** A decision that may pass is offered again this many times in a row at most: the next such failure is the error page, with its reference. */
const MAX_RETRYABLE_FAILURES = 3;
let retryableFailures = 0;
const awaitingSignIn = computed(() => consent.value?.status === 'AWAITING_SIGN_IN');
const title = computed(() => (consent.value === undefined ? t('auth.mcp.consent.kicker') : t('auth.mcp.consent.title', { client: mcpClientDisplayName(t, te, consent.value.client, consent.value.clientName) })));

async function fail(error?: unknown): Promise<void> {
  step.value = { kind: 'failed' };
  await navigateTo(mcpErrorLocation(error), { replace: true });
}

/** Sends the browser to the AI client, only to the host the consent named («Vuelve a»). */
function leave(redirectTo: string): Promise<void> | void {
  if (consent.value === undefined || !isConsentRedirect(redirectTo, consent.value.redirectHost)) return fail();
  window.location.assign(redirectTo); // a full navigation: the AI client's page
}

async function signIn(provider: string): Promise<void> {
  if (transaction === undefined || busy.value) return;
  step.value = { kind: 'signingIn', provider };
  try {
    const { location } = await api<{ location?: unknown }>(`/api/oauth/transactions/${transaction}/sign-in`, { method: 'POST', body: { provider } });
    if (!isSignInLocation(location)) return await fail();
    window.location.assign(location); // a full navigation: the identity provider
  } catch (error) {
    await fail(error);
  }
}

async function decide(choice: 'allow' | 'cancel'): Promise<void> {
  if (transaction === undefined || busy.value) return;
  step.value = { kind: 'deciding', choice };
  try {
    const { redirectTo } = await api<{ redirectTo: string }>(`/api/oauth/transactions/${transaction}/${choice === 'allow' ? 'approval' : 'denial'}`, { method: 'POST' });
    await leave(redirectTo);
  } catch (error) {
    const mayPass = isRetryableMcpFailure(error);
    if (mayPass) retryableFailures += 1;
    if (mayPass && retryableFailures < MAX_RETRYABLE_FAILURES) step.value = { kind: 'idle', retry: { reference: mcpFailureReferenceOf(error) } };
    else await fail(error);
  }
}

onMounted(async () => {
  if (transaction === undefined) return fail();
  try {
    const view = await api<McpConsent>(`/api/oauth/transactions/${transaction}`);
    if (view.status === 'AWAITING_SIGN_IN') providers.value = await api<Provider[]>('/api/auth/providers');
    consent.value = view;
  } catch (error) {
    await fail(error);
  }
});
</script>

<template>
  <AuthFrame
    :title="title"
    pose="at-work"
  >
    <template
      v-if="consent"
      #kicker
    >
      {{ t('auth.mcp.consent.kicker') }}
    </template>
    <p
      v-if="!consent"
      class="consent__loading"
      role="status"
      data-part="consent-loading"
    >
      {{ t('auth.mcp.consent.loading') }}
    </p>
    <template v-else>
      <McpConsentFacts :consent="consent" />
      <UiNotice
        v-if="retrying"
        tone="error"
        :title="t('auth.mcp.consent.retry.title')"
        data-part="consent-retry"
      >
        {{ t('auth.mcp.consent.retry.text') }}
        <span
          v-if="retryReference"
          class="consent__reference"
          data-part="consent-retry-reference"
        >{{ t('auth.login.reference', { reference: retryReference }) }}</span>
      </UiNotice>
      <template v-if="awaitingSignIn">
        <p
          class="consent__sign-in"
          data-part="consent-sign-in"
        >
          {{ t('auth.mcp.consent.signInFirst') }}
        </p>
        <UiNotice
          v-if="providers.length === 0"
          tone="warning"
          :title="t('auth.login.noProvidersTitle')"
          data-part="consent-no-providers"
        >
          {{ t('auth.login.noProviders') }}
        </UiNotice>
        <ul
          v-else
          class="consent__providers"
          data-part="consent-providers"
        >
          <li
            v-for="provider in providers"
            :key="provider.name"
          >
            <UiButton
              :variant="providerWeight(providers.length)"
              :busy="signingInWith(provider.name)"
              :disabled="busy"
              :data-provider="provider.name"
              @click="signIn(provider.name)"
            >
              {{ t('auth.login.continueWith', { provider: provider.label }) }}
            </UiButton>
          </li>
        </ul>
        <div class="consent__actions">
          <UiButton
            variant="secondary"
            data-part="consent-cancel"
            :busy="deciding('cancel')"
            :disabled="busy"
            @click="decide('cancel')"
          >
            {{ t('auth.mcp.consent.cancel') }}
          </UiButton>
        </div>
      </template>
      <div
        v-else
        class="consent__actions"
      >
        <UiButton
          data-part="consent-allow"
          :busy="deciding('allow')"
          :disabled="busy"
          @click="decide('allow')"
        >
          {{ t('auth.mcp.consent.allow') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="consent-cancel"
          :busy="deciding('cancel')"
          :disabled="busy"
          @click="decide('cancel')"
        >
          {{ t('auth.mcp.consent.cancel') }}
        </UiButton>
      </div>
    </template>
  </AuthFrame>
</template>

<style scoped>
.consent__loading,
.consent__sign-in {
  margin: 0;
}

.consent__loading {
  color: var(--color-ink-muted);
}

.consent__reference {
  display: block;
  margin-top: var(--space-1);
  font-variant-numeric: tabular-nums;
}

.consent__providers {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.consent__providers :deep(.btn) {
  width: 100%;
}

.consent__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
