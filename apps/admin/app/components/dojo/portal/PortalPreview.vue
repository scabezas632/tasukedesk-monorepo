<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import type { PreviewGroupAcademyPortalRequest } from '@tasuke/sdk';
import { useMediaQuery } from '../../../composables/useMediaQuery';
import ConfigCard from '../../config/ConfigCard.vue';
import UiButton from '../../ui/UiButton.vue';
import UiNotice from '../../ui/UiNotice.vue';
import SegmentChoice from '../SegmentChoice.vue';

/**
 * ADR-0176 §3, «Una vista previa»: the welcome with what is being written, drawn by the API as a visitor will see it, on a computer or a phone, scaled to its card. It is asked for once the
 * writing stops; the last one stays while the next is on its way or fails. The frame runs no script and takes no focus or press: it is a picture.
 */
const props = defineProps<{ request: PreviewGroupAcademyPortalRequest; draw: (request: PreviewGroupAcademyPortalRequest) => Promise<string>; lookTo?: string | undefined; ofGroup?: boolean }>();
const { t } = useI18n();

const WAIT_MS = 400;
const html = ref<string>();
const failed = ref(false);
let asked = 0;
let waiting: ReturnType<typeof setTimeout> | undefined;
async function drawNow(): Promise<void> {
  clearTimeout(waiting);
  const mine = (asked += 1);
  try {
    const drawn = await props.draw(props.request);
    if (mine !== asked) return;
    html.value = drawn;
    failed.value = false;
  } catch {
    if (mine === asked) failed.value = true;
  }
}
// By what it says: the same words typed again, or a draft read again, ask for nothing.
watch(
  () => JSON.stringify(props.request),
  () => {
    clearTimeout(waiting);
    waiting = setTimeout(() => void drawNow(), WAIT_MS);
  },
);
onMounted(() => void drawNow());

const SCREENS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 780 } } as const;
const narrow = useMediaQuery('(max-width: 47.99rem)');
const chosen = ref<keyof typeof SCREENS>();
const device = computed(() => chosen.value ?? (narrow.value ? 'phone' : 'desktop'));
const devices = computed(() => (['desktop', 'phone'] as const).map((value) => ({ value, label: t(`dojo.portal.preview.${value}`) })));

/** A page longer than the screen is shown whole. */
const frame = useTemplateRef<HTMLIFrameElement>('frame');
const height = ref<number>(SCREENS.desktop.height);
async function fit(): Promise<void> {
  height.value = SCREENS[device.value].height;
  await nextTick();
  height.value = Math.max(height.value, frame.value?.contentDocument?.documentElement?.scrollHeight ?? 0);
}
watch(device, fit, { immediate: true });

const stage = useTemplateRef<HTMLElement>('stage');
const room = ref(0);
let watching: ResizeObserver | undefined;
onMounted(() => {
  if (stage.value === null || typeof ResizeObserver === 'undefined') return;
  watching = new ResizeObserver(([entry]) => void (room.value = entry?.contentRect.width ?? 0));
  watching.observe(stage.value);
});
onBeforeUnmount(() => {
  asked += 1;
  clearTimeout(waiting);
  watching?.disconnect();
});
/** Never larger than it is; a phone in a wide card keeps a phone's size. */
const scale = computed(() => (room.value === 0 ? 1 : Math.min(1, room.value / SCREENS[device.value].width)));
const sheet = computed(() => ({ width: `${SCREENS[device.value].width * scale.value}px`, height: `${height.value * scale.value}px` }));
const page = computed(() => ({ width: `${SCREENS[device.value].width}px`, height: `${height.value}px`, transform: `scale(${scale.value})` }));
</script>

<template>
  <ConfigCard
    :title="t('dojo.portal.preview.title')"
    :purpose="t('dojo.portal.preview.purpose')"
  >
    <SegmentChoice
      class="device"
      :model-value="device"
      :label="t('dojo.portal.preview.device')"
      :options="devices"
      @update:model-value="chosen = $event"
    />
    <UiNotice
      v-if="failed"
      tone="warning"
      data-part="portal-preview-failed"
    >
      {{ t('dojo.portal.preview.failed') }}
      <template #actions>
        <UiButton
          variant="secondary"
          @click="drawNow"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <div class="ground">
      <div
        ref="stage"
        class="stage"
        role="img"
        :aria-label="t('dojo.portal.preview.summary', { device: t(`dojo.portal.preview.${device}`) })"
      >
        <div
          class="sheet"
          :style="sheet"
          inert
        >
          <iframe
            ref="frame"
            class="page"
            sandbox="allow-same-origin"
            tabindex="-1"
            title=""
            :srcdoc="html"
            :style="page"
            @load="fit"
          />
        </div>
      </div>
    </div>
    <p class="cfg-muted look">
      {{ t(ofGroup ? 'dojo.portal.preview.lookOfGroup' : 'dojo.portal.preview.look') }}
      <NuxtLink
        v-if="lookTo"
        :to="lookTo"
        data-part="portal-look"
      >
        {{ t('dojo.portal.preview.changeLook') }}
      </NuxtLink>
    </p>
  </ConfigCard>
</template>

<style scoped>
.device {
  justify-self: start;
}

/* The page on a tinted ground, which keeps a white one apart from the card in both themes. */
.ground {
  padding: var(--space-4);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

/* The width of the picture never widens the card: it is the card that measures the picture. */
.stage {
  contain: inline-size;
}

.sheet {
  margin-inline: auto;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.page {
  display: block;
  border: 0;
  transform-origin: 0 0;
}

.look {
  font-size: var(--text-sm);
}

@media (max-width: 47.99rem) {
  .ground {
    padding: var(--space-2);
  }
}
</style>
