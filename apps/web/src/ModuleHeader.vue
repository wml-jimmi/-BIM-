<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { guides, operationHelp, phaseOf, phases } from './project-guide';
import { showPage } from './session';
import ProcessMap from './ProcessMap.vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{
  module: string; title: string; description?: string; project?: string; area?: string; submit?: boolean;
}>();
const route = useRoute();
const flowOpen = ref(false);
const onFlowPage = computed(() => route.params.pageKey === 'flow');
const moduleVisible = computed(() => ['bim','foundation'].includes(props.module) && showPage(props.module,'records',scope.value.project,scope.value.area));
const flowVisible = computed(() => moduleVisible.value && (onFlowPage.value || flowOpen.value));
const phase = computed(() => phases[phaseOf(props.module)]?.title);
const summary = computed(() => props.description ?? guides[props.module]?.role);
const scope = computed(() => ({
  project: props.project || (typeof route.query.project === 'string' ? route.query.project : undefined),
  area: props.area || (typeof route.query.area === 'string' ? route.query.area : undefined),
}));
const help = computed(() => {
  const page = props.module === 'construction' && route.params.pageKey === 'issues' && props.submit ? 'issue-submit' : route.params.pageKey;
  return operationHelp[props.module + '/' + page];
});
const isTable = computed(() => ['', 'records', 'intake', undefined].includes(route.params.pageKey as string | undefined)
  || (props.module === 'bim' && ['models','overview'].includes(String(route.params.pageKey))));
function target(page = '') {
  return { name: 'module', params: { moduleKey: props.module, pageKey: page }, query: scope.value };
}
</script>

<template>
  <section class="module-header" aria-label="模块标题和导航">
    <header class="module-header-bar">
      <div class="module-header-copy">
        <span class="module-header-icon"><UiIcon :name="module" :size="18" /></span>
        <div>
          <div class="module-header-title"><h1>{{ title }}</h1><span v-if="phase" class="module-stage">{{ phase }}</span></div>
          <p v-if="summary">{{ summary }}</p>
        </div>
      </div>
      <div class="module-header-actions">
        <RouterLink v-if="moduleVisible && !isTable" class="button compact" :to="target()">{{ module === 'bim' ? '模型台账' : '数据表' }}</RouterLink>
        <button v-if="moduleVisible && !onFlowPage" class="button compact module-flow-toggle" type="button"
          :aria-expanded="flowOpen" :aria-controls="'module-flow-' + module" @click="flowOpen = !flowOpen">
          <UiIcon name="workflow" :size="15" />流程图 <UiIcon :name="flowOpen ? 'down' : 'chevron'" :size="13" />
        </button>
        <RouterLink v-if="module !== 'bim' && module !== 'materials' && moduleVisible && route.params.pageKey !== 'overview'" class="button compact" :to="target('overview')">统计</RouterLink>
        <RouterLink v-if="module==='materials' && route.params.pageKey && route.params.pageKey!=='overview' && showPage('materials','overview',scope.project,scope.area)"
          class="button compact" :to="target('overview')">物料总览</RouterLink>
        <slot />
      </div>
    </header>
    <div v-if="moduleVisible" :id="'module-flow-' + module" v-show="flowVisible" class="module-flow-content">
      <ProcessMap v-if="flowVisible" :module="module" :scope="scope" />
      <RouterLink v-if="flowVisible && !onFlowPage && phase" class="module-flow-guide" :to="target('flow')">查看项目阶段与操作说明 <UiIcon name="arrow" :size="14" /></RouterLink>
    </div>
    <details v-if="help && moduleVisible" class="module-usage">
      <summary>操作说明</summary>
      <p>{{ help }}</p>
    </details>
  </section>
</template>

<style scoped>
.module-header { min-width: 0; margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--cream-line); border-radius: 10px; background: #fffdf8; }
.module-header-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 7px 16px; }
.module-header-copy { display: flex; align-items: start; gap: 9px; flex: 1 1 380px; min-width: 0; }
.module-header-icon { display: grid; place-items: center; flex: 0 0 34px; height: 34px; border-radius: 8px; background: var(--cream); color: var(--blue); }
.module-header-title { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 9px; }
.module-header-title h1 { font-size: 21px; line-height: 1.25; }
.module-stage { padding: 1px 6px; border: 1px solid var(--cream-line); border-radius: 5px; color: var(--muted); font-size: 11px; white-space: nowrap; }
.module-header-copy p { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
.module-header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.module-header-actions :deep(.button) { min-height: 32px; }
.module-flow-toggle[aria-expanded="true"] { color: var(--blue); border-color: #bcc9e8; background: var(--blue-soft); }
.module-flow-content { margin-top: 8px; }
.module-flow-content :deep(.process-map) { margin-bottom: 0; box-shadow: none; }
.module-flow-guide { display: inline-flex; align-items: center; gap: 6px; padding: 6px 0 0; color: var(--blue); font-size: 12px; }
.module-flow-guide:hover { text-decoration: underline; }
.module-usage { margin-top: 5px; padding-left: 43px; }
.module-usage summary { color: var(--blue); font-size: 12px; }
.module-usage p { color: var(--muted); margin-top: 3px; font-size: 12px; }
@media (max-width: 620px) {
  .module-header { padding: 8px 9px; }
  .module-header-title h1 { font-size: 18px; }
  .module-header-actions { padding-left: 43px; }
}
</style>
