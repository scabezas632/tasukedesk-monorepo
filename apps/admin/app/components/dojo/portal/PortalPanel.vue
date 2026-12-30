<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { AcademyPortal, PreviewGroupAcademyPortalRequest } from '@tasuke/sdk';
import { useDialogAction } from '../../../composables/useDialogAction';
import type { SubmitAction } from '../../../composables/useDialogAction';
import { MAX_PORTAL_ACCOUNT_NAME, MAX_PORTAL_LINK_LABEL, MAX_PORTAL_TEXT, MAX_PORTAL_TITLE, MAX_PORTAL_URL, portalChangesOf, portalDraftOf, portalErrors, portalPreviewOf, portalWrittenIn } from '../../../utils/academy-portal';
import type { PortalDraft, PortalField, PortalLocale, PortalOwner, PortalProblem } from '../../../utils/academy-portal';
import { MAX_ACADEMY_NAME } from '../../../utils/articles';
import { problemMessageKey } from '../../../utils/problem';
import ConfigDialog from '../../config/ConfigDialog.vue';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiNotice from '../../ui/UiNotice.vue';
import BesidePreview from '../BesidePreview.vue';
import PortalEntryCard from './PortalEntryCard.vue';
import PortalHeaderCard from './PortalHeaderCard.vue';
import PortalPreview from './PortalPreview.vue';
import PortalStateCard from './PortalStateCard.vue';
import type { PortalNeed } from './PortalStateCard.vue';
import PortalWelcomeCard from './PortalWelcomeCard.vue';

/**
 * ADR-0176 §1-§3, «Portal de la academia», of a product or of a group: one draft that the preview follows. «Guardar cambios» sends only what changed. Turning it on asks first and takes with it
 * what was not saved, because that is what the preview shows; turning it off takes nothing else. The page gives another owner a panel of its own.
 */
const props = defineProps<{
  owner: PortalOwner;
  portal: AcademyPortal;
  /** Where the owner says how it signs its customers. */
  identityTo: string;
  /** Where the academy of a product is named. */
  nameTo: string;
  /** Where its look is changed, for who may change it. */
  lookTo?: string | undefined;
  selfHosted: boolean;
  draw: (request: PreviewGroupAcademyPortalRequest) => Promise<string>;
  submit: SubmitAction;
}>();
const emit = defineEmits<{ dirty: [dirty: boolean] }>();
const { t, te } = useI18n();
const action = useDialogAction(props.submit);

const draft = ref<PortalDraft>(portalDraftOf(props.portal));
const change = (changes: Partial<PortalDraft>): void => void (draft.value = { ...draft.value, ...changes });
const differs = (from: AcademyPortal): boolean => Object.keys(portalChangesOf(draft.value, from)).length > 0;
const dirty = computed(() => differs(props.portal));
watch(
  () => props.portal,
  (saved, previous) => {
    // What was typed stays unless it is nothing: then it is either what was there before or what has just been saved.
    if (!differs(previous) || !differs(saved)) draft.value = portalDraftOf(saved);
  },
);
watch(dirty, (unsaved) => emit('dirty', unsaved), { immediate: true });

/** What it is being asked for: to be saved as it is, or to be on. Until then only a passed limit is said, while it is typed. */
const attempted = ref<'save' | 'on'>();
const found = computed(() => portalErrors(draft.value, props.portal.on || attempted.value === 'on', props.portal.on && props.portal.url === null));
const maximum = (field: string): number => {
  if (field === 'name') return MAX_ACADEMY_NAME;
  if (field === 'accountName') return MAX_PORTAL_ACCOUNT_NAME;
  if (field.startsWith('title.')) return MAX_PORTAL_TITLE;
  if (field.startsWith('text.')) return MAX_PORTAL_TEXT;
  return field.includes('.label.') ? MAX_PORTAL_LINK_LABEL : MAX_PORTAL_URL;
};
const wordsOf = (field: string, problem: PortalProblem): string => {
  if (problem === 'TOO_LONG') return t('dojo.portal.errors.tooLong', { max: maximum(field) });
  if (problem === 'INVALID') return t(field === 'headerColor' ? 'common.colorField.invalid' : 'dojo.portal.errors.address');
  if (field.startsWith('links.')) return t(field.endsWith('.url') ? 'dojo.portal.errors.linkUrl' : 'dojo.portal.errors.linkLabel');
  return t(`dojo.portal.errors.${field}`);
};
const errors = computed(
  () =>
    Object.fromEntries(
      Object.entries(found.value)
        .filter(([, problem]) => problem === 'TOO_LONG' || attempted.value !== undefined)
        .map(([field, problem]) => [field, wordsOf(field, problem as PortalProblem)]),
    ) as Partial<Record<PortalField, string>>,
);

const isIn = (field: string, locale: PortalLocale): boolean => field.endsWith(`.${locale}`);
/** Its languages, and the other one while something typed there cannot be saved. */
const written = computed(() => (['es', 'en'] as const).filter((locale) => portalWrittenIn(draft.value.language).includes(locale) || Object.keys(found.value).some((field) => isIn(field, locale))));
const opened = ref<PortalLocale>('es');
const locale = computed(() => (written.value.includes(opened.value) ? opened.value : (written.value[0] ?? 'es')));

