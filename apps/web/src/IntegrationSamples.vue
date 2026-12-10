<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { read, type Integration, type IntegrationPreview, type ProjectSummary } from './api';
import ModuleHeader from './ModuleHeader.vue';
const route = useRoute();
const projects = ref<ProjectSummary[]>([]);
const integrations = ref<Integration[]>([]);
const project = ref('');
const result = ref<IntegrationPreview>();
const error = ref('');
const busy = ref(false);
let request: AbortController | undefined;
function reset() { request?.abort(); result.value=undefined; busy.value=false; error.value=''; }
async function open(kind: string) {
  reset();
  const controller = new AbortController();
  request = controller;
  busy.value = true;
  try {
    const item = await read<IntegrationPreview>('integrations/'+encodeURIComponent(kind)+'/preview/'+encodeURIComponent(project.value), controller.signal);
    if (!controller.signal.aborted) result.value = item;
  } catch (problem) { if (!controller.signal.aborted) error.value = (problem as Error).message; }
  finally { if (!controller.signal.aborted) busy.value = false; }
}
onMounted(async () => {
  try {
    [projects.value, integrations.value] = await Promise.all([read<ProjectSummary[]>('projects'),read<Integration[]>('integrations')]);
    project.value = projects.value.find(item=>item.code===route.query.project)?.code ?? projects.value[0]?.code ?? '';
  } catch (problem) { error.value = (problem as Error).message; }
});
onUnmounted(reset);
</script>
<template>
  <main class="main"><div class="content">
    <ModuleHeader module="system" title="外部接口样例" description="选择项目并查看当前配置的接口样例。" :project="project" area="" />
    <section class="panel"><div class="panel-heading">
      <label>项目 <select v-model="project" @change="reset">
        <option v-for="item in projects" :key="item.code" :value="item.code">{{ item.name }}</option>
      </select></label>
    </div><div class="actions integration-samples">
      <button v-for="item in integrations" :key="item.kind" class="button compact" :disabled="!project" @click="open(item.kind)">{{ item.title }}</button>
    </div>
      <p v-if="busy" class="empty" role="status">正在读取样例…</p>
      <p v-if="error" class="notice" role="alert">{{ error }}</p>
      <pre v-if="result" class="integration-samples">{{ JSON.stringify(result.sample,null,2) }}</pre>
    </section>
  </div></main>
</template>
<style scoped>
.integration-samples { padding:10px 14px; }
pre.integration-samples { margin:0; overflow:auto; background:#f7f9fd; }
</style>
