<script setup lang="ts">
import { computed, ref } from 'vue';
import AuthFrame from '../auth/AuthFrame.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import type { TasuPose } from '../ui/UiTasu.vue';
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

/** The title of each screen, and Tasu's pose: hello on the form, searching for an organization not found, fixing when it cannot be checked now. */
const title = computed((): string => {
  if (props.screen.kind === 'BASE') return t('organization.form.title');
  if (props.screen.kind === 'NOT_FOUND') return t('organization.notFound.title');
  return t('organization.unavailable.title');
});
const pose = computed<TasuPose>(() => (props.screen.kind === 'BASE' ? 'hello' : props.screen.kind === 'NOT_FOUND' ? 'searching' : 'fixing'));
</script>

<template>
  <AuthFrame
    :title="title"
    :pose="pose"
  >
    <div
      v-if="screen.kind === 'BASE'"
      class="organization__text"
      data-part="organization-form"
    >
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
      <p>{{ t('organization.unavailable.text') }}</p>
      <UiButton
        variant="secondary"
        @click="reload"
      >
        {{ t('organization.unavailable.retry') }}
      </UiButton>
    </div>
  </AuthFrame>
</template>

<style scoped>
.organization__text,
.organization__form {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
  min-width: 0;
}

.organization__form {
  justify-self: stretch; /* the form takes the reading column; only its button keeps its own width */
  justify-items: stretch;
}

.organization__form :deep(.btn) {
  justify-self: start;
}

.organization__link {
  font-weight: 700;
}
</style>
