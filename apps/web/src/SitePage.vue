<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ModuleHeader from './ModuleHeader.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import DocumentContext from './DocumentContext.vue';
import RecordDialog from './RecordDialog.vue';
import { fieldMode, permitted } from './session';
import { nextApproval, type Approval } from './approval';
import { read, siteWrite, write, type SiteEvidence } from './api';
import SiteEvidenceInput from './SiteEvidenceInput.vue';
import EvidenceFiles from './EvidenceFiles.vue';
import SiteReleaseScope from './SiteReleaseScope.vue';
import { modules } from './navigation';
import { useDesignScope, type DesignModel, type DesignStatus } from './design';
import DesignScopeBar from './DesignScopeBar.vue';
import './design.css';

type Progress = { percent: number; note: string | null; updatedAt: string; eventId?: string };
type ReleaseKey = { id: string; serialNo?: string | null; code: string; title: string; version: number; status: DesignStatus };
type Component = { id: string; code: string; name: string; modelVersionId: string };
type Release = ReleaseKey & { drawingName: string | null; siteProgress: Progress | null; models: { modelVersion: Pick<DesignModel, 'id' | 'name' | 'modelCode' | 'version'> }[] };
type Issue = { id: string; serialNo?: string | null; title: string; description: string | null; evidence?:SiteEvidence[]; sender: string | null; source: 'PC' | 'MOBILE' | 'CLASH_DEMO'; status: 'OPEN' | 'IN_PROGRESS' | 'VERIFYING' | 'RESOLVED'; revisionTask?: {id:string;code:string;title:string;submissions?:ReleaseKey[]}; activity?: {id:string;status:string}; resolution: string | null; deliverable: ReleaseKey; component: Component | null };

const props = defineProps<{ channel: 'construction' | 'mobile'; pageKey: string }>();
const navigation = computed(() => modules.find(({ key }) => key === props.channel)!);
const items = computed(() => navigation.value.pages.filter(([key]) => key !== 'sync'));
const route = useRoute();
const router = useRouter();
const dedicated = computed(() => route.query.mode === 'submit');
const heading = computed(() => dedicated.value && props.channel === 'construction'
  ? props.pageKey === 'progress' ? '登记施工进度' : '登记现场问题'
  : props.pageKey==='model'?'发布模型与图纸':items.value.find(([key]) => key === props.pageKey)?.[1] ?? navigation.value.title);

const { projects, areas, project, area, isScopeLoading, scopeError, changeProject, changeArea, loadScope } = useDesignScope();
const sitePath = computed(() => project.value && area.value ? 'site/' + encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) : '');
const releases = ref<Release[]>([]);
const currentReleases = computed(()=>releases.value.filter(row=>row.status==='PUBLISHED'));
const progressUpdates = ref<{id:string;releaseId:string;serialNo:string;percent:number}[]>([]);
const revisionOpen=ref(false), revisionAssignee=ref(''), revisionRequirements=ref(''), revisionDelivery=ref('');
const revisionPeople=ref<{id:string;name:string;username:string}[]>([]);
const designProgress = ref({ reviewing: 0, published: 0 });
const issues = ref<Issue[]>([]);
const components = ref<Component[]>([]);
const selectedRelease = ref('');
const selected = computed(() => releases.value.find(({ id }) => id === selectedRelease.value));
const loading = ref(false);
const error = ref('');
const componentError = ref('');
const working = ref(false);
const canWrite = computed(() => permitted(props.channel === 'mobile' ? 'field.write' : 'site.write', project.value, area.value,
  props.channel === 'mobile' ? 'mobile/submit' : props.pageKey === 'progress' ? 'construction/progress' : 'construction/issues',true));
const descriptionMode = computed(() => fieldMode('site.description',project.value,area.value));
const editError = ref('');
const saved = ref('');
const revision = ref(0);

