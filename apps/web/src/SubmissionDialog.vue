<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import DocumentContext from './DocumentContext.vue';
import UiIcon from './UiIcon.vue';
import './document-ui.css';
const props = defineProps<{
  open: boolean; title: string; placement?: 'right'; closeLabel?: string; busy?: boolean; project?: string; area?: string; serial?: string | null; error?: string;
}>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let trigger: HTMLElement | undefined;
watch([() => props.open, dialog], ([open, element]) => {
  if (!element) return;
  if (open && !element.open) {
    trigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    element.showModal();
  } else if (!open && element.open) {
    element.close();
    trigger?.focus({ preventScroll: true });
  }
}, { flush: 'post' });
function dismiss() { if (!props.busy) emit('close'); }
onBeforeUnmount(() => dialog.value?.close());
</script>
<template>
  <dialog ref="dialog" class="submission-dialog" :class="{'submission-drawer': placement==='right'}" :aria-label="title" @cancel.prevent="dismiss">
    <div v-if="open" class="submission-frame">
      <header><h2>{{ title }}</h2><button type="button" class="icon-button" :aria-label="closeLabel ?? '关闭提交表'" :disabled="busy" autofocus @click="dismiss"><UiIcon name="close" :size="19" /></button></header>
      <div class="submission-body">
        <DocumentContext v-if="project" :project="project" :area="area" :serial="serial" draft />
        <p v-if="error" class="notice" role="alert">{{ error }}</p>
        <slot />
      </div>
      <footer v-if="$slots.footer" class="submission-footer"><slot name="footer" /></footer>
    </div>
  </dialog>
</template>
