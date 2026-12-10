<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, type ProjectSummary } from './api';
import { reflectWorkspaceScope } from './design';
import { permitted, showPage } from './session';
import ModuleHeader from './ModuleHeader.vue';
import RecordDialog from './RecordDialog.vue';
import UiIcon from './UiIcon.vue';
import { rvtFailureLabels, type RvtFailureStage } from './rvt-status';

type Status = 'READY' | 'RECEIVED' | 'CONVERTING' | 'FAILED';
type StatusFilter = Status | 'PROCESSING' | '';
type Location = { code: string; name: string };
type ModelRow = {
  id: string; modelId: string | null; serialNo: string | null; code: string; name: string; version: number;
  sourceName: string | null; format: string; area: Location; discipline: string | null; phase: string | null;
  status: Status; failureStage?: RvtFailureStage | null; message: string | null; updatedAt: string | null; components: number | null; hasPreview: boolean;
};
type Inventory = { areas: Location[]; rows: ModelRow[] };

const statusInfo = {
  READY: { label: '可用', icon: 'check', tone: 'ready' },
  RECEIVED: { label: '待转换', icon: 'clock', tone: 'waiting' },
  CONVERTING: { label: '转换中', icon: 'refresh', tone: 'working' },
  FAILED: { label: '转换失败', icon: 'alert', tone: 'failed' },
} as const;

function statusLabel(row: ModelRow) {
  const label = statusInfo[row.status].label;
  if(row.format==='3DM')return {READY:'可浏览',RECEIVED:'上传未完成',CONVERTING:'生成三维预览中',FAILED:'处理失败'}[row.status];
  return row.status === 'FAILED' && row.failureStage ? rvtFailureLabels[row.failureStage] ?? label : label;
}

const route = useRoute();
const router = useRouter();
const projects = ref<ProjectSummary[]>([]);
const projectCode = ref('');
const inventory = ref<Inventory>();
const projectLoading = ref(true);
const loading = ref(false);
const error = ref('');
const projectError = ref('');
const refresh = ref(0);
const areaFilter = ref(typeof route.query.region === 'string' ? route.query.region : '');
const format = ref(route.query.kind === 'RVT 接收' ? 'RVT' : '');
const search = ref('');
const status = ref<StatusFilter>(statusFromQuery());
const page = ref(1);
const pageSize = ref(20);

const project = computed(() => projects.value.find(item => item.code === projectCode.value));
const projectAreas = computed(() => inventory.value?.areas ?? []);
const rows = computed(() => inventory.value?.rows ?? []);
const scopeRows = computed(() => rows.value.filter(row => !areaFilter.value || row.area.code === areaFilter.value));
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' });
const formats = computed(() => [...new Set(rows.value.map(row => row.format))].sort());

const metrics = computed<{ label: string; icon: string; tone: string; filter: StatusFilter; count: number }[]>(() => {
  const counts = { READY: 0, RECEIVED: 0, CONVERTING: 0, FAILED: 0 };
  for (const row of scopeRows.value) counts[row.status]++;
  return [
    { label: '模型记录', icon: 'bim', tone: 'total', filter: '', count: scopeRows.value.length },
    { label: '可用模型', icon: 'check', tone: 'ready', filter: 'READY', count: counts.READY },
    { label: '待转换 / 转换中', icon: 'clock', tone: 'waiting', filter: 'PROCESSING', count: counts.RECEIVED + counts.CONVERTING },
    { label: '转换失败', icon: 'alert', tone: 'failed', filter: 'FAILED', count: counts.FAILED },
  ];
});
const lastUpdate = computed(() => scopeRows.value.find(row => row.updatedAt)?.updatedAt);
const filtered = computed(() => {
  const key = search.value.trim().toLocaleLowerCase();
  return scopeRows.value.filter(row => (!format.value || row.format === format.value)
    && (!status.value || row.status === status.value
      || (status.value === 'PROCESSING' && (row.status === 'RECEIVED' || row.status === 'CONVERTING')))
    && (!key || [row.name, row.code, row.serialNo, row.sourceName, row.area.name, row.area.code, row.discipline, row.phase]
      .some(value => value?.toLocaleLowerCase().includes(key))));
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)));
const items = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value));
const detail = computed(() => rows.value.find(row => route.query.record && (row.id === route.query.record || row.modelId === route.query.record)));
const uploadAreas = computed(() => projectAreas.value.filter(area =>
  permitted('bim.write', projectCode.value, area.code, 'bim/convert', true)));
