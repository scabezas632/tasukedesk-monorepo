<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { CertificateDesign, KnowledgeSettings } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { certificateDraftOf, certificateErrors, certificateRequestOf, certificateShown, isCertificateDirty, MAX_CERTIFICATE_TITLE, MAX_SIGNATURE_NAME, MAX_SIGNATURE_ROLE } from '../../utils/certificate-design';
import type { CertificateDraft, CertificateField, CertificateLanguage } from '../../utils/certificate-design';
import { problemMessageKey } from '../../utils/problem';
import ConfigCard from '../config/ConfigCard.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import CertificateLogoCard from './CertificateLogoCard.vue';
import CertificatePreview from './CertificatePreview.vue';
import CertificateTexts from './CertificateTexts.vue';
import CertificateThumb from './CertificateThumb.vue';

/**
 * ADR-0170 §7: how the certificates of a product look, chosen in a draft that the preview follows at once; «Guardar cambios» sends it whole through `submit`. A read of the same product keeps what was
 * not saved; the page gives another product a panel of its own.
 */
const props = defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; managesBrand: boolean; submit: SubmitAction }>();
const emit = defineEmits<{ dirty: [dirty: boolean] }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const draft = ref<CertificateDraft>(certificateDraftOf(props.settings.certificate));
const change = (changes: Partial<CertificateDraft>): void => void (draft.value = { ...draft.value, ...changes });
watch(
  () => props.settings.certificate,
  (saved, previous) => {
    // What was typed stays unless it is nothing: then it is either what was there before or what has just been saved.
    if (!isCertificateDirty(draft.value, previous) || !isCertificateDirty(draft.value, saved)) draft.value = certificateDraftOf(saved);
  },
);
const dirty = computed(() => isCertificateDirty(draft.value, props.settings.certificate));
watch(dirty, (unsaved) => emit('dirty', unsaved), { immediate: true });

const attempted = ref(false);
const MAXIMA: Readonly<Record<CertificateField, number>> = { 'title.es': MAX_CERTIFICATE_TITLE, 'title.en': MAX_CERTIFICATE_TITLE, 'signature.name': MAX_SIGNATURE_NAME, 'signature.role': MAX_SIGNATURE_ROLE };
// A passed limit is said while it is typed; a role without a name only once saving is tried, or it would be said to whoever writes the role first.
const errors = computed(() =>
  Object.fromEntries(
    Object.entries(certificateErrors(draft.value))
      .filter(([, problem]) => problem === 'TOO_LONG' || attempted.value)
      .map(([field, problem]) => [field, problem === 'TOO_LONG' ? t('dojo.certificateDesign.errors.tooLong', { max: MAXIMA[field as CertificateField] }) : t('dojo.certificateDesign.errors.roleWithoutName')]),
  ) as Partial<Record<CertificateField, string>>,
);

const language = ref<CertificateLanguage>('es');
const annulled = ref(false);
// Until one is chosen, the sheet of the screen in hand: scaled down to a phone, the wide one breaks its words.
const narrow = useMediaQuery('(max-width: 47.99rem)');
const chosen = ref<'desktop' | 'phone'>();
const device = computed(() => chosen.value ?? (narrow.value ? 'phone' : 'desktop'));
const shown = computed(() => certificateShown(draft.value));
const frames = computed(() => (['classic', 'plain', 'none'] as const).map((value) => ({ value, label: t(`dojo.certificateDesign.frame.${value}.label`), hint: t(`dojo.certificateDesign.frame.${value}.hint`) })));
const setFrame = (frame: CertificateDesign['frame']): void => change({ frame });

