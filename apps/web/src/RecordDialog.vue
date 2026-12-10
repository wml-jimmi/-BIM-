<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{ open: boolean; title: string }>();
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
onBeforeUnmount(() => dialog.value?.close());
</script>

<template>
  <dialog ref="dialog" class="record-dialog" :aria-label="title" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="record-dialog-content">
      <header><h2>{{ title }}</h2><button type="button" class="icon-button" aria-label="关闭详情" autofocus @click="emit('close')"><UiIcon name="close" :size="18" /></button></header>
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
.record-dialog { inset: 0 0 0 auto; margin: 0 0 0 auto; width: min(610px, 100%); height: 100dvh; max-height: none; max-width: none; border: 0; padding: 0; color: var(--text); background: var(--surface); box-shadow: -12px 0 42px #09185529; }
.record-dialog::backdrop { background: #101b48aa; }
.record-dialog-content { min-height: 100%; }
.record-dialog header { position: sticky; top: 0; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 22px; border-bottom: 1px solid var(--line); background: #fffdf9; z-index: 1; }
.record-dialog h2 { margin: 0; overflow-wrap: anywhere; }
</style>
