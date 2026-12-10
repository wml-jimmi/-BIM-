<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, upload } from './api';
import { useDesignScope, type DesignModel } from './design';
import DesignScopeBar from './DesignScopeBar.vue';
import ModuleHeader from './ModuleHeader.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import DocumentContext from './DocumentContext.vue';
import { permitted } from './session';
import RvtIntake from './RvtIntake.vue';
import RhinoIntake from './RhinoIntake.vue';
import UiIcon from './UiIcon.vue';
import './bim-delivery.css';
import './design.css';

const props = defineProps<{ pageKey: string }>();
const route = useRoute();
const router = useRouter();
const dedicated = computed(() => route.query.mode === 'submit');
const jobId = computed(() => typeof route.query.job === 'string' ? route.query.job : undefined);
const changingModel = ref(false);
const RhinoViewer = defineAsyncComponent(() => import('./RhinoViewer.vue'));
const rhinoId = computed(() => typeof route.query.rhino === 'string' ? route.query.rhino : '');
const IfcModelPanel = defineAsyncComponent(() => import('./IfcModelPanel.vue'));
const links = [
  ['models', '项目模型库'], ['convert', '导入与转换'], ['viewer', '三维模型浏览'], ['versions', '模型版本管理'], ['components', '构件关联'], ['export', '模型数据输出'],
];
const heading = computed(() => links.find(([key]) => key === props.pageKey)?.[1] ?? links[0][1]);
const { projects, areas, project, area, isScopeLoading, scopeError, modelsPath, changeProject, changeArea, loadScope } = useDesignScope();
const models = ref<DesignModel[]>([]);
const selected = ref('');
const partCode = ref('');
const loading = ref(false);
const error = ref('');
const formOpen = ref(dedicated.value && props.pageKey === 'convert');
const canImport = computed(() => permitted('bim.write',project.value,area.value,'bim/convert',true));
const canMap = computed(() => permitted('bim.write',project.value,area.value,'bim/components',true));
const canRebuild = computed(() => permitted('bim.write',project.value,area.value,'bim/viewer',true));
function closeImport() {
  formOpen.value = false; file.value = undefined; formError.value = '';
  if (dedicated.value) void router.replace({ query: { ...route.query, mode: undefined } });
}
const modelCode = ref('');
const modelName = ref('');
const version = ref(1);
const file = ref<File>();
const saving = ref(false);
const sampleLoading = ref(false);
const saved = ref('');
const formError = ref('');
const previewPanel = ref<HTMLElement>();
const compactPicker = computed(() => ['viewer', 'components', 'export'].includes(props.pageKey));
const format = ref(route.query.format === 'rvt' || jobId.value ? 'rvt' : route.query.format === 'rhino' ? 'rhino' : 'ifc');
const term = ref('');
const exportBusy = ref(false);
const descriptions: Record<string, string> = {
  models: '查找当前区域可使用的模型，进入三维或查看版本。',
  convert: '导入 IFC、接收 RVT 转换，或提交 Rhino 幕墙施工详模。',
  viewer: '选定模型版本，按楼层浏览、剖切和定位构件。',
  versions: '按模型编码查看历次版本及来源，并打开对应版本对比。',
  components: '把模型构件关联到基础库材料和规范，再进行试算。',
  export: '下载所选模型的构件清单与已确认算量。',
};
const visibleModels = computed(() => {
  const needle = term.value.trim().toLowerCase();
  return models.value.filter((entry) => [entry.serialNo, entry.modelCode, entry.name, entry.rvtImport?.discipline, entry.rvtImport?.phase]
    .some((value) => value?.toLowerCase().includes(needle)));
});
const versionGroups = computed(() => {
  const groups = new Map<string, DesignModel[]>();
  for (const entry of visibleModels.value) groups.set(entry.modelCode, [...(groups.get(entry.modelCode) ?? []), entry]);
  return [...groups];
});
const rhinoPath = computed(() => modelsPath.value.replace(/\/models$/, '/rhino-models'));
const canRhino = computed(() => ['bim/models','bim/convert','bim/viewer'].some(page => permitted('bim.read',project.value,area.value,page)));
const intakePath = computed(() => modelsPath.value.replace(/\/models$/, '/rvt-imports'));
const destination = (page: string, id?: string) => ({
  path: '/modules/bim/' + page, query: { project: project.value, area: area.value, model: id },
});
function sourceUrl(entry: DesignModel) { return '/api/v1/' + modelsPath.value + '/' + entry.id + '/source'; }
function downloadData(name: string, data: object) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportComponents() {
  if (!active.value) return;
  const { modelCode, name, version, components } = active.value;
  downloadData(modelCode + '-V' + version + '-components.json', { project: project.value, area: area.value, modelCode, name, version, components });
}
async function exportQuantity() {
  const model = active.value;
  const path = modelsPath.value;
  if (!model || exportBusy.value) return;
  exportBusy.value = true;
  formError.value = '';
  try {
    const { confirmed } = await read<{ confirmed: object | null }>(path + '/' + model.id + '/takeoff');
    if (!confirmed) { formError.value = '当前版本暂无已确认的试算。请先在构件关联工作台确认。'; return; }
    downloadData(model.modelCode + '-V' + model.version + '-takeoff.json', confirmed);
  } catch (error) { formError.value = (error as Error).message; }
  finally { exportBusy.value = false; }
}

