<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { read, type Project, type ProjectSummary } from './api';
import { actionable } from './inbox-state';
import { kindName, type InboxApproval } from './approval';
import { designStatus, reflectWorkspaceScope } from './design';
import { showPage } from './session';
import UiIcon from './UiIcon.vue';
import WorkspaceAnalytics from './WorkspaceAnalytics.vue';
import './workspace.css';

const route = useRoute();
const router = useRouter();
const projects = ref<ProjectSummary[]>([]);
const current = ref('');
const workspace = ref<Project>();
const currentProject = computed(() => projects.value.find(project=>project.code===current.value));
const knownCovers: Record<string,string> = {
  '2026-TEST-01':'2026-test', 'BIM-TEST-01':'bim-delivery', 'CW-DEMO-01':'curtain-demo',
  'NORTH-A01':'north-facade', 'RVT-INTAKE-QA':'rvt-intake', 'TEST-01':'site-test',
};
const cover = computed(() => {
  const file = knownCovers[current.value];
  return file ? '/ui/project-covers/' + file + '.webp' : '/ui/facade-workspace.jpg';
});
const preferredArea = computed(()=> {
  if (route.query.area === '__ALL__') return undefined;
  const requested = typeof route.query.area==='string' ? route.query.area : sessionStorage.getItem('design-area:' + current.value);
  const visible = workspace.value?.areas ?? [];
  return visible.find(area=>area.code===requested)?.code ?? visible[0]?.code;
});
reflectWorkspaceScope(() => {
  const project = workspace.value;
  if (!project) return;
  const area = project.areas.find(({ code }) => code === preferredArea.value);
  return { project: project.code, projectName: project.name, area: area?.code, areaName: area?.name };
});
const databaseReady = ref(false);
const loading = ref(true);
const error = ref('');
let projectRequest: AbortController | undefined;
const tasks = computed(()=> actionable.value.filter(row=>row.project===current.value && (!preferredArea.value || row.area===preferredArea.value)));
const exceptions = computed(()=> (workspace.value?.overview.alerts??[]).filter(row=>!preferredArea.value || row.area===preferredArea.value));
const purchasingAlerts = ref<{area:{code:string};releaseId:string|null;alert:string|null}[]>([]);
const liveReleaseIds = ref<Set<string>>(new Set());
const purchaseWarningCount = computed(()=>purchasingAlerts.value.filter(row=>row.alert && row.releaseId && liveReleaseIds.value.has(row.releaseId)
  && (!preferredArea.value || row.area.code===preferredArea.value)).length);
function taskRoute(row: InboxApproval) {
  const query={project:row.project,area:row.area};
  return row.kind==='DESIGN_TASK' ? {path:'/modules/workflow/tasks',query:{...query,task:row.id}} :
    {name:'approval-detail',params:{id:row.id},query};
}
function alertRoute(row: NonNullable<Project['overview']['alerts']>[number]) {
  const query={project:current.value,area:row.area};
  return row.kind==='issue' ? {path:'/modules/construction/issues',query:{...query,issue:row.id,release:row.release}} :
    {path:'/modules/bim/records',query:{...query,job:row.id,status:'转换失败'}};
}
function pickArea(event:Event) {
  const code=(event.target as HTMLSelectElement).value;
  if(code!=='__ALL__')sessionStorage.setItem('design-area:'+current.value,code);
  void router.replace({query:{project:current.value,area:code}});
}

const areas = computed(() => workspace.value?.areas ?? []);
const versions = computed(() => areas.value.flatMap(area=>area.deliverables));
const activeVersions = computed(() => versions.value.filter(({status})=>status==='PUBLISHED'));
const reviewVersions = computed(() => versions.value.filter(({status})=>status==='IN_REVIEW' || status==='APPROVED'));
const modelCount = computed(() => areas.value.reduce((sum,area)=>sum+(area._count?.models ?? 0),0));
const intakeCount = computed(() => areas.value.reduce((sum,area)=>sum+(area._count?.rvtImports ?? 0),0));
const resultAreas = computed(() => areas.value.filter(({ deliverables }) => deliverables.length > 0));
const publishedAreas = computed(() => areas.value.filter(({deliverables})=>deliverables.some(({status})=>status==='PUBLISHED')).length);
const openIssues = computed(() => {
  const state = workspace.value?.overview.issues;
  return state ? state.OPEN + state.IN_PROGRESS + state.VERIFYING : 0;
});
const batches = computed(() => workspace.value?.overview.batches ?? []);

