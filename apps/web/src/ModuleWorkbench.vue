<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { LocationQueryRaw } from 'vue-router';
import { useDesignScope } from './design';
import { read } from './api';
import { modules } from './navigation';
import { workbenches } from './module-workbench';
import DesignScopeBar from './DesignScopeBar.vue';
import RecordDialog from './RecordDialog.vue';
import UiIcon from './UiIcon.vue';
import ProjectPhases from './ProjectPhases.vue';
import ModuleHeader from './ModuleHeader.vue';
import LibraryTransfer from './LibraryTransfer.vue';
import DocumentContext from './DocumentContext.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import { permitted, account } from './session';
import { guides, guideLinkRoute, phaseOf, recommend, type AreaReadiness } from './project-guide';
import './module-workbench.css';

type Link = { label: string; module: string; page: string; query?: Record<string, string> };
type Row = {
  id: string; serialNo?: string | null; title: string; code: string; kind: string; status: string; at?: string;
  fields?: [string, string | null][]; links?: Link[];
  events?: { label: string; at: string; note: string | null }[];
  items?: { label: string; values: [string, string][] }[];
};

const props = defineProps<{ moduleKey: string; pageKey?: string }>();
const route = useRoute();
const router = useRouter();
const module = computed(() => modules.find(({ key }) => key === props.moduleKey)!);
const desk = computed(() => workbenches[props.moduleKey]);
const guide = computed(() => guides[props.moduleKey]);
const isFlow = computed(() => props.pageKey === 'flow');
const isStats = computed(() => props.pageKey === 'overview');
const phased = computed(() => phaseOf(props.moduleKey) >= 0);
const scoped = computed(() => !['system','foundation'].includes(props.moduleKey));
const { projects, areas, project, area, isScopeLoading, scopeError, loadScope, changeProject, changeArea } = useDesignScope(scoped.value);
const scopeQuery = computed(() => scoped.value
  ? { project: project.value || undefined, area: area.value || undefined }
  : { project: typeof route.query.project === 'string' ? route.query.project : undefined, area: typeof route.query.area === 'string' ? route.query.area : undefined });
function pathTo(key: string, page = '', query: LocationQueryRaw = {}) {
  return { name: 'module', params: { moduleKey: key, pageKey: page }, query: { ...scopeQuery.value, ...query } };
}

const isRecords = computed(() => !isFlow.value && !isStats.value);
const newOpen = ref(props.pageKey === 'intake');
const writePermissions: Record<string,string> = { bim:'bim.write', workflow:'design.write', construction:'site.write', materials:'materials.write', mobile:'field.write' };
const actions = computed(() => desk.value.actions.filter(action => {
  if (props.moduleKey === 'system') return account.value?.admin;
  if (props.moduleKey === 'foundation') return permitted('catalog.write',undefined,undefined,'foundation/'+action.page,true);
  const page = props.moduleKey === 'materials' && action.page === 'records' ? 'purchases' : action.page;
  return project.value && area.value && permitted(writePermissions[props.moduleKey],project.value,area.value,props.moduleKey+'/'+page,true);
}));
const canCreate = computed(() => actions.value.length > 0);
function newRecord() {
  const [only] = actions.value;
  if (actions.value.length === 1) void router.push(pathTo(props.moduleKey, only.page, only.query));
  else newOpen.value = true;
}
function closeNew() {
  newOpen.value = false;
  if (props.pageKey === 'intake') void router.replace(pathTo(props.moduleKey, 'records', { kind: route.query.kind }));
}
const resource = computed(() => {
  if (!scoped.value) return 'workbench/' + props.moduleKey;
  if (!project.value || !area.value) return '';
  return 'workbench/' + props.moduleKey + '/' + encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value);
});
const readiness = ref<AreaReadiness>();
const guidanceError = ref(false);
const guidanceResource = computed(() => isFlow.value && phased.value && project.value && area.value
  ? 'workbench/' + encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) + '/path'
  : '');
