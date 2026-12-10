<script setup lang="ts">
defineProps<{ label: string; files: File[]; disabled?: boolean }>();
const emit = defineEmits<{change: [files: File[]]}>();
function choose(event: Event) {
  const input = event.target as HTMLInputElement;
  emit('change', Array.from(input.files ?? []));
}
</script>

<template>
  <label class="design-files">
    {{ label }}
    <input type="file" multiple accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp" :disabled="disabled" @change="choose">
    <span v-if="files.length">{{ files.map(file=>file.name).join('、') }}</span>
  </label>
</template>

<style scoped>
.design-files { display:grid; gap:5px; font-weight:600; }
.design-files span { font-weight:400; color:var(--muted); overflow-wrap:anywhere; }
</style>