const active = computed(() => models.value.find((item) => item.id === selected.value));
const isIfc = computed(() => /\.ifc(?:zip)?$/i.test(active.value?.sourceName ?? ''));
const part = computed(() => active.value?.components.find((value) => value.code === partCode.value));
const grid = computed(() => (active.value?.components ?? []).map((value, index) => ({
  ...value, row: value.previewRow ?? Math.floor(index / 4) + 1, column: value.previewColumn ?? index % 4 + 1,
})));
const columnCount = computed(() => Math.max(1, ...grid.value.map((value) => value.column)));

watch(loading, (pending) => {
  if (!pending && route.query.model === selected.value) previewPanel.value?.scrollIntoView({ block: 'start' });
}, { flush: 'post' });

watch(modelsPath, async (path, _, clean) => {
  const request = new AbortController();
  clean(() => request.abort());
  models.value = [];
  selected.value = '';
  partCode.value = '';
  error.value = '';
  saved.value = '';
  loading.value = Boolean(path);
  if (!path) return;
  try {
    const result = await read<DesignModel[]>(path, request.signal);
    if (request.signal.aborted) return;
    models.value = result;
    selected.value = models.value.find(({ id }) => id === route.query.model)?.id ?? models.value[0]?.id ?? '';
  } catch (reason) {
    if (!request.signal.aborted) error.value = (reason as Error).message;
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}, { immediate: true });

watch(() => route.query.model, id => {
  if (typeof id === 'string' && models.value.some(item => item.id === id)) selected.value = id;
});
watch(selected, () => { partCode.value = active.value?.components.find(({ code }) => code === route.query.part)?.code ?? active.value?.components[0]?.code ?? ''; });
watch(modelsPath, () => { formError.value = ''; file.value = undefined; });

async function openVersion(id: string) {
  selected.value = id;
  await nextTick();
  previewPanel.value?.scrollIntoView({ block: 'start' });
}

async function applySample(revision: number) {
  sampleLoading.value = true;
  formError.value = '';
  try {
    const name = 'south-v' + revision + '.json';
    const response = await fetch('/stage2/' + name);
    if (!response.ok) throw new Error('无法加载演示文件。');
    file.value = new File([await response.blob()], name, { type: 'application/json' });
    modelCode.value ||= 'MQ-DEMO';
    modelName.value ||= '幕墙立面样例';
    version.value = revision;
  } catch (reason) {
    formError.value = (reason as Error).message;
  } finally {
    sampleLoading.value = false;
  }
}

async function applyIfcSample() {
  sampleLoading.value = true;
  formError.value = '';
  try {
    const response = await fetch('/ifc-demo/curtain-takeoff.ifc');
    if (!response.ok) throw new Error('无法加载 IFC 样例。');
    file.value = new File([await response.blob()], 'curtain-takeoff.ifc');
    modelCode.value ||= 'IFC-SOUTH';
    modelName.value ||= '南立面 IFC 样例';
    version.value = 1;
  } catch (reason) {
    formError.value = (reason as Error).message;
  } finally {
    sampleLoading.value = false;
  }
}

async function importFile() {
  if (saving.value || sampleLoading.value || !modelsPath.value) return;
  formError.value = '';
  saved.value = '';
  if (!file.value) { formError.value = '请选择文件或使用本地样例。'; return; }
  const data = new FormData();
  data.set('code', modelCode.value);
  data.set('name', modelName.value);
  data.set('version', String(version.value));
  data.set('file', file.value);
  saving.value = true;
  try {
    const result = await upload<DesignModel>(modelsPath.value, data);
    models.value = [...models.value, result].sort((a, b) => a.modelCode.localeCompare(b.modelCode) || b.version - a.version);
    selected.value = result.id;
    closeImport();
    saved.value = (result.serialNo ? result.serialNo + ' · ' : '') + '模型 V' + result.version + ' 已导入，可以预览和送审。';
    if (result.sourceName?.toLowerCase().match(/\.ifc(?:zip)?$/)) {
      await nextTick();
      previewPanel.value?.scrollIntoView({ block: 'start' });
    }
  } catch (reason) {
    formError.value = (reason as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <main class="main">
    <div class="content">
      <ModuleHeader module="bim" :title="jobId ? 'RVT 接收与转换详情' : heading" :description="descriptions[pageKey]" :project="project" :area="area" :submit="pageKey === 'convert' && !jobId">
        <RouterLink v-if="pageKey === 'models' && canImport" class="button primary compact" :to="{path:'/modules/bim/convert',query:{project,area,mode:'submit'}}"><UiIcon name="bim" :size="17" />导入模型</RouterLink>
        <RouterLink v-else-if="!dedicated" class="button compact" :to="destination('models')"><UiIcon name="projects" :size="16" />项目模型库</RouterLink>
      </ModuleHeader>
      <DesignScopeBar toolbar :projects="projects" :areas="areas" :project="project" :area="area" :busy="saving || sampleLoading || isScopeLoading" @project="changeProject" @area="changeArea">
        <button v-if="compactPicker && models.length > 1 && !rhinoId" type="button" class="button compact" :aria-expanded="changingModel" @click="changingModel = !changingModel">{{ changingModel ? '收起模型选择' : '更换模型' }}</button>
        <label v-if="compactPicker && changingModel && models.length">查看模型版本
          <select v-model="selected" :disabled="loading || saving || exportBusy" @change="formError = ''; changingModel = false">
            <option v-for="entry in models" :key="entry.id" :value="entry.id">{{ entry.name }} · V{{ entry.version }}（{{ entry.modelCode }}）</option>
          </select>
        </label>
      </DesignScopeBar>
      <div v-if="scopeError" class="notice" role="alert">{{ scopeError }} <button @click="loadScope">重试</button></div>
      <div v-else-if="isScopeLoading" class="notice" role="status">正在读取项目与区域…</div>
      <p v-else-if="!modelsPath" class="notice">先为项目创建区域，再导入模型。 <RouterLink class="button" to="/projects">前往项目与区域</RouterLink></p>
      <template v-else>
        <template v-if="pageKey === 'convert'">
          <div v-if="!jobId" class="bim-format" role="group" aria-label="导入格式">
            <button class="button compact" :aria-pressed="format === 'ifc'" type="button" @click="format = 'ifc'">IFC / IFCZIP / JSON</button>
            <button class="button compact" :aria-pressed="format === 'rvt'" type="button" @click="format = 'rvt'">RVT 接收记录</button>
            <button v-if="canRhino" class="button compact" :aria-pressed="format === 'rhino'" type="button" @click="format = 'rhino'">Rhino 3DM 施工详模</button>
          </div>
          <RvtIntake v-if="format === 'rvt'" :resource="intakePath" :project="project" :area="area" :submission-only="dedicated" :job-id="jobId" />
          <RhinoIntake v-else-if="format === 'rhino'" :key="rhinoPath" :resource="rhinoPath" :project="project" :area="area" :may-import="canImport" intake />
          <template v-else>
            <section class="panel">
              <div class="panel-heading"><h2>已导入模型</h2><button v-if="canImport" class="button primary compact" @click="formOpen = true">导入 IFC / IFCZIP</button></div>
              <p v-if="loading" class="empty">正在读取模型…</p>
              <p v-else-if="!models.length" class="empty">当前区域暂无模型记录。</p>
              <div v-else class="table-scroll"><table>
                <thead><tr><th>流水号</th><th>模型</th><th>版本</th><th>操作</th></tr></thead>
                <tbody><tr v-for="item in models.filter(entry => !entry.rvtImport)" :key="item.id">
                  <td class="document-serial">{{ item.serialNo }}</td><td>{{ item.name }}</td><td>V{{ item.version }}</td>
                  <td><RouterLink class="button compact" :to="destination('viewer',item.id)">打开三维</RouterLink></td>
                </tr></tbody>
              </table></div>
            </section>
            <p v-if="saved" class="saved" role="status">{{ saved }} <RouterLink class="button compact" :to="destination('viewer', selected)">打开三维</RouterLink> <RouterLink class="button compact" :to="{ path: '/modules/bim/records', query: { project, area, record: selected } }">查看导入记录</RouterLink></p>
            <SubmissionDialog :open="formOpen && canImport" title="导入 IFC / IFCZIP" :project="project" :area="area" :busy="saving || sampleLoading" :error="formError" @close="closeImport">
              <p class="muted">IFC / IFCZIP ≤16 MiB，JSON 供本地样例使用。</p>
                <form class="record-form" @submit.prevent="importFile">
                  <fieldset class="design-fieldset" :disabled="saving || sampleLoading">
                    <div class="form-fields">
                      <label>模型编码<input v-model.trim="modelCode" required maxlength="40" placeholder="例如 MQ-DEMO"></label>
                      <label>模型名称<input v-model.trim="modelName" required maxlength="80"></label>
                      <label>模型版本<input type="number" v-model.number="version" required min="1" max="999999"></label>
                      <label>模型文件<input type="file" accept=".ifc,.ifczip,.json" @change="file = ($event.target as HTMLInputElement).files?.[0]"></label>
                    </div>
                    <p v-if="file" class="file-label">已选文件：{{ file.name }}</p>
                    <div class="actions"><button type="submit" class="button primary">{{ saving ? '正在导入…' : '保存模型版本' }}</button><button type="button" class="button" @click="closeImport">取消</button></div>
                  </fieldset>
                </form>
              <details class="version">
                <summary>使用样例文件</summary>
                <p>用 IFC 样例体验构件点选，也可以加载 JSON 验证旧版数据。</p>
                <div class="actions">
                  <button type="button" class="button compact" @click="applyIfcSample">使用 IFC 样例</button>
                  <a class="button compact" href="/ifc-demo/curtain-takeoff.ifc" download>下载含工程量的 IFC 样例</a>
                  <button type="button" class="button compact" @click="applySample(1)">使用 V1 样例</button>
                  <button type="button" class="button compact" @click="applySample(2)">使用 V2 样例</button>
                </div>
              </details>
            </SubmissionDialog>
          </template>
        </template>
        <RhinoViewer v-else-if="pageKey === 'viewer' && rhinoId && canRhino" :key="rhinoPath+rhinoId" :collection="rhinoPath" :id="rhinoId" :project="project" :area="area" :may-register="canRebuild" />
        <div v-else-if="error" class="notice" role="alert">{{ error }} <button @click="loadScope">重试</button></div>
        <p v-else-if="loading" class="notice" role="status">正在读取模型…</p>
        <p v-else-if="!models.length" class="notice">当前区域暂无 IFC 或演示模型。 <RouterLink class="button" :to="destination('convert')">导入模型</RouterLink></p>
        <section v-else-if="pageKey === 'models'" class="panel">
          <div class="panel-heading"><h2>可用模型</h2><div class="bim-tools"><input v-model="term" type="search" aria-label="搜索模型" placeholder="名称、编码、专业"><span>{{ visibleModels.length }} 个版本</span></div></div>
          <p v-if="!visibleModels.length" class="empty">没有匹配的模型。</p>
          <div v-else class="table-scroll"><table class="bim-table">
            <thead><tr><th>模型</th><th>来源</th><th>构件</th><th>操作</th></tr></thead>
            <tbody><tr v-for="entry in visibleModels" :key="entry.id">
              <td><div class="bim-table-name"><strong>{{ entry.name }}</strong><small class="document-serial">{{ entry.serialNo }}</small><small>{{ entry.modelCode }} · V{{ entry.version }}</small></div></td>
              <td>{{ entry.rvtImport ? entry.rvtImport.discipline + ' · ' + entry.rvtImport.phase : /\.ifczip$/i.test(entry.sourceName ?? '') ? 'IFCZIP' : /\.ifc$/i.test(entry.sourceName ?? '') ? 'IFC' : '演示数据' }}</td>
              <td>{{ entry.components.length }}</td>
              <td><div class="actions"><RouterLink class="button compact primary" :to="destination('viewer', entry.id)">打开三维</RouterLink>
                <RouterLink class="button compact" :to="destination('versions', entry.id)">查看版本</RouterLink></div></td>
            </tr></tbody>
          </table></div>
        </section>
        <section v-else-if="pageKey === 'versions'" class="panel">
          <div class="panel-heading"><h2>版本分组</h2><div class="bim-tools"><input v-model="term" type="search" aria-label="按模型编码搜索" placeholder="搜索模型"><span>{{ versionGroups.length }} 组</span></div></div>
          <p v-if="!versionGroups.length" class="empty">没有匹配的模型版本。</p>
          <details v-for="[key, entries] in versionGroups" :key="key" class="bim-version-group" :open="entries.some(({ id }) => selected === id)">
            <summary>{{ entries[0].name }} · {{ key }}（{{ entries.length }} 个版本）</summary>
            <div class="table-scroll"><table>
              <thead><tr><th>版本</th><th>来源文件</th><th>交付阶段</th><th>操作</th></tr></thead>
              <tbody><tr v-for="entry in entries" :key="entry.id">
                <td><strong>V{{ entry.version }}</strong></td><td>{{ entry.rvtImport?.sourceName ?? entry.sourceName ?? '演示数据' }}</td><td>{{ entry.rvtImport?.phase ?? '—' }}</td>
                <td><div class="actions"><RouterLink class="button compact" :to="destination('viewer', entry.id)">打开工作台</RouterLink>
                  <a v-if="entry.rvtImport" class="button compact" :href="'/api/v1/' + intakePath + '/' + entry.rvtImport.id + '/source'">RVT 原件</a>
                  <a v-if="entry.sourceName" class="button compact" :href="sourceUrl(entry)">{{ entry.rvtImport ? '转换 IFC' : '原文件' }}</a>
                </div></td>
              </tr></tbody>
            </table></div>
          </details>
        </section>
        <template v-else-if="pageKey === 'export' && active">
          <p v-if="formError" class="notice form-message" role="alert">{{ formError }}</p>
          <div class="bim-export-grid">
            <section class="panel bim-export-card"><h2>构件清单</h2><p>{{ active.components.length }} 个构件，含构件编号、名称、标识与已关联类型。</p><button class="button primary" @click="exportComponents">下载构件 JSON</button></section>
            <section class="panel bim-export-card"><h2>已确认的算量</h2><p>导出此模型版本的试算确认结果及计算依据。</p><button v-if="isIfc" class="button" :disabled="exportBusy" @click="exportQuantity">下载算量 JSON</button><p v-else>该版本为演示数据。</p></section>
            <section v-if="active.sourceName" class="panel bim-export-card"><h2>模型文件</h2><p>{{ active.sourceName }}</p><a class="button compact" :href="sourceUrl(active)">下载 {{ active.rvtImport ? '转换 IFC' : '源文件' }}</a></section>
          </div>
        </template>
        <section v-else-if="active" ref="previewPanel" class="panel">
          <div class="panel-heading"><h2>{{ pageKey === 'components' ? '构件关联工作台' : '三维工作台' }} · {{ active.modelCode }} V{{ active.version }}</h2>
            <div class="actions">
              <RouterLink v-if="pageKey === 'viewer' && route.query.rhinoBack" class="button compact" :to="{path:'/modules/bim/viewer',query:{project,area:route.query.rhinoArea||area,rhino:route.query.rhinoBack}}">返回 3DM 详模</RouterLink>
              <RouterLink v-if="pageKey === 'viewer' && isIfc" class="button compact" :to="destination('components', active.id)">构件关联</RouterLink>
              <RouterLink v-if="pageKey === 'components'" class="button compact" :to="destination('export', active.id)">输出模型数据</RouterLink>
              <RouterLink v-if="pageKey === 'components'" class="button compact" :to="{ path: '/modules/workflow/submission', query: { project, area, mode: 'submit', model: active.id } }">随成果送审</RouterLink>
            </div>
          </div>
          <DocumentContext :project="project" :area="area" :serial="active.serialNo" />
          <IfcModelPanel v-if="isIfc" :key="active.id" :resource="modelsPath + '/' + active.id + '/ifc-preview'"
            :components="active.components" :workbench="pageKey === 'components'" :may-map="canMap" :may-rebuild="canRebuild" :requested-part="route.query.model === active.id && typeof route.query.part === 'string' ? route.query.part : undefined" />
          <div v-else class="preview-layout">
            <div class="elevation" :style="{ gridTemplateColumns: 'repeat(' + columnCount + ', minmax(40px, 1fr))' }">
              <button v-for="entry in grid" :key="entry.code" :style="{ gridColumn: entry.column, gridRow: entry.row }"
                :aria-pressed="entry.code === partCode" @click="partCode = entry.code">{{ entry.code }}</button>
            </div>
            <dl v-if="part" class="part-properties"><dt>构件编码</dt><dd>{{ part.code }}</dd><dt>构件名称</dt><dd>{{ part.name }}</dd><dt>关联构件类型</dt><dd>{{ part.componentType?.name ?? '未关联' }}</dd></dl>
          </div>
        </section>
      </template>
    </div>
  </main>
</template>