const uploadArea = computed(() => uploadAreas.value.find(area => area.code === areaFilter.value)
  ?? uploadAreas.value.find(area => area.code === route.query.area)
  ?? (uploadAreas.value.length === 1 ? uploadAreas.value[0] : undefined));
const canUpload = computed(() => uploadAreas.value.length > 0
  || permitted('bim.write', projectCode.value, undefined, 'bim/convert', true));

reflectWorkspaceScope(() => {
  if (!project.value) return;
  const area = projectAreas.value.find(row => row.code === areaFilter.value);
  return { project: project.value.code, projectName: project.value.name, area: area?.code, areaName: area?.name };
});

function statusFromQuery(): StatusFilter {
  if (route.query.status === '待转换|转换中') return 'PROCESSING';
  return (Object.keys(statusInfo) as Status[]).find(key => statusInfo[key].label === route.query.status) ?? '';
}
function resetListFilters() {
  format.value = '';
  status.value = '';
  search.value = '';
}
function clearListFilters() {
  resetListFilters();
  if (route.query.status || route.query.kind) {
    void router.replace({ query: { ...route.query, status: undefined, kind: undefined } });
  }
}
function chooseArea(code: string) {
  areaFilter.value = code;
  void router.replace({ query: { ...route.query, project: projectCode.value, area: code || undefined, region: code || undefined, record: undefined } });
}
function chooseProject(code: string) {
  resetListFilters();
  areaFilter.value = '';
  projectCode.value = code;
  void router.replace({ query: { project: code } });
}
async function loadProjects() {
  projectError.value = '';
  projectLoading.value = true;
  try {
    const all = await read<ProjectSummary[]>('projects');
    projects.value = all.filter(item => showPage('bim', 'records', item.code) || showPage('bim', 'models', item.code));
    const previous = route.query.project ?? sessionStorage.getItem('design-project');
    projectCode.value = projects.value.find(item => item.code === previous)?.code ?? projects.value[0]?.code ?? '';
  } catch (cause) {
    projectError.value = (cause as Error).message;
  } finally {
    projectLoading.value = false;
  }
}
onMounted(loadProjects);

