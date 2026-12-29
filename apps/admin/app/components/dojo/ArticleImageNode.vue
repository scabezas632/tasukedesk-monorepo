<script setup lang="ts">
import { computed, ref } from 'vue';
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import type { RichTextSchemaOptions } from '../../utils/rich-text-extensions';
import ArticleImage from './ArticleImage.vue';

/** An image in the field where the text of an article is written: the one its readers see, with the same button when it moves (ADR-0179 §9). */
const props = defineProps(nodeViewProps);
const attachmentId = computed(() => String(props.node.attrs.attachmentId ?? ''));
const alt = computed(() => String(props.node.attrs.alt ?? ''));
const { imageSource, imageLabel } = props.extension.options as Pick<RichTextSchemaOptions, 'imageSource' | 'imageLabel'>;
/** The one that could not be shown: its words take its place, as for its readers. */
const broken = ref<string>();
</script>

<template>
  <NodeViewWrapper as="span">
    <span
      v-if="broken === attachmentId"
      class="rich__image-label"
    >{{ imageLabel(alt) }}</span>
    <ArticleImage
      v-else
      :key="attachmentId"
      class="rich__image"
      :src="imageSource(attachmentId) ?? ''"
      :alt="alt"
      :data-attachment-id="attachmentId"
      @error="broken = attachmentId"
    />
  </NodeViewWrapper>
</template>