watch(guidanceResource, async (url, _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  readiness.value = undefined;
  guidanceError.value = false;
  if (!url) return;
  try {
    const data = await read<AreaReadiness>(url, request.signal);
    if (!request.signal.aborted) readiness.value = data;
  } catch {
    if (!request.signal.aborted) guidanceError.value = true;
  }
}, { immediate: true });
const nextAction = computed(() => recommend(props.moduleKey, readiness.value));
const practice = computed(() => props.moduleKey === 'workflow' ? readiness.value?.sample : undefined);
const rows = ref<Row[]>([]);
const loading = ref(false);
const error = ref('');
const revision = ref(0);
const catalogMessage = ref('');
function refreshCatalog(message: string) {
  catalogMessage.value = message;
  revision.value++;
}
const search = ref('');
const dateFrom = ref('');
const dateTo = ref('');
const page = ref(1);
watch([resource, revision], async ([url], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  rows.value = [];
  error.value = '';
  loading.value = Boolean(url);
  if (!url) return;
  try {
    const result = await read<Row[]>(url, controller.signal);
    if (!controller.signal.aborted) rows.value = result.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  } catch (reason) {
    if (!controller.signal.aborted) error.value = (reason as Error).message;
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}, { immediate: true });

const stats = computed(() => desk.value.metrics.map((metric) => ({
  ...metric, count: rows.value.filter(({ kind, status }) => (!metric.kind || kind === metric.kind) && (!metric.status || metric.status.includes(status))).length,
})));
const distributionRows = computed(() => desk.value.distributionKind
  ? rows.value.filter(({ kind }) => kind === desk.value.distributionKind)
  : rows.value);
const distribution = computed(() => {
  const counts = new Map<string, number>();
  for (const row of distributionRows.value) {
    const key = module.value.key === 'foundation' ? row.kind : row.status;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
});
const colors = ['#223d93', '#4d78c2', '#178475', '#ab752b', '#a15266', '#7b6cac', '#57647c'];
const selectedKind = computed(() => typeof route.query.kind === 'string' ? route.query.kind : '');
const selectedStatus = computed(() => typeof route.query.status === 'string' ? route.query.status : '');
const selectedStatuses = computed(() => selectedStatus.value.split('|').filter(Boolean));
const kinds = computed(() => [...new Set([selectedKind.value, ...rows.value.map(({ kind }) => kind)].filter(Boolean))]);
const statuses = computed(() => [...new Set([...selectedStatuses.value, ...rows.value.map(({ status }) => status)])]);
const localeDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const recordDates = computed(() => new Map(rows.value.flatMap(({ id, at }) => {
  const stamp = Date.parse(at ?? '');
  return Number.isFinite(stamp) ? [[id, localeDate.format(stamp)] as const] : [];
})));
const dateInvalid = computed(() => Boolean(dateFrom.value && dateTo.value && dateFrom.value > dateTo.value));
const isFiltered = computed(() => Boolean(search.value || selectedKind.value || selectedStatus.value || dateFrom.value || dateTo.value));
const visible = computed(() => {
  const keyword = search.value.toLocaleLowerCase().trim();
  return rows.value.filter((row) => {
    if (selectedKind.value && selectedKind.value !== row.kind) return false;
    if (selectedStatuses.value.length && !selectedStatuses.value.includes(row.status)) return false;
    if (dateFrom.value || dateTo.value) {
      const day = recordDates.value.get(row.id);
      if (!day || (dateFrom.value && day < dateFrom.value) || (dateTo.value && day > dateTo.value)) return false;
    }
    return [row.serialNo, row.title, row.code, row.status].join(' ').toLocaleLowerCase().includes(keyword);
  });
});
const pageSize = 15;
const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / pageSize)));
const tableRows = computed(() => visible.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const recent = computed(() => {
  const timed = rows.value.filter(({ at }) => at);
  return (timed.length ? timed : rows.value).slice(0, 5);
});
const detail = computed(() => rows.value.find((row) => row.id === route.query.record));
watch([search, selectedKind, selectedStatus, dateFrom, dateTo, resource], () => { page.value = 1; });
watch(resource, () => {
  dateFrom.value = '';
  dateTo.value = '';
});
watch(pageCount, (count) => { if (page.value > count) page.value = count; });

function selectRow(row?: Row) {
  return router.replace({ query: { ...route.query, ...scopeQuery.value, record: row?.id } });
}
function updateFilter(key: 'kind' | 'status', event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  return router.replace({ query: { ...route.query, ...scopeQuery.value, [key]: value || undefined, record: undefined } });
}
function clearFilters() {
  search.value = '';
  dateFrom.value = '';
  dateTo.value = '';
  return router.replace({ query: { ...route.query, ...scopeQuery.value, kind: undefined, status: undefined, record: undefined } });
}
function time(date: string) {
  return new Date(date).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}
function tone(status: string) {
  if (['已发布','已处理','正常','已归档','可用'].includes(status)) return 'published';
  if (['已退回','转换失败'].includes(status)) return 'rejected';
  if (['待审核','待发布','待处理','待算量','待转换'].includes(status)) return 'pending';
  return '';
}
</script>

<template>
  <main class="main">
    <div class="content module-workbench">
      <ModuleHeader :module="moduleKey" :title="module.title" :description="guide.role" :project="project" :area="area">
        <LibraryTransfer v-if="moduleKey === 'foundation' && isRecords" @imported="refreshCatalog" />
        <button v-if="canCreate && isRecords" type="button" class="button primary compact" @click="newRecord">
          <span aria-hidden="true">＋</span> 新建
        </button>
      </ModuleHeader>
      <p v-if="moduleKey === 'foundation' && catalogMessage" class="saved" role="status">{{ catalogMessage }}</p>
      <DesignScopeBar v-if="scoped" :toolbar="moduleKey==='bim' || moduleKey==='workflow'" :projects="projects" :areas="areas" :project="project" :area="area" :busy="isScopeLoading" @project="changeProject" @area="changeArea" />

      <ProjectPhases v-if="isFlow && phased" :module="moduleKey" :project="project" :area="area" :readiness="readiness" />
      <section v-if="isFlow && nextAction" class="guided-next" aria-label="建议的下一步">
        <div><h2>建议的下一步</h2><p>{{ nextAction.reason }}</p></div>
        <RouterLink class="button primary compact" :to="guideLinkRoute(nextAction, scopeQuery)">{{ nextAction.label }} <UiIcon name="chevron" :size="15" /></RouterLink>
      </section>
      <p v-if="isFlow && guidanceError" class="notice" role="status">暂时无法读取区域的业务状态。可按下方步骤操作。</p>
      <section v-if="isFlow" class="panel guide-panel">
        <dl class="guide-notes">
          <dt>先准备</dt><dd>{{ guide.needs }}</dd>
          <dt>完成后</dt><dd>{{ guide.output }}</dd>
        </dl>
        <details class="module-guide">
          <summary>怎么操作和填写</summary>
          <ol class="guide-steps">
            <li v-for="(step, index) in guide.steps" :key="step.label" class="guide-step">
              <span class="phase-number" aria-hidden="true">{{ index + 1 }}</span>
              <div><h3>{{ step.label }}</h3><p>{{ step.instruction }}</p><p class="guide-result">{{ step.result }}</p></div>
              <RouterLink class="button compact" :aria-label="'前往' + step.label" :to="guideLinkRoute(step, scopeQuery)">前往操作 <UiIcon name="chevron" :size="14" /></RouterLink>
            </li>
          </ol>
        </details>
        <div v-if="practice" class="guide-practice">
          <RouterLink class="button compact" :to="pathTo('workflow', 'records', { record: 'release:' + practice.id })">用已发布示例试走</RouterLink>
          <span>{{ practice.title }} V{{ practice.version }}。打开详情后，可进入施工成果{{ practice.hasTakeoff ? '并核对算量' : '或现场设计文件' }}。</span>
        </div>
      </section>

      <div v-if="!isFlow && (scopeError || error)" class="notice" role="alert">{{ scopeError || error }} <button type="button" @click="scopeError ? loadScope() : revision++">重试</button></div>
      <p v-else-if="!isFlow && ((scoped && isScopeLoading) || loading)" class="notice" role="status">正在读取模块数据…</p>
      <p v-else-if="!isFlow && !resource" class="notice">请先选择已有区域的项目。 <RouterLink to="/projects" class="button compact">项目与区域</RouterLink></p>

      <section v-else-if="isRecords" class="panel workbench-data" aria-label="数据表">
        <div class="panel-heading"><h2>数据表</h2></div>
        <div class="workbench-filters" role="search" aria-label="记录筛选">
          <label class="filter-keyword">关键词
            <span class="filter-search"><UiIcon name="search" :size="16" /><input v-model="search" type="search" aria-label="搜索记录" placeholder="流水号、名称或编码"></span>
          </label>
          <label v-if="kinds.length">记录类型
            <select :value="selectedKind" aria-label="记录类型" @change="updateFilter('kind', $event)">
              <option value="">全部类型</option>
              <option v-for="kind in kinds" :key="kind" :value="kind">{{ kind }}</option>
            </select>
          </label>
          <label v-if="statuses.length">状态
            <select :value="selectedStatus" aria-label="记录状态" @change="updateFilter('status', $event)">
              <option value="">全部状态</option>
              <option v-if="selectedStatuses.length > 1" :value="selectedStatus">{{ selectedStatuses.join(' / ') }}</option>
              <option v-for="status in statuses" :key="status" :value="status">{{ status }}</option>
            </select>
          </label>
          <template v-if="recordDates.size">
            <label>更新起日<input v-model="dateFrom" type="date" :max="dateTo || undefined" :aria-invalid="dateInvalid || undefined"></label>
            <label>更新止日<input v-model="dateTo" type="date" :min="dateFrom || undefined" :aria-invalid="dateInvalid || undefined"></label>
          </template>
          <button type="button" class="button compact filter-reset" :disabled="!isFiltered" @click="clearFilters">清除筛选</button>
          <p v-if="dateInvalid" class="filter-error" role="alert">更新止日须在起日当天或之后。</p>
        </div>
        <div v-if="tableRows.length" class="table-scroll">
          <table class="workbench-table">
            <thead><tr><th scope="col">{{ scoped ? '记录 / 流水号' : '记录' }}</th><th scope="col">类型</th><th scope="col">状态</th><th scope="col">更新时间</th><th scope="col">操作</th></tr></thead>
            <tbody><tr v-for="row in tableRows" :key="row.id">
              <td class="number-cell"><button type="button" class="record-title" @click="selectRow(row)">{{ row.title }}</button><small v-if="row.serialNo" class="document-serial">{{ row.serialNo }}</small><small v-if="row.code !== row.serialNo">{{ row.code }}</small></td>
              <td>{{ row.kind }}</td><td><span class="state workbench-status" :class="tone(row.status)">{{ row.status }}</span></td>
              <td>{{ row.at ? time(row.at) : '—' }}</td>
              <td><button type="button" class="button compact row-detail-action" @click="selectRow(row)">查看详情<span class="visually-hidden"> · {{ row.title }}</span></button></td>
            </tr></tbody>
          </table>
        </div>
        <p v-else class="empty">{{ rows.length ? '没有匹配的记录。' : '当前范围内暂无记录。' }}</p>
        <footer class="workbench-table-footer">
          <span role="status">{{ visible.length }} 条记录<span v-if="isFiltered"> / 共 {{ rows.length }} 条</span></span>
          <div v-if="pageCount > 1" class="workbench-pages" aria-label="分页">
            <button class="button compact" :disabled="page === 1" @click="page--">上一页</button><span>{{ page }} / {{ pageCount }}</span>
            <button class="button compact" :disabled="page === pageCount" @click="page++">下一页</button>
          </div>
        </footer>
        <p v-if="route.query.record && !detail" class="empty" role="status">当前范围内找不到指定的记录。</p>
      </section>

      <template v-else-if="isStats">
        <div class="workbench-metrics" aria-label="关键指标">
          <RouterLink v-for="stat in stats" :key="stat.label" :to="pathTo(moduleKey, 'records', { kind: stat.kind, status: stat.status?.join('|') })" class="workbench-metric">
            <span class="metric-symbol"><UiIcon :name="stat.icon" :size="18" /></span>
            <span><small>{{ stat.label }}</small><strong>{{ stat.count }}</strong></span><UiIcon name="chevron" :size="16" />
          </RouterLink>
        </div>
        <div class="workbench-dashboard">
          <section class="panel workbench-distribution">
            <div class="panel-heading"><h2>{{ moduleKey === 'foundation' ? '类型分布' : (desk.distributionKind ?? '') + '状态分布' }}</h2><span>{{ distributionRows.length }} 条</span></div>
            <div v-if="distributionRows.length" class="distribution-content">
              <div class="distribution-bar" aria-hidden="true">
                <span v-for="([label, count], index) in distribution" :key="label" :style="{ flex: count, background: colors[index % colors.length] }"></span>
              </div>
              <RouterLink v-for="([label, count], index) in distribution" :key="label"
                :to="pathTo(moduleKey, 'records', moduleKey === 'foundation' ? { kind: label } : { status: label, kind: desk.distributionKind })" class="distribution-label">
                <i :style="{ background: colors[index % colors.length] }"></i><span>{{ label }}</span><strong>{{ count }}</strong>
              </RouterLink>
            </div>
            <p v-else class="empty">暂无可统计记录。</p>
          </section>
          <section class="panel workbench-recent">
            <div class="panel-heading"><h2>{{ recent.some((row) => row.at) ? '最近更新' : '记录一览' }}</h2><RouterLink class="button compact" :to="pathTo(moduleKey, 'records')">全部记录</RouterLink></div>
            <div v-if="recent.length" class="recent-list">
              <button v-for="row in recent" :key="row.id" type="button" @click="selectRow(row)">
                <span><strong>{{ row.title }}</strong><small>{{ row.kind }} · {{ row.code }}</small></span>
                <span class="state workbench-status" :class="tone(row.status)">{{ row.status }}</span><UiIcon name="chevron" :size="15" />
              </button>
            </div>
            <p v-else class="empty">暂无记录。</p>
          </section>
        </div>
        <section v-if="desk.tools?.length" class="panel workbench-actions">
          <div class="panel-heading"><h2>业务入口</h2></div>
          <div class="workbench-action-grid">
            <RouterLink v-for="entry in desk.tools" :key="entry.title" :to="pathTo(moduleKey, entry.page, entry.query)">
              <div><strong>{{ entry.title }}</strong><p>{{ entry.description }}</p></div><UiIcon name="chevron" :size="18" />
            </RouterLink>
          </div>
        </section>
      </template>
      <SubmissionDialog :open="newOpen && Boolean(canCreate)" :title="'新建 · ' + module.title" @close="closeNew">
        <div class="workbench-action-grid">
          <RouterLink v-for="entry in actions" :key="entry.title" :to="pathTo(moduleKey,entry.page,entry.query)" @click="newOpen = false">
            <div><strong>{{ entry.title }}</strong><p>{{ entry.description }}</p></div><UiIcon name="chevron" :size="18" />
          </RouterLink>
        </div>
      </SubmissionDialog>
      <RecordDialog :open="Boolean(detail) && !newOpen" title="记录详情" @close="selectRow()">
        <div v-if="detail" class="record-detail">
          <DocumentContext v-if="scoped" :project="project" :area="area" :serial="detail.serialNo" />
          <div class="record-detail-title"><div><small>{{ detail.kind }}<template v-if="detail.code !== detail.serialNo"> · {{ detail.code }}</template></small><h3>{{ detail.title }}</h3></div><span class="state workbench-status" :class="tone(detail.status)">{{ detail.status }}</span></div>
          <dl v-if="detail.fields?.length" class="record-detail-fields">
            <template v-for="[label, value] in detail.fields" :key="label"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></template>
          </dl>
          <div v-if="detail.items?.length" class="record-detail-group">
            <h4>需求明细</h4>
            <article v-for="(item, index) in detail.items" :key="index" class="version">
              <strong>{{ item.label }}</strong>
              <dl class="record-detail-fields">
                <template v-for="[label, value] in item.values" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></template>
              </dl>
            </article>
          </div>
          <div v-if="detail.events?.length" class="record-detail-group">
            <h4>审批流转</h4>
            <ol class="event-list"><li v-for="(event, index) in detail.events" :key="index">
              <time :datetime="event.at">{{ time(event.at) }}</time><strong>{{ event.label }}</strong><p v-if="event.note">{{ event.note }}</p>
            </li></ol>
          </div>
          <div v-if="detail.links?.length" class="record-detail-group">
            <h4>关联数据与操作</h4>
            <div class="actions">
              <RouterLink v-for="entry in detail.links" :key="entry.label" class="button compact" :to="pathTo(entry.module, entry.page, entry.query)">{{ entry.label }} <UiIcon name="upRight" :size="14" /></RouterLink>
            </div>
          </div>
        </div>
      </RecordDialog>
    </div>
  </main>
</template>