watch(() => route.query.project, code => {
  if (typeof code === 'string' && code !== projectCode.value && projects.value.some(item => item.code === code)) {
    resetListFilters();
    status.value = statusFromQuery();
    format.value = route.query.kind === 'RVT 接收' ? 'RVT' : '';
    areaFilter.value = typeof route.query.region === 'string' ? route.query.region : '';
    projectCode.value = code;
  }
});
watch(() => route.query.region, code => {
  areaFilter.value = typeof code === 'string' ? code : '';
});
watch(() => route.query.status, () => { status.value = statusFromQuery(); });
watch(() => route.query.kind, kind => { format.value = kind === 'RVT 接收' ? 'RVT' : ''; });
watch([projectCode, refresh], async ([code], previous, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  if (code !== previous?.[0]) inventory.value = undefined;
  error.value = '';
  loading.value = Boolean(code);
  if (!code) return;
  sessionStorage.setItem('design-project', code);
  try {
    const result = await read<Inventory>('bim/' + encodeURIComponent(code) + '/inventory', request.signal);
    if (request.signal.aborted) return;
    inventory.value = result;
    if (areaFilter.value && !result.areas.some(area => area.code === areaFilter.value)) areaFilter.value = '';
  } catch (cause) {
    if (!request.signal.aborted) error.value = (cause as Error).message;
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
});
watch([projectCode, areaFilter, format, search, status, pageSize], () => { page.value = 1; });
watch(pages, maximum => { page.value = Math.min(page.value, maximum); });

function recordType(fileFormat: string) {
  if (fileFormat === 'RVT') return 'RVT 接收';
  if (fileFormat === '3DM') return '3DM 施工详模';
  if (fileFormat === '模型') return '模型版本';
  return fileFormat + ' 模型';
}
function detailTo(row?: ModelRow) {
  void router.replace({ query: { ...route.query, project: projectCode.value, record: row?.id } });
}
function toModel(row: ModelRow, page: string) {
  return { path: '/modules/bim/' + page, query: { project: projectCode.value, area: row.area.code, model: row.modelId } };
}
function toRhino(row: ModelRow, page: 'viewer'|'convert') {
  return { path:'/modules/bim/'+page, query:{ project:projectCode.value, area:row.area.code,
    rhino:page==='viewer'?row.id:undefined, format:page==='convert'?'rhino':undefined } };
}
function toRvt(row: ModelRow) {
  return { path: '/modules/bim/convert', query: { project: projectCode.value, area: row.area.code, format: 'rvt', job: row.id } };
}
function allowed(row: ModelRow, key: string) {
  return showPage('bim', key, projectCode.value, row.area.code);
}
</script>

<template>
  <main class="main">
    <div class="content bim-inventory">
      <ModuleHeader module="bim" title="BIM 模型管理" :project="projectCode" :area="areaFilter"
        description="查看各区域的设计与竣工模型，跟踪文件转换、版本和构件数据。" class="inventory-hero">
        <RouterLink v-if="project && canUpload" class="button primary compact" :to="{ path:'/modules/bim/convert', query:{project:projectCode,area:uploadArea?.code} }">
          <UiIcon name="upload" :size="16" /> 导入模型
        </RouterLink>
      </ModuleHeader>

      <div v-if="projectError" class="notice" role="alert">{{ projectError }} <button @click="loadProjects">重试</button></div>
      <p v-else-if="projectLoading" class="notice" role="status">正在读取项目…</p>
      <p v-else-if="!projects.length" class="notice">当前账号没有可查看的 BIM 项目。 <RouterLink class="button compact" to="/projects">项目与区域</RouterLink></p>
      <template v-else>
        <section class="panel inventory-summary" aria-label="项目范围与模型统计">
          <div class="inventory-scope">
            <label class="inventory-picker">
              <span><UiIcon name="projects" :size="16" /> 当前项目</span>
              <select aria-label="当前项目" :value="projectCode" @change="chooseProject(($event.target as HTMLSelectElement).value)">
                <option v-for="item in projects" :key="item.code" :value="item.code">{{ item.name }} · {{ item.code }}</option>
              </select>
            </label>
            <label class="inventory-picker">
              <span><UiIcon name="zone" :size="16" /> 区域范围</span>
              <select aria-label="区域范围" :value="areaFilter" :disabled="!projectAreas.length" @change="chooseArea(($event.target as HTMLSelectElement).value)">
                <option value="">全部区域</option>
                <option v-for="location in projectAreas" :key="location.code" :value="location.code">{{ location.name }} · {{ location.code }}</option>
              </select>
            </label>
            <div v-if="project" class="inventory-scope-info">
              <span v-if="lastUpdate">最近转换更新 <strong>{{ date.format(new Date(lastUpdate)) }}</strong></span>
              <RouterLink class="section-link" :to="{ name:'project-areas', params:{code:projectCode}, query:{area:areaFilter || undefined} }">项目与区域 <UiIcon name="upRight" :size="13" /></RouterLink>
            </div>
          </div>
          <div class="inventory-metrics">
            <button v-for="metric in metrics" :key="metric.filter" class="inventory-metric" :class="'tone-' + metric.tone"
              type="button" :aria-pressed="metric.filter === status" :disabled="!inventory"
              @click="status = metric.filter === status ? '' : metric.filter">
              <span class="inventory-metric-icon"><UiIcon :name="metric.icon" :size="21" /></span>
              <span class="inventory-metric-body"><span>{{ metric.label }}</span><strong>{{ inventory ? metric.count : '—' }}</strong></span>
              <UiIcon class="metric-chevron" name="chevron" :size="15" />
            </button>
          </div>
        </section>

        <section class="panel inventory-list" aria-label="项目模型台账">
          <div class="inventory-list-heading">
            <h2><UiIcon name="foundation" :size="20" /> 模型列表 <span>{{ filtered.length }} 条</span></h2>
            <button class="button compact" type="button" :disabled="loading" @click="refresh++"><UiIcon name="refresh" :size="16" /> 刷新</button>
          </div>
          <div class="inventory-filters" aria-label="筛选模型">
            <label class="inventory-search">
              <span>关键词</span>
              <span class="inventory-search-control"><UiIcon name="search" :size="16" /><input v-model="search" type="search" placeholder="模型名、编码或流水号" /></span>
            </label>
            <label>
              <span>记录类型</span>
              <select v-model="format"><option value="">全部类型</option>
                <option v-if="format === 'RVT' && !formats.includes('RVT')" value="RVT">RVT 接收</option>
                <option v-for="option in formats" :key="option" :value="option">{{ recordType(option) }}</option>
              </select>
            </label>
            <label>
              <span>状态</span>
              <select v-model="status"><option value="">全部状态</option><option value="PROCESSING">待转换 / 转换中</option>
                <option v-for="(item, key) in statusInfo" :key="key" :value="key">{{ item.label }}</option>
              </select>
            </label>
            <button type="button" class="button compact inventory-reset" :disabled="!search && !format && !status" @click="clearListFilters">重置筛选</button>
          </div>
          <p v-if="error" class="notice" role="alert">{{ error }} <button @click="refresh++">重试</button></p>
          <p v-else-if="loading && !inventory" class="empty" role="status">正在读取项目模型…</p>
          <div v-else-if="!rows.length" class="inventory-empty">
            <UiIcon name="bim" :size="28" /><strong>当前项目暂无模型</strong>
            <span>导入后可在这里查看项目各区域的模型记录。</span>
          </div>
          <div v-else-if="!filtered.length" class="inventory-empty">
            <UiIcon name="search" :size="25" /><strong>没有匹配的模型记录</strong>
            <span>可切换区域、记录类型或状态查看其他记录。</span>
          </div>
          <template v-else>
            <div class="table-scroll inventory-table-scroll" tabindex="0" role="region" aria-label="模型列表明细">
              <table role="table" class="inventory-table phone-records">
                <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">模型名称 / 流水号</th><th role="columnheader" scope="col">区域</th><th role="columnheader" scope="col">记录类型</th>
                  <th role="columnheader" scope="col">专业 / 阶段</th><th role="columnheader" scope="col">状态</th><th role="columnheader" scope="col">更新时间</th><th role="columnheader" scope="col">操作</th></tr></thead>
                <tbody role="rowgroup">
                  <tr role="row" v-for="row in items" :key="row.id">
                    <td role="cell" class="inventory-name">
                      <strong>{{ row.name }}</strong>
                      <span class="inventory-model-meta"><span>{{ row.code }}</span><span class="inventory-version">V{{ row.version }}</span></span>
                      <small v-if="row.serialNo" class="inventory-serial">{{ row.serialNo }}</small>
                    </td>
                    <td role="cell" data-phone-label="区域" class="inventory-area"><span>{{ row.area.name }}</span><small v-if="row.area.code !== row.area.name">{{ row.area.code }}</small></td>
                    <td role="cell" data-phone-label="记录类型">
                      <span class="inventory-type" :class="{ 'type-rvt': row.format === 'RVT', 'type-ifc': row.format.startsWith('IFC') }">
                        <UiIcon :name="row.format === 'RVT' ? 'upload' : 'bim'" :size="13" />{{ recordType(row.format) }}
                      </span>
                    </td>
                    <td role="cell" data-phone-label="专业 / 阶段">
                      <div class="inventory-phase">
                        <span v-if="row.discipline" class="inventory-discipline">{{ row.discipline }}</span>
                        <span v-if="row.phase" class="inventory-stage">{{ row.phase }}</span>
                        <span v-if="!row.discipline && !row.phase" class="muted">—</span>
                      </div>
                    </td>
                    <td role="cell" data-phone-label="状态"><span class="inventory-state" :class="'tone-' + statusInfo[row.status].tone">
                      <UiIcon :name="statusInfo[row.status].icon" :size="14" />{{ statusLabel(row) }}
                    </span></td>
                    <td role="cell" data-phone-label="更新时间" class="inventory-date">{{ row.updatedAt ? date.format(new Date(row.updatedAt)) : '—' }}</td>
                    <td role="cell">
                      <div class="inventory-row-actions">
                        <RouterLink v-if="row.format==='3DM' && row.hasPreview && allowed(row,'viewer')" class="inventory-row-action" :to="toRhino(row,'viewer')"><UiIcon name="eye" :size="15" />打开 3DM 三维</RouterLink>
                        <RouterLink v-else-if="row.format==='3DM' && allowed(row,'convert')" class="inventory-row-action" :to="toRhino(row,'convert')">3DM 导入记录</RouterLink>
                        <RouterLink v-else-if="row.modelId && allowed(row,'viewer')" class="inventory-row-action" :to="toModel(row,'viewer')">
                          <UiIcon name="eye" :size="15" />{{ row.hasPreview ? '打开三维' : '查看模型' }}
                        </RouterLink>
                        <RouterLink v-else-if="row.format === 'RVT' && allowed(row,'convert')" class="inventory-row-action" :to="toRvt(row)">
                          <UiIcon name="refresh" :size="15" />转换记录
                        </RouterLink>
                        <button type="button" class="inventory-row-action" @click="detailTo(row)">
                          <UiIcon name="workflow" :size="15" />详情
                        </button>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer class="inventory-pagination">
              <span>共 {{ filtered.length }} 条记录</span>
              <div>
                <button class="button compact" :disabled="page === 1" @click="page--">上一页</button>
                <span>{{ page }} / {{ pages }}</span>
                <button class="button compact" :disabled="page === pages" @click="page++">下一页</button>
                <label>每页<select v-model.number="pageSize"><option :value="10">10 条</option><option :value="20">20 条</option><option :value="50">50 条</option></select></label>
              </div>
            </footer>
          </template>
        </section>
      </template>

      <RecordDialog :open="Boolean(detail)" title="模型详情" @close="detailTo()">
        <div v-if="detail" class="record-detail">
          <div class="record-detail-title">
            <div><small>{{ detail.serialNo || detail.code }}</small><h3>{{ detail.name }} · V{{ detail.version }}</h3></div>
            <span class="inventory-state" :class="'tone-' + statusInfo[detail.status].tone">
              <UiIcon :name="statusInfo[detail.status].icon" :size="14" />{{ statusLabel(detail) }}
            </span>
          </div>
          <dl class="record-detail-fields">
            <div><dt>模型编码</dt><dd>{{ detail.code }}</dd></div>
            <div><dt>区域</dt><dd>{{ detail.area.name }} · {{ detail.area.code }}</dd></div>
            <div><dt>记录类型</dt><dd>{{ recordType(detail.format) }}</dd></div>
            <div><dt>专业 / 阶段</dt><dd>{{ [detail.discipline,detail.phase].filter(Boolean).join(' · ') || '—' }}</dd></div>
            <div><dt>来源文件</dt><dd>{{ detail.sourceName || '—' }}</dd></div>
            <div><dt>构件</dt><dd>{{ detail.components ?? '—' }}</dd></div>
            <div v-if="detail.updatedAt"><dt>更新时间</dt><dd>{{ date.format(new Date(detail.updatedAt)) }}</dd></div>
          </dl>
          <p v-if="detail.message" class="notice">{{ detail.message }}</p>
          <div class="actions">
            <RouterLink v-if="detail.format==='3DM' && detail.hasPreview && allowed(detail,'viewer')" class="button compact primary" :to="toRhino(detail,'viewer')">打开 3DM 三维</RouterLink>
            <RouterLink v-if="detail.format==='3DM' && allowed(detail,'convert')" class="button compact" :to="toRhino(detail,'convert')">3DM 导入记录</RouterLink>
            <RouterLink v-if="detail.modelId && allowed(detail,'viewer')" class="button compact primary" :to="toModel(detail,'viewer')">{{ detail.hasPreview ? '打开三维' : '查看模型' }}</RouterLink>
            <RouterLink v-if="detail.modelId && allowed(detail,'versions')" class="button compact" :to="toModel(detail,'versions')">版本管理</RouterLink>
            <RouterLink v-if="detail.format === 'RVT' && allowed(detail,'convert')" class="button compact" :to="toRvt(detail)">RVT 接收与转换</RouterLink>
          </div>
        </div>
      </RecordDialog>
    </div>
  </main>
</template>

<style scoped>
.bim-inventory { --bim-outline: #dbe4f4; --bim-blue-surface: #f2f6ff; }
.inventory-hero {
  --hero-copy: #f1f5ff;
  padding: 0;
  border-color: #cddbf5;
  background: #f6f8ff;
  box-shadow: 0 4px 14px #102a5c09;
}
.inventory-hero :deep(.module-header-bar) {
  min-height: 105px;
  padding: 16px 20px;
  gap: 10px 20px;
  border-radius: 9px;
  background: linear-gradient(90deg, var(--hero-copy) 36%, #eaf1ffe8 57%, #eff4ff72 77%, #eff4ff32),
    url('/ui/project-covers/bim-delivery.webp') right 54% / auto 215% no-repeat, #eff4ff;
}
.inventory-hero :deep(.module-header-copy) { align-items: center; gap: 13px; flex-basis: 396px; }
.inventory-hero :deep(.module-header-title h1) { font-size: clamp(22px, 2.1vw, 30px); letter-spacing: -.02em; }
.inventory-hero :deep(.module-header-icon) {
  flex-basis: 45px;
  height: 45px;
  color: #fff;
  background: linear-gradient(135deg, #3868d3, var(--blue));
  box-shadow: 0 5px 10px #0e216c22;
  border-radius: 11px;
}
.inventory-hero :deep(.module-header-icon svg) { width: 24px; height: 24px; }
.inventory-hero :deep(.module-stage) { border-color: #d1dcef; background: #ffffffba; color: #37548a; }
.inventory-hero :deep(.module-header-copy p) { margin-top: 5px; color: #334b76; }
.inventory-hero :deep(.module-header-actions) { gap: 8px; }
.inventory-hero :deep(.module-header-actions .button) { min-height: 35px; }
.inventory-hero :deep(.module-flow-content) { margin: 8px 12px 12px; }

.inventory-summary { margin-bottom: 12px; border-color: var(--bim-outline); }
.inventory-scope { display: grid; grid-template-columns: minmax(200px, 1.3fr) minmax(148px, .9fr) auto; gap: 8px 14px; align-items: end; padding: 11px 14px; }
.inventory-picker { min-width: 0; display: grid; gap: 3px; font-weight: 650; }
.inventory-picker > span { display: flex; align-items: center; gap: 6px; color: var(--ink); font-size: 12px; }
.inventory-picker select, .inventory-filters :is(input, select), .inventory-pagination select {
  width: 100%; min-width: 0; min-height: 35px; padding: 5px 9px; border: 1px solid #ccd8ee; border-radius: 7px;
  background: #fff; color: var(--ink); font: inherit;
}
.inventory-picker select { background: #fbfcff; font-weight: 650; text-overflow: ellipsis; }
.inventory-scope-info { display: grid; justify-items: end; align-self: center; gap: 3px; color: var(--muted); font-size: 11px; }
.inventory-scope-info strong { font-variant-numeric: tabular-nums; color: var(--ink); }
.inventory-scope-info .section-link { white-space: nowrap; }
.inventory-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 9px 12px 11px; border-top: 1px solid #e7edf7; }
.inventory-metric {
  display: flex; align-items: center; gap: 9px; min-width: 0; padding: 7px 9px;
  border: 1px solid #e9eef7; border-radius: 8px; background: #fafbfe; text-align: left;
}
.inventory-metric:hover:not(:disabled), .inventory-metric[aria-pressed="true"] { border-color: #bed0f4; background: var(--bim-blue-surface); }
.inventory-metric:disabled { opacity: .78; }
.inventory-metric-icon { display: grid; place-items: center; flex: 0 0 35px; height: 35px; border-radius: 9px; color: var(--tone-fg); background: var(--tone-bg); }
.inventory-metric-body { display: grid; flex: 1; font-size: 11px; line-height: 1.32; color: #425676; }
.inventory-metric-body strong { font-variant-numeric: tabular-nums; color: var(--tone-fg); font-size: 22px; line-height: 1.16; }
.metric-chevron { color: #7190bb; }
.tone-total { --tone-fg: #2e56aa; --tone-bg: #e5edff; }
.tone-ready { --tone-fg: #176946; --tone-bg: #e4f4eb; }
.tone-waiting { --tone-fg: #87540f; --tone-bg: #fff1d9; }
.tone-working { --tone-fg: #2354ad; --tone-bg: #e6effe; }
.tone-failed { --tone-fg: #a52c42; --tone-bg: #fce8eb; }

.inventory-list { border-color: var(--bim-outline); }
.inventory-list-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 14px; }
.inventory-list-heading h2 { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.inventory-list-heading h2 svg { color: #2e56aa; }
.inventory-list-heading h2 span { margin-left: 3px; font-size: 12px; color: var(--muted); font-weight: 500; }
.inventory-filters { display: grid; grid-template-columns: minmax(175px, 1fr) repeat(2, minmax(112px, 165px)) auto; gap: 8px 11px; align-items: end; padding: 9px 14px 10px; border-block: 1px solid #e6ecf6; background: #f8faff; }
.inventory-filters label { display: grid; gap: 3px; min-width: 0; color: var(--ink); font-size: 12px; }
.inventory-search { width: 100%; }
.inventory-search-control { position: relative; min-width: 0; }
.inventory-search-control svg { position: absolute; top: 50%; left: 10px; transform: translateY(-50%); color: #526b97; pointer-events: none; }
.inventory-filters .inventory-search-control input { padding-left: 32px; }
.inventory-reset { min-height: 35px; }
.inventory-empty { display: grid; justify-items: center; gap: 5px; padding: 40px 13px; color: var(--muted); text-align: center; }
.inventory-empty svg { margin-bottom: 3px; color: #5373ae; }
.inventory-empty strong { color: var(--ink); }
.inventory-table-scroll:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.inventory-table { min-width: 860px; }
.inventory-table thead th { background: #edf2fb; color: #2a406b; padding: 9px 12px; white-space: nowrap; }
.inventory-table td { padding: 9px 12px; overflow-wrap: anywhere; vertical-align: middle; font-size: 13px; }
.inventory-table tbody tr:hover td { background: #f3f7ff; }
.inventory-name { min-width: 146px; }
.inventory-name > strong, .inventory-area > span { color: var(--ink); }
.inventory-model-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin-top: 3px; font-size: 11px; color: #40577c; }
.inventory-version { padding: 0 5px; border: 1px solid #dce4f1; border-radius: 4px; background: #f4f7fc; color: #324b78; font-weight: 650; white-space: nowrap; }
.inventory-table td small { display: block; margin-top: 2px; color: var(--muted); font-size: 11px; }
.inventory-serial, .inventory-date { font-variant-numeric: tabular-nums; }
.inventory-area { min-width: 105px; }
.inventory-date { white-space: nowrap; }
.inventory-type, .inventory-state { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 12px; font-weight: 650; padding: 3px 7px; }
.inventory-type { border-radius: 5px; background: #eef1f7; color: #425470; }
.inventory-type.type-rvt { background: #eeeafb; color: #523793; }
.inventory-type.type-ifc { background: #e4efff; color: #234c97; }
.inventory-state { border-radius: 999px; background: var(--tone-bg); color: var(--tone-fg); }
.inventory-phase { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; }
.inventory-discipline { color: var(--ink); font-size: 12px; }
.inventory-stage { color: #445972; padding: 1px 5px; border-radius: 4px; background: #edf3f8; font-size: 11px; white-space: nowrap; }
.inventory-row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 7px; min-width: 135px; }
.inventory-row-action { display: inline-flex; align-items: center; gap: 4px; padding: 4px 2px; border: 0; border-radius: 4px; background: transparent; color: #234891; font-size: 12px; font-weight: 620; white-space: nowrap; }
.inventory-row-action:hover { color: var(--blue); text-decoration: underline; }
.inventory-pagination { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; padding: 8px 14px; color: var(--muted); font-size: 12px; }
.inventory-pagination > div, .inventory-pagination label { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.inventory-pagination select { width: auto; min-height: 29px; padding: 3px 6px; }

@media (max-width: 1080px) {
  .inventory-scope { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
  .inventory-scope-info { grid-column: 1 / -1; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 14px; }
}
@media (max-width: 710px) {
  .inventory-hero :deep(.module-header-bar) { padding: 12px; background-size: cover; }
  .inventory-hero :deep(.module-header-actions) { padding-left: 0; }
  .inventory-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .inventory-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .inventory-search { grid-column: 1 / -1; }
}
@media (max-width: 395px) {
  .inventory-scope { grid-template-columns: minmax(0, 1fr); }
  .metric-chevron { display: none; }
}
</style>