const root = useTemplateRef<HTMLElement>('root');
async function save(): Promise<void> {
  attempted.value = true;
  const wrong = Object.keys(certificateErrors(draft.value));
  if (wrong.length > 0) {
    // An error in the tab that is not open opens it.
    if (!wrong.includes(`title.${language.value}`)) {
      if (wrong.includes('title.es')) language.value = 'es';
      else if (wrong.includes('title.en')) language.value = 'en';
    }
    await nextTick();
    root.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  if (await action.run({ kind: 'dojo.certificateDesign', productId: props.productId, certificate: certificateRequestOf(draft.value) })) attempted.value = false;
}
</script>

<template>
  <ConfigPageAction>
    <span
      v-if="dirty"
      class="unsaved"
      role="status"
      data-part="certificate-unsaved"
    >{{ t('config.widget.unsaved') }}</span>
    <UiButton
      :busy="action.busy.value"
      :disabled="!dirty"
      data-part="certificate-save"
      @click="save"
    >
      {{ t('config.widget.save') }}
    </UiButton>
  </ConfigPageAction>

  <div
    ref="root"
    class="design"
  >
    <UiNotice
      v-if="action.error.value"
      tone="error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
    <UiNotice
      v-if="settings.academyName === null"
      tone="warning"
      data-part="certificate-no-name"
    >
      {{ t('dojo.certificateDesign.noName') }}
      <NuxtLink to="/dojo/settings">
        {{ t('dojo.certificateDesign.nameIt') }}
      </NuxtLink>
    </UiNotice>
    <div class="design__grid">
      <div class="design__cards">
        <CertificateLogoCard
          :product-id="productId"
          :product-name="productName"
          :academy-name="settings.academyName"
          :brand="settings.certificateBrand"
          :header="draft.header"
          :frame="draft.frame"
          :manages-brand="managesBrand"
          @update:header="change({ header: $event })"
        />
        <ConfigCard
          :title="t('dojo.certificateDesign.style.title')"
          :purpose="t('dojo.certificateDesign.style.purpose')"
        >
          <div class="choices">
            <UiOptionCards
              name="certificate-frame"
              :legend="t('dojo.certificateDesign.frame.legend')"
              :options="frames"
              :model-value="draft.frame"
              @update:model-value="setFrame"
            >
              <template #preview="{ option }">
                <CertificateThumb
                  :header="draft.header"
                  :frame="option.value"
                  :brand="settings.certificateBrand"
                />
              </template>
            </UiOptionCards>
          </div>
          <UiSwitch
            :label="t('dojo.certificateDesign.medal.label')"
            :hint="t('dojo.certificateDesign.medal.hint')"
            :model-value="draft.medal"
            @update:model-value="change({ medal: $event })"
          />
        </ConfigCard>
        <CertificateTexts
          v-model:language="language"
          :draft="draft"
          :errors="errors"
          @change="change"
        />
      </div>
      <div class="design__preview">
        <ConfigCard
          :title="t('dojo.certificateDesign.preview.title')"
          :purpose="t('dojo.certificateDesign.preview.purpose')"
        >
          <div class="segments">
            <div
              class="segment"
              role="group"
              :aria-label="t('dojo.certificateDesign.preview.state')"
            >
              <button
                v-for="value in [false, true]"
                :key="String(value)"
                type="button"
                :aria-pressed="annulled === value ? 'true' : 'false'"
                @click="annulled = value"
              >
                {{ t(`dojo.certificateDesign.preview.${value ? 'annulled' : 'valid'}`) }}
              </button>
            </div>
            <div
              class="segment"
              role="group"
              :aria-label="t('dojo.certificateDesign.preview.device')"
            >
              <button
                v-for="value in (['desktop', 'phone'] as const)"
                :key="value"
                type="button"
                :aria-pressed="device === value ? 'true' : 'false'"
                @click="chosen = value"
              >
                {{ t(`dojo.certificateDesign.preview.${value}`) }}
              </button>
            </div>
          </div>
          <div class="ground">
            <CertificatePreview
              :design="shown"
              :brand="settings.certificateBrand"
              :academy-name="settings.academyName"
              :address="settings.certificateAddress.url"
              :language="language"
              :annulled="annulled"
              :device="device"
            />
          </div>
          <UiNotice
            tone="fact"
            silent
          >
            {{ t('dojo.certificateDesign.preview.note') }}
          </UiNotice>
        </ConfigCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.unsaved {
  align-self: center;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.design {
  display: grid;
  gap: var(--space-4);
  container-type: inline-size;
}

.design__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--space-4);
}

.design__cards {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.design__preview {
  min-width: 0;
}

/* Beside the cards where both have room, and in sight while they scroll. */
@container (min-width: 60rem) {
  .design__grid {
    grid-template-columns: minmax(30rem, 1fr) minmax(0, 40rem);
  }

  .design__preview {
    position: sticky;
    top: calc(var(--pinned-row, 0px) + var(--space-4));
  }
}

/* Three in a row where each has room for its words, the drawing over its radio; one under another below that. */
.choices {
  container-type: inline-size;
}

.choices :deep(.option) {
  flex: 1 1 100%;
  gap: var(--space-2);
}

.choices :deep(.options__cards) {
  gap: var(--space-3);
}

.choices :deep(.option__head) {
  align-items: flex-start;
  gap: var(--space-2);
}

.choices :deep(.option__preview) {
  order: -1;
  border: 0;
}

@container (min-width: 26rem) {
  .choices :deep(.option) {
    flex: 1 1 0;
  }
}

.segments {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-3);
}

.segment {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.segment button {
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.segment button[aria-pressed='true'] {
  font-weight: 700;
  color: var(--color-action-text);
  background: var(--color-selected);
}

/* The sheet on a tinted ground, which keeps white paper apart from the card in both themes. */
.ground {
  padding: var(--space-4);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

@media (max-width: 47.99rem) {
  .ground {
    padding: var(--space-2);
  }
}
</style>