const title = ref('');
const description = ref('');
const componentId = ref('');
const percent = ref(0);
const progressNote = ref('');
const progressSource=ref<'MANUAL'|'IMPORT'>('MANUAL');
const issuesFiles=ref<File[]>([]);
const progressFiles=ref<File[]>([]);
const rectifyFiles=ref<File[]>([]);
const evidenceMode=computed(()=>fieldMode('site.evidence',project.value,area.value));
const progressNoteMode=computed(()=>fieldMode('site.progressNote',project.value,area.value));
const resolutionMode=computed(()=>fieldMode('site.resolution',project.value,area.value));
const mayImport=computed(()=>permitted('site.write',project.value,area.value,'construction/sync',true));
const processing = ref('');
const resolution = ref('');
const issueForm = ref(dedicated.value && ['submit','issues'].includes(props.pageKey));
const progressEditing = ref(dedicated.value && props.pageKey === 'progress');
const releaseDetail = ref('');
const viewedRelease = computed(() => releases.value.find(({id})=>id===releaseDetail.value));
const selectedIssueId = ref('');
const issue = computed(() => issues.value.find(({ id }) => id === selectedIssueId.value));
function chooseIssue(id: string) {
  selectedIssueId.value = id;
  if (!id && route.query.issue) void router.replace({ query: { ...route.query, issue: undefined } });
  processing.value = '';
  rectifyFiles.value=[];
  editError.value = '';
}
function closeRelease() {
  releaseDetail.value = '';
  if (route.query.release) void router.replace({ query: { ...route.query, release: undefined } });
}
const canRegister = computed(() => (props.channel === 'mobile' && ['submit','feedback'].includes(props.pageKey))
  || (props.channel === 'construction' && (props.pageKey === 'issues' || props.pageKey === 'clash')));
const showClash = computed(() => props.pageKey === 'clash' && project.value === 'CW-DEMO-01' && area.value === 'SOUTH-A01');
const shouldShowFiles = computed(() => ['files','home','model'].includes(props.pageKey));
const showIssues = computed(() => ['issues','feedback','submit'].includes(props.pageKey));
const issueFilter=ref(typeof route.query.status==='string'?route.query.status:'');
const issueSearch=ref('');
const visibleIssues = computed(() => issues.value.filter(row=>
  (props.channel!=='mobile' || row.source==='MOBILE') && (!issueFilter.value || row.status===issueFilter.value)
  && (!issueSearch.value.trim() || [row.title,row.serialNo,row.deliverable.title].join(' ').toLowerCase().includes(issueSearch.value.trim().toLowerCase()))));
const sourceLabel = { PC: 'PC 登记', MOBILE: '移动端反馈', CLASH_DEMO: '冲突样例' };
const statusLabel = { OPEN: '待处理', IN_PROGRESS: '处理中', VERIFYING: '待复核', RESOLVED: '已处理' };