const missing = computed((): readonly PortalNeed[] => {
  const needed = portalErrors(draft.value, true);
  const blank = (['domain', 'accountName', 'signInUrl'] as const).filter((field) => needed[field] === 'REQUIRED');
  return props.portal.identified ? blank : [...blank, 'identity'];
});

const root = useTemplateRef<HTMLElement>('root');
/** Whether nothing is wrong; if something is, it opens the language where it is and goes to it. Without a domain to choose there is no field for it: it goes to what says why. */
async function check(to: 'save' | 'on'): Promise<boolean> {
  attempted.value = to;
  const wrong = Object.keys(found.value);
  if (wrong.length === 0) return true;
  const inTexts = wrong.filter((field) => isIn(field, 'es') || isIn(field, 'en'));
  if (inTexts.length > 0 && !inTexts.some((field) => isIn(field, locale.value))) opened.value = locale.value === 'es' ? 'en' : 'es';
  await nextTick();
  const place = ['[aria-invalid="true"]', '[data-part="portal-no-domains"]'].map((where) => root.value?.querySelector<HTMLElement>(where)).find(Boolean);
  place?.focus();
  return false;
}
async function save(): Promise<void> {
  if (!(await check('save'))) return;
  if (await action.run({ kind: 'dojo.portal', owner: props.owner, changes: portalChangesOf(draft.value, props.portal) })) attempted.value = undefined;
}

const asking = ref(false);
/** What is asked, kept while the dialog closes: by then the portal is already the other way. */
const turning = ref<'on' | 'off'>('on');
async function ask(): Promise<void> {
  if (!props.portal.on) {
    if (!(await check('on'))) return;
    if (!props.portal.identified) return void root.value?.querySelector<HTMLElement>('[data-part="portal-identity"]')?.focus();
  }
  turning.value = props.portal.on ? 'off' : 'on';
  action.reset();
  asking.value = true;
}
async function turn(): Promise<void> {
  const on = turning.value === 'on';
  if (!(await action.run({ kind: 'dojo.portal', owner: props.owner, changes: on ? { ...portalChangesOf(draft.value, props.portal), on } : { on } }))) return;
  asking.value = false;
  attempted.value = undefined;
}
function close(): void {
  asking.value = false;
  action.reset();
}
const chosenUrl = computed(() => props.portal.domains.find(({ name }) => name === draft.value.domain)?.url ?? '');
</script>

<template>
  <ConfigPageAction>
    <div class="save">
      <span
        v-if="dirty"
        class="unsaved"
        role="status"
        data-part="portal-unsaved"
      >{{ t('config.widget.unsaved') }}</span>
      <UiButton
        :busy="action.busy.value && !asking"
        :disabled="!dirty"
        data-part="portal-save"
        @click="save"
      >
        {{ t('config.widget.save') }}
      </UiButton>
    </div>
  </ConfigPageAction>
  <div
    ref="root"
    class="portal"
  >
    <UiNotice
      v-if="action.error.value && !asking"
      tone="error"
    >
      {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
    </UiNotice>
    <BesidePreview>
      <PortalStateCard
        :portal="portal"
        :missing="missing"
        :identity-to="identityTo"
        :busy="action.busy.value"
        @toggle="ask"
      />
      <PortalEntryCard
        :draft="draft"
        :domains="portal.domains"
        :errors="errors"
        :self-hosted="selfHosted"
        @change="change"
      />
      <PortalWelcomeCard
        :draft="draft"
        :locale="locale"
        :written="written"
        :errors="errors"
        :named="owner.productId === undefined ? undefined : { title: portal.title, to: nameTo }"
        @change="change"
        @update:locale="opened = $event"
      />
      <PortalHeaderCard
        :draft="draft"
        :inherited="portal.inheritedHeaderColor"
        :error="errors.headerColor"
        @change="change"
      />
      <template #preview>
        <PortalPreview
          :request="portalPreviewOf(draft, locale, owner.groupId !== undefined)"
          :draw="draw"
          :look-to="lookTo"
          :of-group="owner.groupId !== undefined"
        />
      </template>
    </BesidePreview>
    <ConfigDialog
      :open="asking"
      :title="t(turning === 'on' ? 'dojo.portal.turnOn.title' : 'dojo.portal.turnOff.title')"
      :submit-label="t(turning === 'on' ? 'dojo.portal.turnOn.submit' : 'dojo.portal.turnOff.submit')"
      :busy="action.busy.value"
      :error="asking ? action.error.value : undefined"
      @submit="turn"
      @close="close"
    >
      <template v-if="turning === 'on'">
        <p class="where">
          {{ t('dojo.portal.turnOn.where') }} <strong>{{ chosenUrl }}</strong>
        </p>
        <p>{{ t('dojo.portal.turnOn.who') }}</p>
        <p>{{ t('dojo.portal.turnOn.replies') }}</p>
        <p v-if="dirty">
          {{ t('dojo.portal.turnOn.unsaved') }}
        </p>
      </template>
      <p v-else>
        {{ t('dojo.portal.turnOff.text') }}
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
/* In the head of a page, or in the section of a group, where nothing else sets it apart. */
.save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

.unsaved {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.portal {
  display: grid;
  gap: var(--space-4);
}

.where {
  overflow-wrap: anywhere;
}
</style>
