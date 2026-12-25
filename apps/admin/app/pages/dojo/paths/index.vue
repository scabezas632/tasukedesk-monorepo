<script setup lang="ts">
import { computed } from 'vue';
import type { LearningPathList, LearningPathListItem } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import PathList from '../../../components/dojo/LearningPathList.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import { articleAccessAllows } from '../../../utils/article-access';
import { EVERY_PATH } from '../../../utils/learning-paths';
import type { LearningPathFilters } from '../../../utils/learning-paths';
import { problemCode } from '../../../utils/problem';

/** ADR-0170 §5, §9: the learning paths of the product in use, for whoever publishes in it. Nobody else is read them. */
const { t } = useI18n();
useHead({ title: () => t('dojo.paths.title') });

const api = useApi();
const router = useRouter();
const { me } = useWorkspace();
const { catalog, product, productId } = useDojo();
const publishes = computed(() => articleAccessAllows(product.value?.access, 'EDITOR'));
const paths = useAsyncData(
  () => `dojo-paths-${productId.value ?? ''}-${publishes.value}`,
  async (): Promise<LearningPathListItem[] | null> =>
    productId.value === undefined || !publishes.value ? null : (await api<LearningPathList>('/api/knowledge/learning-paths', { query: { productId: productId.value } })).items,
  { watch: [productId, publishes] },
);

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? paths.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!publishes.value) return 'forbidden';
  return paths.data.value === undefined || paths.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), paths.refresh()]);

/** Kept while the agent goes into a path and back. */
const filters = useState<LearningPathFilters>('dojo-path-filters', () => EVERY_PATH);
</script>

<template>
  <ConfigPage
    :title="t('dojo.paths.title')"
    :description="t('dojo.paths.description')"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    :forbidden="{ title: t('dojo.paths.forbidden.title'), text: t('dojo.paths.forbidden.text', { product: product?.name ?? '' }) }"
    @retry="retry"
  >
    <ConfigPageAction>
      <UiButton
        data-part="path-add"
        @click="router.push('/dojo/paths/new')"
      >
        {{ t('dojo.paths.add') }}
      </UiButton>
    </ConfigPageAction>
    <PathList
      v-model:filters="filters"
      :paths="paths.data.value ?? []"
      :product-name="product?.name ?? ''"
    />
  </ConfigPage>
</template>