const linkedRelease=computed(()=>typeof route.query.release==='string' && route.query.project===project.value && route.query.area===area.value?route.query.release:'');
watch([sitePath, revision,linkedRelease], async ([path, ,linked], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  releases.value = [];
  progressUpdates.value=[];
  issues.value = [];
  components.value = [];
  selectedRelease.value = '';
  processing.value = '';
  selectedIssueId.value = '';
  releaseDetail.value = '';
  error.value = '';
  editError.value = '';
  saved.value = '';
  loading.value = Boolean(path);
  if (!path) return;
  try {
    const result = await read<{ releases: Release[]; issues: Issue[]; progressUpdates:typeof progressUpdates.value; design: {reviewing:number;published:number} }>(path+(linked?'?release='+encodeURIComponent(linked):''), controller.signal);
    if (controller.signal.aborted) return;
    releases.value = result.releases;
    progressUpdates.value=result.progressUpdates;
    designProgress.value = result.design;
    issues.value = result.issues;
    if (typeof route.query.issue === 'string') selectedIssueId.value = route.query.issue;
    const requested = result.releases.find(({ id }) => id === linked);
    const remembered = sessionStorage.getItem('site-release:' + path);
    selectedRelease.value = requested?.id ?? (dedicated.value && result.releases.length > 1
      ? '' : result.releases.find(({ id }) => id === remembered)?.id ?? result.releases[0]?.id ?? '');
    if (requested && !dedicated.value) releaseDetail.value = requested.id;
  } catch (reason) {
    if (!controller.signal.aborted) error.value = (reason as Error).message;
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}, { immediate: true });

watch([sitePath, selectedRelease], async ([path, id], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  componentId.value = '';
  components.value = [];
  componentError.value = '';
  percent.value = selected.value?.siteProgress?.percent ?? 0;
  progressNote.value = selected.value?.siteProgress?.note ?? '';
  if (!path || !id) return;
  sessionStorage.setItem('site-release:' + path, id);
  if (!canRegister.value) return;
  try {
    const rows = await read<Component[]>(path + '/releases/' + encodeURIComponent(id) + '/components', controller.signal);
    if (!controller.signal.aborted) components.value = rows;
  } catch (reason) {
    if (!controller.signal.aborted) componentError.value = (reason as Error).message;
  }
});

function closeForm() {
  issueForm.value = false; progressEditing.value = false; editError.value = '';
  issuesFiles.value=[];progressFiles.value=[];progressSource.value='MANUAL';
  if (dedicated.value) void router.replace({ query: { ...route.query, mode: undefined } });
}
function openIssue() {
  editError.value = '';
  saved.value = '';
  if (props.pageKey === 'clash') {
    title.value = '样例：面板与立柱空间冲突';
    description.value = '模拟冲突，用于演练从结果转现场问题。';
  } else {
    title.value = '';
    description.value = '';
  }
  issueForm.value = true;
}

async function saveIssue() {
  if (!selected.value || working.value) return;
  working.value = true;
  editError.value = '';
  saved.value = '';
  try {
    const result = await siteWrite<Issue>(sitePath.value + '/issues', 'POST', {
      releaseId: selected.value.id,
      componentId: componentId.value || undefined,
      title: title.value,
      description: description.value,

      source: props.channel === 'mobile' ? 'MOBILE' : props.pageKey === 'clash' ? 'CLASH_DEMO' : 'PC',
    },issuesFiles.value);
    issues.value = [result, ...issues.value];
    closeForm();
    saved.value = props.channel === 'mobile' ? '反馈已提交，可在「我的反馈」查看。' : '现场问题已登记。';
    if (showIssues.value) chooseIssue(result.id);
  } catch (reason) {
    editError.value = (reason as Error).message;
  } finally {
    working.value = false;
  }
}

async function setIssueStatus(issue: Issue, status: 'IN_PROGRESS' | 'VERIFYING') {
  if (working.value) return;
  working.value = true;
  editError.value = '';
  saved.value = '';
  try {
    const result = await siteWrite<Issue & {approval?:Approval}>(sitePath.value + '/issues/' + issue.id, 'PATCH', { status, resolution: status === 'VERIFYING' ? resolution.value : undefined },status==='VERIFYING'?rectifyFiles.value:[]);
    rectifyFiles.value=[];
    issues.value = issues.value.map((entry) => entry.id === result.id ? result : entry);
    processing.value = '';
    saved.value = status === 'VERIFYING' ? '整改结果已送审。'+(nextApproval(result.approval)?' 当前办理 · '+nextApproval(result.approval):'') : '已开始处理。';
  } catch (reason) {
    editError.value = (reason as Error).message;
  } finally {
    working.value = false;
  }
}

async function prepareRevision(item: Issue) {
  editError.value='';revisionAssignee.value='';revisionRequirements.value=item.description??item.title;revisionDelivery.value='提交修订模型或图纸并完成成果发布。';
  revisionOpen.value=true;
  try {revisionPeople.value=await read<typeof revisionPeople.value>(sitePath.value+'/revision-assignees');}
  catch(problem){editError.value=(problem as Error).message;}
}
async function reviseIssue(item: Issue) {
  if (working.value) return;
  working.value = true; editError.value = '';
  try {
    const task = await write<{ id: string; code: string; title: string }>(sitePath.value + '/issues/' + item.id + '/revise', 'POST', {assigneeId:revisionAssignee.value,requirements:revisionRequirements.value,deliverableRequirements:revisionDelivery.value});
    revisionOpen.value=false;
    issues.value = issues.value.map((row) => row.id === item.id ? { ...row, revisionTask: task } : row);
    saved.value = '已关联设计修订任务。新版发布后可提交整改复核。';
  } catch (reason) { editError.value = (reason as Error).message; }
  finally { working.value = false; }
}
async function saveProgress() {
  const id = selected.value?.id;
  if (!id || selected.value?.status!=='PUBLISHED' || working.value) return;
  working.value = true;
  editError.value = '';
  saved.value = '';
  try {
    const result = await siteWrite<{ id: string }>(sitePath.value + '/progress', 'POST', { releaseId: id, percent: Number(percent.value), note: progressNoteMode.value==='edit'?progressNote.value:undefined,source:mayImport.value?progressSource.value:'MANUAL' },progressFiles.value);
    await router.push({ path: '/modules/construction/activity', query: { project: project.value, area: area.value, record: result.id, release:id } });
  } catch (reason) {
    editError.value = (reason as Error).message;
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <main class="main">
    <div class="content">
      <ModuleHeader :module="channel" :title="heading" :description="dedicated ? '选择一项已发布成果，填写本次提交内容。' : channel === 'mobile' ? '查看发布文件、进度与反馈处理结果。' : '按项目和区域跟踪发布成果、施工进度和现场问题。'" :project="project" :area="area" :submit="dedicated || pageKey === 'submit'">
        <button v-if="canWrite && canRegister && pageKey !== 'clash'" class="button primary compact" :disabled="working || loading || !releases.length" @click="openIssue">{{ channel === 'mobile' ? '新建反馈' : '新增现场问题' }}</button>
        <button v-if="canWrite && channel === 'construction' && pageKey === 'progress'" class="button primary compact" :disabled="working || loading || !releases.length" @click="progressEditing = true">登记施工进度</button>
      </ModuleHeader>
      <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="isScopeLoading || working" @project="changeProject" @area="changeArea" />
      <SiteReleaseScope v-if="!isScopeLoading && !loading && !scopeError" :project="project" :area="area" :release="selected ?? currentReleases[0]" />
      <div v-if="scopeError || error" class="notice" role="alert">{{ scopeError || error }}
        <button @click="scopeError ? loadScope() : revision++">重试</button>
      </div>
      <p v-else-if="isScopeLoading || loading" class="notice" role="status">正在读取现场数据…</p>
      <p v-else-if="!sitePath" class="notice">请先选择已有区域的项目。</p>
      <template v-else>
        <p v-if="saved" class="saved" role="status">{{ saved }}</p>
        <p v-if="editError" class="form-message" role="alert">{{ editError }}</p>

        <section v-if="channel === 'mobile' && ['home','progress'].includes(pageKey)" class="panel">
          <div class="panel-heading"><h2>区域设计进度</h2></div>
          <p class="empty">已发布 {{ designProgress.published }} 项 · 审核或待发布 {{ designProgress.reviewing }} 项</p>
        </section>
        <template v-if="shouldShowFiles || pageKey === 'progress'">
          <section class="panel">
            <div class="panel-heading"><h2>{{ pageKey === 'progress' ? '发布版施工进度' : '已发布成果' }}</h2></div>
            <p v-if="!releases.length" class="empty">该区域暂无已发布成果。</p>
            <div v-else class="table-scroll"><table role="table" class="phone-records">
              <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">流水号</th><th role="columnheader" scope="col">成果版本</th><th role="columnheader" scope="col">已复核生效进度</th><th role="columnheader" v-if="pageKey==='progress'" scope="col">待复核提交值</th><th role="columnheader" scope="col">操作</th></tr></thead>
              <tbody role="rowgroup"><tr role="row" v-for="entry in releases" :key="entry.id">
                <td role="cell" class="document-serial">{{ entry.serialNo }}</td><td role="cell" data-phone-title>{{ entry.title }} · V{{ entry.version }} <small v-if="entry.status==='SUPERSEDED'">历史发布版</small></td>
                <td role="cell" data-phone-label="已复核生效进度">{{ entry.siteProgress ? entry.siteProgress.percent + '%' : '待登记' }}</td>
                <td role="cell" data-phone-wide data-phone-label="待复核提交值" v-if="pageKey==='progress'"><RouterLink v-for="item in progressUpdates.filter(i=>i.releaseId===entry.id)" :key="item.id" class="button compact" :to="{path:'/modules/construction/activity',query:{project,area,record:item.id,release:entry.id}}">{{item.percent}}% · {{item.serialNo}}</RouterLink><span v-if="!progressUpdates.some(i=>i.releaseId===entry.id)">—</span></td>
                <td role="cell"><button type="button" class="button compact" @click="releaseDetail=entry.id">查看详情</button></td>
              </tr></tbody>
            </table></div>
          </section>
          <RecordDialog :open="Boolean(viewedRelease) && !progressEditing" title="发布成果详情" @close="closeRelease">
            <div v-if="viewedRelease" class="record-detail">
              <DocumentContext :project="project" :area="area" :serial="viewedRelease.serialNo" />
              <h3>{{ viewedRelease.title }} · V{{ viewedRelease.version }}</h3>
              <p>当前施工进度 <strong>{{ viewedRelease.siteProgress ? viewedRelease.siteProgress.percent + '%' : '待登记' }}</strong></p>
              <p v-if="viewedRelease.siteProgress?.note">{{ viewedRelease.siteProgress.note }}</p>
              <div class="actions">
                <RouterLink v-for="{ modelVersion } in viewedRelease.models" :key="modelVersion.id" class="button compact"
                  :to="{ path: '/modules/bim/viewer', query: { project, area, model: modelVersion.id } }">{{ modelVersion.name }} · V{{ modelVersion.version }}</RouterLink>
                <a v-if="viewedRelease.drawingName" class="button compact" :href="'/api/v1/design/' + sitePath.slice(5) + '/submissions/' + viewedRelease.id + '/drawing'">下载图纸</a>
                <RouterLink v-if="permitted('design.read',project,area)" class="button compact" :to="{ path: '/modules/workflow/records', query: { project, area, record: 'release:' + viewedRelease.id } }">查看发布记录</RouterLink>
                <button v-if="channel === 'construction' && pageKey === 'progress' && canWrite && viewedRelease.status==='PUBLISHED'" type="button" class="button primary" @click="selectedRelease=viewedRelease.id; progressEditing=true">登记此成果进度</button>
              </div>
            </div>
          </RecordDialog>
        </template>

        <SubmissionDialog :open="Boolean(releases.length && channel === 'construction' && pageKey === 'progress' && progressEditing && canWrite)" title="登记施工进度" :project="project" :area="area" :busy="working" :error="editError" @close="closeForm">
          <form class="record-form" @submit.prevent="saveProgress">
            <SiteEvidenceInput v-if="evidenceMode==='edit'" v-model="progressFiles" :busy="working"/>
            <fieldset class="design-fieldset" :disabled="working">
              <div class="form-fields">
                <label>发布成果<select v-model="selectedRelease" required>
                  <option value="" disabled>请选择成果版本</option><option v-for="entry in currentReleases" :key="entry.id" :value="entry.id">{{ entry.serialNo }} · {{ entry.title }} V{{ entry.version }}</option>
                </select></label>
                <label>进度（%）<input type="number" min="0" max="100" required v-model.number="percent"></label>
                <label v-if="progressNoteMode==='edit'">进度说明（选填）<input maxlength="400" v-model.trim="progressNote"></label>
                <label v-if="mayImport">进度来源<select v-model="progressSource"><option value="MANUAL">现场登记</option><option value="IMPORT">接收外部进度</option></select></label>
              </div>
              <div class="actions"><button class="button primary" type="submit">保存进度</button>
                <button class="button" type="button" @click="closeForm">取消</button></div>
            </fieldset>
          </form>
        </SubmissionDialog>
        <section v-if="pageKey === 'clash'" class="panel">
          <div class="panel-heading"><h2>模拟冲突结果</h2><span class="state pending">本地样例</span></div>
          <div class="record-form">
            <p>{{ showClash ? '样例：面板与立柱空间冲突' : '该区域暂无冲突样例。样例在幕墙示例项目的南立面 A-01。' }}</p>
            <button v-if="showClash && selected" class="button primary" :disabled="working" @click="openIssue">转为现场问题</button>
          </div>
        </section>
        <SubmissionDialog :open="Boolean(canRegister && canWrite && issueForm && releases.length)" :title="channel === 'mobile' ? '新建现场反馈' : '登记现场问题'" :project="project" :area="area" :busy="working" :error="editError" @close="closeForm">
          <form class="record-form" @submit.prevent="saveIssue">
            <SiteEvidenceInput v-if="evidenceMode==='edit'" v-model="issuesFiles" :busy="working"/>
            <fieldset class="design-fieldset" :disabled="working">
              <div class="form-fields">
                <label>问题标题<input required maxlength="80" v-model.trim="title"></label>
                <label>发布成果<select v-model="selectedRelease" required>
                  <option value="" disabled>请选择成果版本</option><option v-for="entry in currentReleases" :key="entry.id" :value="entry.id">{{ entry.serialNo }} · {{ entry.title }} V{{ entry.version }}</option>
                </select></label>
              </div>
              <label v-if="descriptionMode === 'edit'" class="review-note">问题描述<textarea rows="3" maxlength="800" v-model.trim="description"></textarea></label>
              <details v-if="components.length || componentError" class="optional-component">
                <summary>{{ componentId ? '已关联构件' : '关联模型构件（选填）' }}</summary>
                <label class="review-note">关联构件
                  <select class="site-select" v-model="componentId">
                    <option value="">仅关联成果版本</option>
                    <option v-for="entry in components" :key="entry.id" :value="entry.id">{{ entry.code }} · {{ entry.name }}</option>
                  </select>
                </label>
                <p v-if="componentError" class="form-message">{{ componentError }}</p>
              </details>
              <div class="actions"><button type="submit" class="button primary">{{ channel === 'mobile' ? '提交反馈' : '保存问题' }}</button>
                <button type="button" class="button" @click="closeForm">取消</button></div>
            </fieldset>
          </form>
        </SubmissionDialog>
        <template v-if="showIssues">
          <RecordDialog :open="Boolean(issue) && !issueForm && !processing && !revisionOpen" title="现场问题详情" @close="chooseIssue('')">
            <div v-if="issue" class="record-detail">
              <DocumentContext :project="project" :area="area" :serial="issue.serialNo" />
              <h3>{{ issue.title }} · {{ statusLabel[issue.status] }}</h3>
              <p class="file-label">{{ sourceLabel[issue.source] }} · {{ issue.deliverable.title }} V{{ issue.deliverable.version }}{{ issue.sender ? ' · ' + issue.sender : '' }}</p>
              <p v-if="issue.description" class="issue-copy">{{ issue.description }}</p>
              <div class="actions">
                <RouterLink class="button compact" :to="{ path: '/modules/construction/model', query: { project, area, release:issue.deliverable.id } }">查看关联成果</RouterLink>
                <RouterLink v-if="issue.component" class="button compact"
                  :to="{ path: '/modules/bim/viewer', query: { project, area, model: issue.component.modelVersionId, part: issue.component.code } }">定位构件 · {{ issue.component.code }}</RouterLink>
              </div>
              <p v-if="issue.resolution" class="issue-copy"><strong>处理结果</strong> {{ issue.resolution }}</p>
              <EvidenceFiles :files="issue.evidence" :base="sitePath+'/evidence/issue/'+issue.id"/>
              <div v-if="channel === 'construction' && canWrite" class="actions issue-actions">
                <button v-if="issue.status === 'OPEN'" class="button primary" :disabled="working" @click="setIssueStatus(issue,'IN_PROGRESS')">开始处理</button>
                <button v-if="issue.status === 'IN_PROGRESS' && processing !== issue.id && resolutionMode==='edit'" class="button primary" :disabled="working" @click="processing = issue.id; resolution = ''; editError = ''">填写处理结果</button>
                <button v-if="issue.status === 'IN_PROGRESS' && !issue.revisionTask" class="button compact" :disabled="working" @click="prepareRevision(issue)">发起设计修订</button>
              </div>
              <div v-if="issue.revisionTask" class="actions">
                <RouterLink class="button compact" v-if="permitted('design.read',project,area)" :to="{path:'/modules/workflow/tasks',query:{project,area,task:issue.revisionTask.id}}">修订任务 · {{issue.revisionTask.title}}</RouterLink>
                <span v-else>修订任务 · {{issue.revisionTask.title}}</span>
                <RouterLink v-for="version in issue.revisionTask.submissions" :key="version.id" class="button compact" :to="{path:'/modules/construction/model',query:{project,area,release:version.id}}">修订成果 V{{version.version}} · {{version.status==='PUBLISHED'?'现行':'历史'}}</RouterLink>
              </div>
              <div v-if="channel === 'construction' && issue.activity" class="actions">
                <RouterLink class="button compact" :to="{path:'/modules/construction/activity',query:{project,area,record:issue.activity.id,release:issue.deliverable.id}}">查看整改复核 · {{issue.activity.status==='APPROVED'?'已通过':issue.activity.status==='PENDING'?'待复核':'已退回或拒绝'}}</RouterLink>
              </div>
              <p v-if="editError" class="form-message" role="alert">{{ editError }}</p>
            </div>
          </RecordDialog>
          <SubmissionDialog :open="Boolean(issue && revisionOpen)" title="分发设计修订" :project="project" :area="area" :busy="working" :error="editError" @close="revisionOpen=false">
            <form v-if="issue" class="record-form" @submit.prevent="reviseIssue(issue)">
              <label class="review-note">设计负责人<select v-model="revisionAssignee" required><option disabled value="">请选择设计人员</option><option v-for="person in revisionPeople" :key="person.id" :value="person.id">{{person.name}} · {{person.username}}</option></select></label>
              <label class="review-note">任务要求<textarea v-model.trim="revisionRequirements" required rows="3"></textarea></label>
              <label class="review-note">交付要求<textarea v-model.trim="revisionDelivery" required rows="2"></textarea></label>
              <button class="button primary" :disabled="working || !revisionAssignee">分发修订任务</button>
            </form>
          </SubmissionDialog>
          <SubmissionDialog :open="Boolean(issue && processing)" title="提交整改复核" :project="project" :area="area" :busy="working" :error="editError" @close="processing = ''">
            <form v-if="issue" class="record-form" @submit.prevent="setIssueStatus(issue,'VERIFYING')">
              <p class="muted">关联现场问题 · {{ issue.serialNo }} · {{ issue.title }}</p>
              <label class="review-note">处理结果<textarea required maxlength="800" rows="3" v-model.trim="resolution"></textarea></label>
              <SiteEvidenceInput v-if="evidenceMode==='edit'" v-model="rectifyFiles" :busy="working"/>
              <button class="button primary" :disabled="working">提交复核</button>
              <button class="button" type="button" :disabled="working" @click="processing = ''">取消</button>
            </form>
          </SubmissionDialog>
          <section class="panel">
            <div class="panel-heading"><h2>现场问题列表</h2><div class="actions"><input v-model="issueSearch" type="search" aria-label="搜索现场问题" placeholder="标题、流水号或成果">
              <select v-model="issueFilter" aria-label="现场问题状态"><option value="">全部状态</option><option v-for="(label,key) in statusLabel" :key="key" :value="key">{{label}}</option></select></div></div>
            <p v-if="selectedIssueId && !issue" class="notice">当前范围内找不到所选问题。</p>
            <p v-if="!visibleIssues.length" class="empty">暂无记录。</p>
            <div v-else class="table-scroll"><table role="table" class="phone-records">
              <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">流水号</th><th role="columnheader" scope="col">问题</th><th role="columnheader" scope="col">来源</th><th role="columnheader" scope="col">状态</th><th role="columnheader" scope="col">操作</th></tr></thead>
              <tbody role="rowgroup"><tr role="row" v-for="entry in visibleIssues" :key="entry.id">
                <td role="cell" class="document-serial">{{ entry.serialNo }}</td><td role="cell" data-phone-title><strong>{{ entry.title }}</strong></td><td role="cell" data-phone-label="来源">{{ sourceLabel[entry.source] }}</td><td role="cell" data-phone-label="状态">{{ statusLabel[entry.status] }}</td>
                <td role="cell"><button type="button" class="button compact" @click="chooseIssue(entry.id)">查看详情</button></td>
              </tr></tbody>
            </table></div>
          </section>
        </template>
      </template>
    </div>
  </main>
</template>

<style scoped>
.site-select { min-width: 0; padding: 8px; border: 1px solid var(--line-strong); border-radius: 6px; color: var(--ink); background: #fff; font: inherit; }
.optional-component { margin-bottom: 12px; border: 1px solid var(--line); padding: 7px 10px; border-radius: 8px; max-width: 590px; }
.optional-component summary { cursor: pointer; color: var(--blue); }
.optional-component label { margin-top: 8px; }
.issue-copy { overflow-wrap: anywhere; white-space: pre-wrap; }
.issue-actions { margin-top: 10px; }
</style>