function areaLink(area?: string) {
  return { name:'project-areas', params:{ code:current.value }, query:{ area }, hash:area ? '#area-workspace' : '' };
}
function moduleLink(moduleKey: string, pageKey: string, area?: string): RouteLocationRaw | undefined {
  const inScope = area ? areas.value.filter(item=>item.code===area)
    : [...areas.value.filter(item=>item.code===preferredArea.value),...areas.value.filter(item=>item.code!==preferredArea.value)];
  const allowed = inScope.find(item=>showPage(moduleKey,pageKey,current.value,item.code));
  if (!allowed) return;
  return { name:'module', params:{moduleKey,pageKey}, query:{project:current.value,area:allowed.code} };
}
const workflowLink = computed(() => moduleLink('workflow','release') ?? moduleLink('workflow','tasks') ?? moduleLink('workflow','records'));
const constructionLink = computed(() => moduleLink('construction','dashboard') ?? moduleLink('construction','issues') ?? moduleLink('construction','progress') ?? moduleLink('construction','model'));
const progressLink = computed(() => {
  const area = workspace.value?.overview.progress?.deliverable.area.code;
  return area ? moduleLink('construction','progress',area) : undefined;
});
const stockLink = computed(() => moduleLink('materials','overview') ?? moduleLink('materials','stock') ?? moduleLink('procurement','receipts'));
const bimLink = computed(() => moduleLink('bim','records') ?? moduleLink('bim','models') ?? moduleLink('bim','viewer') ?? moduleLink('bim','convert'));
const phases = computed(() => [
  { key:'projects', icon:'zone', title:'项目与区域', status:areas.value.length + ' 个区域', to:areaLink(), detail:publishedAreas.value + ' 个区域已有发布成果' },
  { key:'bim', icon:'bim', title:'BIM 模型', status:modelCount.value + ' 个模型版本', to:bimLink.value, detail:intakeCount.value + ' 条 RVT 接收记录' },
  { key:'workflow', icon:'workflow', title:'设计与审批', status:activeVersions.value.length + ' 个已发布', to:workflowLink.value, detail:reviewVersions.value.length + ' 个待审核或发布' },
  { key:'construction', icon:'construction', title:'施工与反馈', status:openIssues.value + ' 条待闭环', to:constructionLink.value, detail:'模型、进度与现场问题' },
  { key:'materials', icon:'materials', title:'物料与库存', status:batches.value.length + ' 个入库批次', to:stockLink.value, detail:'查看库存或到货记录' },
  { key:'procurement', icon:'materials', title:'采购管理', status:'物料计划与验收', to:moduleLink('procurement','plan'), detail:'采购申请、验收和其他入库' },
].filter(({to})=>to));

