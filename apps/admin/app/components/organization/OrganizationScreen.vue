<script setup lang="ts">
import { computed, ref } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiTasu from '../ui/UiTasu.vue';
import { organizationLoginUrl } from '../../utils/organization';
import type { PanelScreen } from '../../utils/organization';

/**
 * S9: what a hosted panel shows instead of the workspace. The base domain: a form that sends a person to their organization's address (Q16: it never lists organizations nor says
 * whether one exists). An organization nobody has (unknown, reserved or suspended: Q17, the same page): says so, with the way to the form. One that cannot be checked now: asks to
 * try again.
 */
const props = defineProps<{ screen: Exclude<PanelScreen, { kind: 'APP' }> }>();
const { t } = useI18n();

const address = ref('');
const error = ref<string | undefined>(undefined);
const baseHost = computed(() => (props.screen.kind === 'BASE' ? new URL(props.screen.baseUrl).host : ''));

function go(): void {
  if (props.screen.kind !== 'BASE') return;
  const target = organizationLoginUrl(props.screen.baseUrl, address.value);
  if (target === undefined) {
    error.value = t('organization.form.invalid');
    return;
  }
  error.value = undefined;
  window.location.assign(target);
}
const reload = (): void => window.location.reload();
</script>

<template>
  <main class="organization canvas">
    <div class="organization__card">
      <img
        class="organization__lockup"
        src="/brand/logo-lockup.webp"
        width="960"
        height="187"
        alt="Tasuke Desk"
      >
      <div class="organization__body">
        <div
          v-if="screen.kind === 'BASE'"
          class="organization__text"
          data-part="organization-form"
        >
          <h1>{{ t('organization.form.title') }}</h1>
          <p>{{ t('organization.form.text') }}</p>
          <form
            class="organization__form"
            novalidate
            @submit.prevent="go"
          >
            <UiInput
              v-model="address"
              :label="t('organization.form.label')"
              :hint="t('organization.form.hint', { base: baseHost })"
              :error="error"
              autocomplete="organization"
              :maxlength="253"
              required
            />
            <UiButton type="submit">
              {{ t('organization.form.submit') }}
            </UiButton>
          </form>
        </div>
        <div
          v-else-if="screen.kind === 'NOT_FOUND'"
          class="organization__text"
          data-part="organization-not-found"
        >
          <h1>{{ t('organization.notFound.title') }}</h1>
          <p>{{ t('organization.notFound.text') }}</p>
          <a
            v-if="screen.baseUrl"
            class="organization__link"
            :href="screen.baseUrl"
          >{{ t('organization.notFound.link') }}</a>
        </div>
        <div
          v-else
          class="organization__text"
          data-part="organization-unavailable"
        >
          <h1>{{ t('organization.unavailable.title') }}</h1>
          <p>{{ t('organization.unavailable.text') }}</p>
          <UiButton
            variant="secondary"
            @click="reload"
          >
            {{ t('organization.unavailable.retry') }}
          </UiButton>
        </div>
        <UiTasu
          :pose="screen.kind === 'BASE' ? 'hello' : 'searching'"
          alt=""
          height="10rem"
        />
      </div>
    </div>
  </main>
</template>

<style scoped>
.organization {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--space-4);
}

.organization__card {
  display: grid;
  gap: var(--space-2);
  width: min(100%, 38rem);
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.organization__lockup {
  width: min(100%, 18rem);
  height: auto;
}

.organization__body {
  display: flex;
  flex-wrap: wrap-reverse;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-top: var(--space-4);
}

.organization__text,
.organization__form {
  display: grid;
  flex: 1 1 15rem;
  gap: var(--space-3);
  min-width: 0;
}

.organization__link {
  font-weight: 700;
  color: var(--color-ink);
}
</style>
