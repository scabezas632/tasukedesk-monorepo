<script setup lang="ts">
import { computed, ref } from 'vue';
import type { FirstSteps } from '@tasuke/sdk';
import { isKnownStep, STEP_LINKS } from '../../utils/installation';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

type Provider = FirstSteps['justInTime']['providers'][number];

/**
 * SP-13d, the «Primeros pasos» of a claimed installation (presentational): each step done or pending from the organization's state (the API reads it), with the screen where
 * it is done. The just-in-time step offers one click, after a confirmation that says what it does, on every provider where the API would take it; a provider of the
 * environment gets the entry to add to its variable instead. The parent sends the actions and reads the steps again.
 */
const props = withDefaults(defineProps<{ steps: FirstSteps; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ enableJit: [providerId: string, domain: string]; dismiss: [] }>();
const { t } = useI18n();

const known = computed(() => props.steps.steps.filter((step) => isKnownStep(step.id)));
const doneCount = computed(() => known.value.filter((step) => step.done).length);
const jit = computed(() => props.steps.justInTime);
const domain = computed(() => jit.value.emailDomain ?? '');
const offerable = computed(() => jit.value.emailDomain !== null && !jit.value.publicDomain);
const environmentProviders = computed(() => jit.value.providers.filter((provider) => provider.managedBy === 'ENVIRONMENT' && (provider.kind === 'OIDC' || provider.kind === 'GOOGLE_WORKSPACE')));
const snippet = computed(() => `"jit": { "enabled": true, "allowedDomains": ["${domain.value}"] }`);

const confirming = ref<Provider | undefined>(undefined);
function confirm(): void {
  const provider = confirming.value;
  confirming.value = undefined;
  if (provider !== undefined && jit.value.emailDomain !== null) emit('enableJit', provider.id, jit.value.emailDomain);
}
</script>

<template>
  <section
    class="steps"
    aria-labelledby="first-steps-title"
  >
    <header class="steps__head">
      <h2 id="first-steps-title">
        {{ t('firstSteps.title') }}
      </h2>
      <p
        class="cfg-strong"
        data-part="progress"
      >
        {{ t('firstSteps.progress', { done: doneCount, total: known.length }) }}
      </p>
    </header>
    <ol class="steps__list">
      <li
        v-for="step in known"
        :key="step.id"
        class="steps__step"
        :class="{ 'steps__step--done': step.done }"
        data-part="step"
        :data-step="step.id"
      >
        <h3 class="steps__title">
          {{ t(`firstSteps.steps.${step.id}.title`) }}
          <span
            class="cfg-tag"
            :class="{ 'cfg-tag--archived': !step.done }"
            data-part="state"
          >{{ step.done ? t('firstSteps.done') : t('firstSteps.pending') }}</span>
        </h3>
        <p>{{ t(`firstSteps.steps.${step.id}.text`) }}</p>
        <div
          v-if="step.id === 'ENABLE_JIT' && !step.done"
          class="steps__jit"
          data-part="jit"
        >
          <p v-if="jit.emailDomain === null">
            {{ t('firstSteps.jit.noDomain') }}
          </p>
          <p
            v-else-if="jit.publicDomain"
            data-part="jit-public"
          >
            {{ t('firstSteps.jit.publicDomain', { domain: jit.emailDomain }) }}
          </p>
          <template v-else>
            <p>{{ t('firstSteps.jit.domain', { domain }) }}</p>
            <p v-if="jit.providers.length === 0">
              {{ t('firstSteps.jit.noProviders') }}
            </p>
          </template>
          <ul
            v-if="offerable"
            class="steps__providers"
          >
            <li
              v-for="provider in jit.providers.filter((item) => item.eligible)"
              :key="provider.id"
            >
              <UiButton
                variant="secondary"
                data-part="enable-jit"
                :busy="busy"
                @click="confirming = provider"
              >
                {{ t('firstSteps.jit.enable', { name: provider.displayName }) }}
              </UiButton>
            </li>
            <li
              v-for="provider in environmentProviders"
              :key="provider.id"
              data-part="jit-environment"
            >
              {{ t('firstSteps.jit.environment', { name: provider.displayName, snippet }) }}
            </li>
          </ul>
        </div>
        <NuxtLink
          class="steps__link"
          :to="STEP_LINKS[step.id]"
        >
          {{ t(`firstSteps.steps.${step.id}.action`) }}
        </NuxtLink>
      </li>
    </ol>
    <div class="steps__foot">
      <UiButton
        variant="quiet"
        data-part="dismiss"
        :busy="busy"
        @click="emit('dismiss')"
      >
        {{ t('firstSteps.dismiss') }}
      </UiButton>
    </div>
    <UiDialog
      :open="confirming !== undefined"
      :title="t('firstSteps.jit.confirm.title')"
      @close="confirming = undefined"
    >
      <p>{{ t('firstSteps.jit.confirm.text', { name: confirming?.displayName ?? '', domain }) }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="confirming = undefined"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-jit"
          @click="confirm"
        >
          {{ t('firstSteps.jit.confirm.submit', { domain }) }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.steps {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.steps__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.steps__head h2 {
  font-size: var(--text-lg);
}

.steps__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.steps__step {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-line);
}

.steps__title {
  font-size: var(--text-md);
}

.steps__step--done .steps__title {
  color: var(--color-ink-muted);
}

.steps__jit,
.steps__providers {
  display: grid;
  gap: var(--space-2);
}

.steps__providers {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.steps__link {
  justify-self: start;
  font-weight: 700;
  color: var(--color-ink);
}

.steps__foot {
  display: flex;
  justify-content: flex-end;
}
</style>
