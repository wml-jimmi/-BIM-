<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import ProjectPhases from './ProjectPhases.vue';
import { permitted } from './session';
import { reflectWorkspaceScope } from './design';
import { read, write, type Project, type RecordInput } from './api';
import RecordFields from './RecordFields.vue';
import UiIcon from './UiIcon.vue';
import './project-hub.css';

const props = defineProps<{ code: string }>();
const route = useRoute();
const selectedArea = computed(() => typeof route.query.area === 'string' ? route.query.area : undefined);
const resource = 'projects/' + encodeURIComponent(props.code);
const project = ref<Project>();
reflectWorkspaceScope(() => {
  const record = project.value;
  if (!record) return;
  const area = record.areas.find(({ code }) => code === selectedArea.value);
  return { project: record.code, projectName: record.name, area: area?.code, areaName: area?.name };
});
const loading = ref(true);
const loadError = ref('');
const form = ref<{ kind: 'area' | 'project'; existing?: RecordInput }>();
const formError = ref('');
const saving = ref(false);
const saved = ref('');
const search = ref('');
const areas = computed(() => {
  const token = search.value.trim().toLowerCase();
  return project.value?.areas.filter(({ code, name, building, facade }) => [name, code, building, facade].join(' ').toLowerCase().includes(token)) ?? [];
});
function scoped(path: string, area: string, extra: Record<string, string> = {}) {
  return { path, query: { project: props.code, area, ...extra } };
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    project.value = await read<Project>(resource);
  } catch (error) {
    loadError.value = (error as Error).message;
  } finally {
    loading.value = false;
  }
}

function open(kind: 'area' | 'project', existing?: RecordInput) {
  if (saving.value) return;
  formError.value = '';
  saved.value = '';
  form.value = { kind, existing };
}

async function save(record: RecordInput) {
  const active = form.value;
  const data = project.value;
  if (saving.value || !active || !data) return;
  saving.value = true;
  formError.value = '';
  try {
    if (active.kind === 'project') {
      const result = await write<RecordInput>(resource, 'PATCH', { name: record.name });
      data.name = result.name;
      saved.value = '项目名称已更新。';
    } else if (active.existing) {
      const result = await write<RecordInput>(resource + '/areas/' + encodeURIComponent(active.existing.code), 'PATCH', { name: record.name, building: record.building, facade: record.facade });
      data.areas = data.areas.map((area) => area.code === result.code ? { ...area, ...result } : area);
      saved.value = '区域名称已更新。';
    } else {
      const result = await write<RecordInput>(resource + '/areas', 'POST', record);
      data.areas = [...data.areas, { ...result, deliverables: [] }].sort((a, b) => a.code.localeCompare(b.code));
      saved.value = '区域已保存。';
    }
    form.value = undefined;
  } catch (error) {
    formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>

<template>
  <main class="main">
    <div class="content">
      <div v-if="loading" class="notice" role="status">正在读取项目区域…</div>
      <div v-else-if="loadError" class="notice" role="alert">{{ loadError }} <button @click="load">重试</button></div>
      <template v-else-if="project">
        <div class="headline">
          <div><h1>{{ project.name }}</h1><p class="project-code">{{ project.code }} · {{ project.areas.length }} 个区域</p></div>
          <div v-if="permitted('project.manage',code)" class="actions">
            <button class="button" :disabled="saving" @click="open('project', project)">编辑项目</button>
            <button class="button primary" :disabled="saving" @click="open('area')">新增区域</button>
          </div>
        </div>
        <p v-if="saved" class="saved" role="status">{{ saved }}</p>
        <section v-if="form" class="panel">
          <div class="panel-heading"><h2>{{ form.kind === 'project' ? '编辑项目名称' : form.existing ? '编辑区域名称' : '新增区域' }}</h2></div>
          <RecordFields :key="form.kind + (form.existing?.code ?? '-new')" :label="form.kind === 'area' ? '区域' : '项目'"
            :code="form.existing?.code" :name="form.existing?.name" :building="form.existing?.building" :facade="form.existing?.facade" :editing="Boolean(form.existing)" :busy="saving" :error="formError"
            @save="save" @cancel="form = undefined" />
        </section>
        <ProjectPhases module="projects" :project="code" :area="selectedArea" />
        <div id="area-workspace" class="area-workspace">
          <section class="panel">
            <div class="panel-heading"><h2>区域工作区</h2><input v-model="search" class="project-search" type="search" aria-label="搜索区域" placeholder="按名称或编码搜索"></div>
            <p v-if="!project.areas.length" class="empty">暂无区域，点击「新增区域」创建。</p>
            <p v-else-if="!areas.length" class="empty">找不到匹配的区域。</p>
            <div v-else class="area-list">
              <article v-for="area in areas" :key="area.code" class="area-tile" :class="{ 'guided-area-current': selectedArea === area.code }">
                <div class="area-tile-title">
                  <div><h3>{{ area.name }}</h3><small>{{ [area.building,area.facade,area.code].filter(Boolean).join(' · ') }}</small></div>
                  <button v-if="permitted('project.manage',code,area.code)" class="button compact" :disabled="saving" @click="open('area', area)">编辑名称</button>
                </div>
                <div class="project-statline">
                  <span>{{ area._count?.models ?? 0 }} 个可用模型版本</span><span>{{ area._count?.tasks ?? 0 }} 个设计任务</span>
                  <span>{{ area.deliverables.filter(({ status }) => status === 'PUBLISHED').length }} 个已发布成果</span>
                  <span v-if="area._count?.rvtImports">{{ area._count.rvtImports }} 条 RVT 接收记录</span>
                </div>
                <div class="actions">
                  <RouterLink class="button primary compact" :to="scoped(area._count?.models ? '/modules/workflow' : '/modules/bim', area.code)">{{ area._count?.models ? '查看本区域下一步' : '进入 BIM 准备模型' }}</RouterLink>
                  <RouterLink v-if="area._count?.models" class="button compact" :to="scoped('/modules/bim', area.code)">查看本区域模型</RouterLink>
                </div>
              </article>
            </div>
          </section>
          <aside class="panel area-next">
            <h2>先确定工作区域</h2>
            <p class="guide-area-help">填写区域编码和名称。后续上传模型、提交成果及处理现场问题时，都沿用这个区域。</p>
            <ol>
              <li><UiIcon name="bim" :size="19" /><div><strong>导入模型</strong><p>模型版本归入该区域，建筑、结构和机电可以分别接收。</p></div></li>
              <li><UiIcon name="workflow" :size="19" /><div><strong>任务与成果发布</strong><p>区域内的任务引用该区域模型，经送审后冻结使用版本。</p></div></li>
              <li><UiIcon name="construction" :size="19" /><div><strong>发布后协作</strong><p>施工、采购和物料可同时使用同一成果版本。</p></div></li>
            </ol>
            <div class="actions"><RouterLink class="button compact" :to="{ path: '/workspace', query: { project: code } }">返回此项目总览</RouterLink></div>
          </aside>
        </div>
      </template>
    </div>
  </main>
</template>
