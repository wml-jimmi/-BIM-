<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue';
import { read, write, type ProjectSummary, type RecordInput } from './api';
import RecordFields from './RecordFields.vue';
import UiIcon from './UiIcon.vue';
import RecordDialog from './RecordDialog.vue';
import { account } from './session';
import { workspaceScopeKey } from './design';
import './project-hub.css';

const projects = ref<ProjectSummary[]>([]);
const loading = ref(true);
const loadError = ref('');
const formOpen = ref(false);
const saving = ref(false);
const formError = ref('');
const saved = ref('');
const query = ref('');
const showDeleted = ref(false);
const currentScope = inject(workspaceScopeKey);
const pendingDelete = ref<ProjectSummary>();
const actionError = ref('');
const changing = ref(false);
const shown = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  return projects.value.filter(({ code, name }) => (code + ' ' + name).toLocaleLowerCase().includes(term));
});

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    projects.value = await read<ProjectSummary[]>(showDeleted.value ? 'projects/deleted' : 'projects');
  } catch (error) {
    loadError.value = (error as Error).message;
  } finally {
    loading.value = false;
  }
}

function openForm() {
  formError.value = '';
  saved.value = '';
  formOpen.value = true;
}

async function create(record: RecordInput) {
  if (saving.value) return;
  saving.value = true;
  formError.value = '';
  try {
    const result = await write<RecordInput>('projects', 'POST', record);
    projects.value = [...projects.value, { ...result, _count: { areas: 0, batches: 0 } }]
      .sort((a, b) => a.code.localeCompare(b.code));
    formOpen.value = false;
    saved.value = '项目已保存。';
  } catch (error) {
    formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}
async function selectView(deleted: boolean) {
  showDeleted.value = deleted;
  formOpen.value = false;
  await load();
}
async function changeDeletion(project: ProjectSummary, deleted: boolean) {
  if (changing.value) return;
  changing.value = true;
  actionError.value = '';
  saved.value = '';
  try {
    const path = 'projects/' + encodeURIComponent(project.code);
    await write(deleted ? path : path + '/restore', deleted ? 'DELETE' : 'PATCH', {});
    if (deleted) {
      for (const key of ['workspace-project', 'design-project']) {
        if (sessionStorage.getItem(key) === project.code) sessionStorage.removeItem(key);
      }
      if (currentScope?.value?.project === project.code) currentScope.value = undefined;
    }
    pendingDelete.value = undefined;
    saved.value = deleted ? '项目已移入回收站。' : '项目已恢复。';
    await load();
  } catch (cause) {
    actionError.value = (cause as Error).message;
  } finally {
    changing.value = false;
  }
}
onMounted(load);
</script>

<template>
  <main class="main">
    <div class="content">
      <div class="headline">
        <div><h1>项目与区域</h1><p class="page-description">管理交付项目，并从分区进入模型、设计任务与施工现场。</p></div>
        <div class="actions" v-if="account?.admin">
          <button class="button compact" :disabled="loading || changing" @click="selectView(!showDeleted)">{{ showDeleted ? '返回项目列表' : '回收站' }}</button>
          <button v-if="!showDeleted" class="button primary" :disabled="loading || Boolean(loadError)" @click="openForm">新建项目</button>
        </div>
      </div>
      <p v-if="actionError && !pendingDelete" class="notice" role="alert">{{ actionError }}</p>
      <p v-if="saved" class="saved" role="status">{{ saved }}</p>
      <section v-if="formOpen" class="panel">
        <div class="panel-heading"><h2>新建项目</h2></div>
        <RecordFields label="项目" :busy="saving" :error="formError" @save="create" @cancel="formOpen = false" />
      </section>
      <section class="panel">
                <div class="panel-heading"><h2>{{ showDeleted ? '已删除项目' : '项目列表' }}</h2><div class="actions"><input v-model="query" class="project-search" type="search" aria-label="搜索项目" placeholder="按项目名称或编码搜索"><span>{{ shown.length }} 个项目</span></div></div>
        <div v-if="loading" class="empty" role="status">正在读取项目…</div>
        <div v-else-if="loadError" class="notice" role="alert">{{ loadError }} <button @click="load">重试</button></div>
        <p v-else-if="!projects.length" class="empty">{{ showDeleted ? '回收站为空。' : '暂无项目，可从「新建项目」开始。' }}</p>
        <p v-else-if="!shown.length" class="empty">找不到匹配的项目。</p>
        <div v-else class="project-shelf">
          <article v-for="project in shown" :key="project.code" class="project-tile">
            <div class="project-tile-title"><div><h3>{{ project.name }}</h3><small>{{ project.code }}</small></div><UiIcon name="projects" /></div>
            <div class="project-statline"><span>{{ project._count.areas }} 个区域</span><span>{{ project._count.batches }} 条物料批次</span></div>
            <div v-if="showDeleted" class="actions">
              <button class="button compact" :disabled="changing" @click="changeDeletion(project, false)">恢复项目</button>
            </div>
            <div v-else class="actions">
              <RouterLink class="button primary compact" :to="{ name: 'project-areas', params: { code: project.code } }">进入项目<UiIcon name="arrow" :size="15" /></RouterLink>
              <RouterLink class="button compact" :to="{ path: '/workspace', query: { project: project.code } }">项目总览</RouterLink>
              <button v-if="account?.admin" class="button compact project-remove" type="button" :disabled="changing"
                @click="pendingDelete = project; actionError = ''">删除项目</button>
            </div>
          </article>
        </div>
      </section>
      <RecordDialog :open="Boolean(pendingDelete)" title="删除项目" @close="!changing && (pendingDelete = undefined)">
        <div v-if="pendingDelete" class="record-detail">
          <p>将「{{ pendingDelete.name }}」移入回收站。恢复项目即可重新访问其区域、模型和业务记录。</p>
          <p v-if="actionError" class="notice" role="alert">{{ actionError }}</p>
          <div class="actions">
            <button class="button compact" :disabled="changing" @click="pendingDelete = undefined">取消</button>
            <button class="button compact project-remove" :disabled="changing" @click="changeDeletion(pendingDelete, true)">{{ changing ? '处理中…' : '确认删除' }}</button>
          </div>
        </div>
      </RecordDialog>
    </div>
  </main>
</template>

<style scoped>
.project-remove { color: #a0303d; }
.project-remove:hover { border-color: #bf737a; background: #fff3f1; }
</style>