async function pickProject(code: string) {
  projectRequest?.abort();
  const request = new AbortController();
  projectRequest = request;
  current.value = code;
  sessionStorage.setItem('workspace-project', code);
  workspace.value = undefined;
  purchasingAlerts.value=[];
  liveReleaseIds.value=new Set();
  error.value = '';
  loading.value = true;
  try {
    const project = await read<Project>('projects/' + encodeURIComponent(code), request.signal);
    if (!request.signal.aborted) workspace.value = project;
    if(showPage('materials','overview',code)) {
      read<{entries:typeof purchasingAlerts.value;releases:{id:string;status:string}[]}>('materials-overview/'+encodeURIComponent(code),request.signal)
        .then(result=>{if(!request.signal.aborted){purchasingAlerts.value=result.entries;liveReleaseIds.value=new Set(result.releases.filter(row=>row.status==='PUBLISHED').map(row=>row.id));}})
        .catch(()=>undefined);
    }
  } catch (reason) {
    if (!request.signal.aborted) error.value = (reason as Error).message;
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}

async function initialise() {
  loading.value = true;
  error.value = '';
  try {
    const [items, health] = await Promise.all([
      read<ProjectSummary[]>('projects'),
      read<{ status: string }>('health'),
    ]);
    projects.value = items;
    databaseReady.value = health.status === 'ok';
    const previous = typeof route.query.project === 'string' ? route.query.project : sessionStorage.getItem('workspace-project');
    const initial = items.find(({ code }) => code === previous) ?? items[0];
    if (initial) await pickProject(initial.code);
    else loading.value = false;
  } catch (reason) {
    databaseReady.value = false;
    error.value = (reason as Error).message;
    loading.value = false;
  }
}

function changeProject(event: Event) {
  const code = (event.target as HTMLSelectElement).value;
  void router.replace({ query: { project: code } });
  void pickProject(code);
}
watch(() => route.query.project, (code) => {
  if (typeof code === 'string' && code !== current.value && projects.value.some(project=>project.code===code)) void pickProject(code);
});
onMounted(async () => {
  await initialise();
  await nextTick();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
});
onUnmounted(() => {
  projectRequest?.abort();
});
</script>

<template>
  <main class="main workspace-page" id="overview">
    <div class="content">
      <section v-if="currentProject" class="dashboard-hero" aria-label="当前项目概况" :data-project="current">
        <img class="dashboard-cover" :key="cover" :src="cover" alt="" fetchpriority="high">
        <div class="hero-copy">
          <div class="hero-meta">
            <span class="hero-code">{{ currentProject.code }}</span>
            <span class="connection" :class="{ ready: databaseReady }"><i class="connection-dot" aria-hidden="true"></i>{{ databaseReady ? '数据库已连接' : '数据库未连接' }}</span>
          </div>
          <h1>{{ currentProject.name }}</h1>
          <div class="hero-actions">
            <label class="hero-picker" for="workspace-project"><span>当前项目</span>
              <select id="workspace-project" aria-label="当前项目" :value="current" @change="changeProject">
                <option v-for="project in projects" :key="project.code" :value="project.code">{{ project.name }}</option>
              </select>
            </label>
            <label class="hero-picker" for="workspace-area"><span>当前区域</span><select id="workspace-area" :value="preferredArea ?? '__ALL__'" @change="pickArea">
              <option value="__ALL__">全部可见区域</option><option v-for="item in areas" :key="item.code" :value="item.code">{{item.name}} · {{item.code}}</option>
            </select></label>
          </div>
        </div>
        <span class="cover-caption">建筑示意图</span>
      </section>
      <div v-if="error" class="notice" role="alert">{{ error }} <button @click="initialise">重试</button></div>
      <div v-else-if="loading" class="notice" role="status">正在读取项目数据…</div>
      <div v-else-if="!workspace" class="notice">暂无项目。<RouterLink class="button compact" to="/projects">项目与区域</RouterLink></div>
      <template v-else>
        <div class="workspace-focus">
          <section class="panel">
            <div class="panel-heading"><h2>我的待办 <span v-if="tasks.length" class="nav-badge">{{tasks.length}}</span></h2>
              <RouterLink class="section-link" :to="{name:'approvals',query:{project:current,area:preferredArea,view:'pending'}}">查看待办</RouterLink>
            </div>
            <p v-if="!tasks.length" class="empty">当前范围暂无待办。</p>
            <RouterLink v-for="row in tasks.slice(0,4)" :key="row.id" class="focus-row" :to="taskRoute(row)"><strong>{{row.title}}</strong>
              <small>{{kindName[row.kind] ?? row.kind}} · {{row.areaName}} · {{row.serialNo}}</small><UiIcon name="chevron" :size="14"/>
            </RouterLink>
          </section>
          <section class="panel">
            <div class="panel-heading"><h2>需要处理的异常</h2><span>{{exceptions.length + purchaseWarningCount}} 条</span></div>
            <p v-if="!exceptions.length && !purchaseWarningCount" class="empty">当前范围暂无待处理异常。</p>
            <RouterLink v-for="row in exceptions.slice(0,4)" :key="row.id" class="focus-row" :to="alertRoute(row)"><strong>{{row.title}}</strong>
              <small>{{row.kind==='issue'?'现场问题待闭环':'RVT 转换失败'}} · {{row.serialNo}}</small><UiIcon name="chevron" :size="14"/>
            </RouterLink>
            <RouterLink v-if="purchaseWarningCount" class="focus-row" :to="{path:'/modules/materials/overview',query:{project:current,area:preferredArea,alerts:'1'}}"><strong>采购与设计量偏差</strong><small>{{purchaseWarningCount}} 条物料待核对</small><UiIcon name="chevron" :size="14"/></RouterLink>
          </section>
        </div>
        <section class="panel workspace-flow" aria-label="项目业务入口">
          <div class="flow-header"><h2>项目业务入口</h2>
            <RouterLink class="button compact" :to="{ name:'workflow-map', query:{project:current,area:preferredArea} }">
              <UiIcon name="flow" :size="15" /> 系统整体流程
            </RouterLink>
          </div>
          <nav class="workspace-phase-list" aria-label="项目业务环节">
            <RouterLink v-for="entry in phases" :key="entry.key" :to="entry.to!" class="workspace-phase">
              <div><span class="phase-icon"><UiIcon :name="entry.icon" :size="16" /></span><strong>{{ entry.title }}</strong><UiIcon name="chevron" :size="13" /></div>
              <b>{{ entry.status }}</b><small>{{ entry.detail }}</small>
            </RouterLink>
          </nav>
        </section>

        <WorkspaceAnalytics :project="workspace" :progress-link="progressLink" />

        <div class="dashboard-columns">
          <section class="panel" id="deliverables">
            <div class="panel-heading">
              <h2 class="dashboard-section-heading"><UiIcon name="workflow" :size="18" />设计成果</h2>
              <span>{{ resultAreas.length }} 个区域有成果</span>
            </div>
            <p v-if="!resultAreas.length" class="empty">当前可见区域暂无设计成果。</p>
            <details v-for="area in resultAreas" :key="area.code" class="workspace-area-results">
              <summary><strong>{{ area.name }}</strong><small>{{ area.code }} · {{ area.deliverables.length }} 个版本</small></summary>
              <article v-for="version in area.deliverables" :key="version.code + '/' + version.version" class="version">
                <div class="version-line">
                  <strong>{{ version.title }} <span class="version-number">V{{ version.version }}</span></strong>
                  <span class="state" :class="version.status.toLowerCase()">{{ designStatus[version.status] }}</span>
                </div>
                <details v-for="{ modelVersion: model } in version.models" :key="model.modelCode + '/' + model.version">
                  <summary>{{ model.name }} V{{ model.version }} · {{ model.components.length }} 个构件</summary>
                  <div class="components">
                    <span v-for="component in model.components.slice(0, 12)" :key="component.code"><b>{{ component.code }}</b> {{ component.name }}</span>
                    <RouterLink v-if="model.components.length > 12 && moduleLink('bim','models',area.code)" class="section-link" :to="moduleLink('bim','models',area.code)!">在模型库查看全部 {{ model.components.length }} 个构件</RouterLink>
                  </div>
                </details>
              </article>
            </details>
          </section>
          <div class="dashboard-side">
            <section v-if="workspace.overview.canSeeStock || workspace.batches.length" class="panel" id="batches">
              <div class="panel-heading"><h2 class="dashboard-section-heading"><UiIcon name="materials" :size="18" />物料批次</h2>
              </div>
              <p v-if="!batches.length" class="empty">当前可见区域暂无已审批入库批次。</p>
              <div v-else class="table-scroll"><table>
                <thead><tr><th>批次 / 区域</th><th>物料</th><th>到货数量</th></tr></thead>
                <tbody><tr v-for="batch in batches.slice(0,6)" :key="batch.id">
                  <td><strong>{{ batch.batchCode }}</strong><small>{{ batch.area.name }}</small></td><td>{{ batch.materialName }}</td><td>{{ Number(batch.qty) }} {{ batch.unit }}</td>
                </tr></tbody>
              </table></div>
              <details v-if="workspace.batches.length" class="workspace-reference">
                <summary>项目参考批次 · {{ workspace.batches.length }} 条</summary>
                <div class="table-scroll"><table>
                  <thead><tr><th>批次</th><th>物料</th><th>到货数量</th></tr></thead>
                  <tbody><tr v-for="batch in workspace.batches" :key="batch.material.code + batch.code">
                    <td>{{ batch.code }}</td><td>{{ batch.material.name }}</td><td>{{ Number(batch.received) }} {{ batch.material.unit }}</td>
                  </tr></tbody>
                </table></div>
              </details>
            </section>
          </div>
        </div>
      </template>
    </div>
  </main>
</template>
