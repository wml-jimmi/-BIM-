<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import UiIcon from './UiIcon.vue';

defineProps<{ title: string; note: string; icon?: string; to?: RouteLocationRaw }>();
</script>

<template>
  <component :is="to ? 'RouterLink' : 'div'" v-bind="to ? { to } : {}" class="system-flow-step">
    <span v-if="icon" class="flow-step-icon"><UiIcon :name="icon" :size="17" /></span>
    <span class="flow-step-copy"><strong>{{ title }}</strong><small>{{ note }}</small></span>
    <UiIcon v-if="to" class="flow-step-link" name="upRight" :size="12" />
  </component>
</template>

<style scoped>
.system-flow-step { display: flex; align-items: flex-start; position: relative; gap: 7px; width: 100%; padding: 8px 9px; border: 1px solid #dfe7f2; border-radius: 8px; background: #fff; color: #233654; }
a.system-flow-step:hover { background: #eef4ff; border-color: #a9bde5; }
.flow-step-icon { display: grid; place-items: center; flex: 0 0 27px; height: 27px; border-radius: 6px; background: #ebf1fb; color: #2e56aa; }
.flow-step-copy { display: grid; flex: 1; gap: 3px; min-width: 0; padding-right: 9px; }
.flow-step-copy strong { font-weight: 680; font-size: 13px; line-height: 1.3; }
.flow-step-copy small { color: var(--muted); font-size: 11.5px; line-height: 1.43; }
.flow-step-link { position: absolute; top: 8px; right: 6px; color: #3a5ea5; }
</style>
