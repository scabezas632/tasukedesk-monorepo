<script setup lang="ts">
import { computed, ref } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import { redirectTargetOf } from '../utils/outbound-links';

/**
 * ADR-0108 §1: the page every link of a ticket's content to another site opens, in a new tab (`utils/outbound-links.ts`). It says the agent is leaving Tasuke Desk and shows
 * where the link leads: the whole address as the browser will open it, with its host highlighted where it really is, and an internationalized host in its own letters and
 * in ASCII. It never goes there on its own: «Ir a la página» is a plain link the agent clicks, with no referrer; «Cerrar» closes the tab. Only http and https addresses are
 * offered; anything else is a warning with nothing to open.
 *
 * It needs an agent session like every page of the panel (the BFF's gate, `server/middleware/02.auth-gate.ts`, sends an anonymous visit to the sign-in, which comes back
 * here), so nobody can lend Tasuke's domain to a link in a phishing e-mail. The address is personal data: it stays out of the title, the logs and the cache
 * (`nuxt.config.ts` gives the route `no-store`, `no-referrer` and `noindex`).
 */
definePageMeta({ layout: false });

const { t } = useI18n();
const route = useRoute();
const target = computed(() => redirectTargetOf(route.query.url));
const title = computed(() => t(target.value === undefined ? 'redirect.invalid.title' : 'redirect.title'));
useHead({
  title: () => title.value,
  meta: [
    { name: 'referrer', content: 'no-referrer' },
    { name: 'robots', content: 'noindex' },
  ],
});

/** A browser closes only a tab a script opened or one with a single page in its history (after a sign-in it has more): when it refuses, the page says how. */
const closeRefused = ref(false);
function close(): void {
  window.close();
  closeRefused.value = !window.closed;
}
</script>

<template>
  <AuthFrame
    :title="title"
    pose="searching"
  >
    <template #notice>
      <UiNotice
        v-if="target === undefined"
        tone="warning"
        silent
        data-part="redirect-invalid"
      >
        {{ t('redirect.invalid.text') }}
      </UiNotice>
      <UiNotice
        v-else-if="target.unicodeHost !== undefined"
        tone="warning"
        silent
        data-part="redirect-idn"
      >
        {{ t('redirect.idn') }}
      </UiNotice>
    </template>
    <template v-if="target !== undefined">
      <p>{{ t('redirect.text') }}</p>
      <dl class="redirect__facts">
        <div class="redirect__fact">
          <dt>{{ t('redirect.host') }}</dt>
          <dd>
            <bdi
              class="redirect__host"
              dir="ltr"
              data-part="redirect-host"
            >{{ target.unicodeHost ?? target.host }}</bdi>
          </dd>
        </div>
        <div
          v-if="target.unicodeHost !== undefined"
          class="redirect__fact"
        >
          <dt>{{ t('redirect.asciiHost') }}</dt>
          <dd>
            <code
              class="redirect__code"
              dir="ltr"
              data-part="redirect-ascii-host"
            >{{ target.host }}</code>
          </dd>
        </div>
        <div class="redirect__fact">
          <dt>{{ t('redirect.address') }}</dt>
          <dd>
            <code
              class="redirect__code redirect__address"
              dir="ltr"
              data-part="redirect-address"
            >{{ target.hrefParts[0] }}<mark class="redirect__mark">{{ target.hrefParts[1] }}</mark>{{ target.hrefParts[2] }}</code>
          </dd>
        </div>
      </dl>
    </template>
    <div class="redirect__actions">
      <UiButton
        variant="secondary"
        data-part="redirect-close"
        @click="close"
      >
        {{ t('redirect.close') }}
      </UiButton>
      <UiButton
        v-if="target !== undefined"
        :href="target.href"
        rel="noopener noreferrer"
        referrerpolicy="no-referrer"
        data-part="redirect-go"
      >
        {{ t('redirect.go') }}
      </UiButton>
    </div>
    <p
      v-if="closeRefused"
      class="redirect__hint"
      role="status"
      data-part="redirect-close-refused"
    >
      {{ t('redirect.closeRefused') }}
    </p>
  </AuthFrame>
</template>

<style scoped>
.redirect__facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}

.redirect__fact {
  display: grid;
  gap: var(--space-1);
}

.redirect__fact dt {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.redirect__fact dd {
  margin: 0;
  min-inline-size: 0;
}

/* The host is what the agent must read first: larger and bolder than the address it belongs to. */
.redirect__host {
  font-size: var(--text-lg);
  font-weight: 700;
  overflow-wrap: anywhere;
}

/* An address can be as long as a tracking link: it breaks anywhere rather than widen the page, and keeps its characters apart in the mono face. */
.redirect__code {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.redirect__address {
  display: block;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

/* The host inside the address: marked by weight and an underline, not by colour alone. */
.redirect__mark {
  color: inherit;
  background: none;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.redirect__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.redirect__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
