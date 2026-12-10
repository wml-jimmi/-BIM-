<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { read, siteWrite, write, type SiteEvidence } from './api';
import SiteEvidenceInput from './SiteEvidenceInput.vue';
import EvidenceFiles from './EvidenceFiles.vue';
import SiteReleaseScope from './SiteReleaseScope.vue';
import { useDesignScope } from './design';
import { permitted, fieldMode, showPage } from './session';
import { nextApproval, approvalState, kindName, type Approval, type Decision } from './approval';
import ApprovalPanel from './ApprovalPanel.vue';
import DesignScopeBar from './DesignScopeBar.vue';
import ModuleHeader from './ModuleHeader.vue';
import RecordDialog from './RecordDialog.vue';
import SubmissionDialog from './SubmissionDialog.vue';
import DocumentContext from './DocumentContext.vue';
import './operations.css';

type Kind = 'CLASH'|'SIMULATION'|'PROGRESS'|'RECTIFY'|'DAILY';
type Release = { id: string; serialNo?: string | null; title: string; code: string; version: number; status:string;drawingName?:string;models?:{modelVersion:{id:string;name:string;modelCode:string;version:number}}[] };
type Item = { id: string; serialNo?: string | null; kind: Kind; title: string; status: Approval['status']; source: string; issueId: string | null;
  release: Release; evidence?:SiteEvidence[]; data: { workStep?:string;workQuantity?:string;workDate?:string;workUnit?:string;detail?: string; steps?: { name: string; day: number }[]; componentCode?: string; percent?: number; note?: string; resolution?: string; date?:string; completed?:string; factors?:string } };
const props = defineProps<{ pageKey: string }>();
const route = useRoute();
const router = useRouter();
const { project, area, projects, areas, changeProject, changeArea, isScopeLoading, scopeError } = useDesignScope();
const scope = computed(() => ({ project: project.value, area: area.value }));
const base = computed(() => project.value && area.value ? encodeURIComponent(project.value) + '/areas/' + encodeURIComponent(area.value) : '');
const resource = computed(() => base.value ? 'site-activity/' + base.value : '');
const tab = ref<'all'|'clash'|'simulation'>('all');
const actionPage = computed(()=>props.pageKey==='activity' && tab.value!=='all'?tab.value:props.pageKey);
const kind = computed(() => ({ sync: 'PROGRESS', clash: 'CLASH', simulation: 'SIMULATION', daily:'DAILY' } as Record<string, Kind>)[actionPage.value]);
const evidence=ref<File[]>([]);
const date=ref(''), completed=ref(''), factors=ref('');
const chosenRelease=computed(()=>record.value?.release??releases.value.find(item=>item.id===releaseId.value)??releases.value[0]);
const canAttach=computed(()=>fieldMode('site.evidence',project.value,area.value)==='edit');
const noteView=computed(()=>fieldMode(kind.value==='PROGRESS'?'site.progressNote':'site.reportDetail',project.value,area.value));
const title = computed(() => props.pageKey === 'sync' ? '施工进度接收' : kind.value ? kindName[kind.value] : '施工记录与复核');
const writing = computed(() => permitted('site.write',project.value,area.value,'construction/'+actionPage.value,true));
const records = ref<Item[]>([]);
const releases = ref<Release[]>([]);
const approvals = ref<Approval[]>([]);
const pending = ref(false);
const busy = ref(false);
const error = ref('');
const status = ref('');
const revision = ref(0);
const openForm = ref(route.query.mode === 'submit');
const releaseId = ref('');
const name = ref('');
const source = ref('');
const detail = ref('');
const code = ref('');
const percent = ref(0);
const steps = ref([{ name: '', day: 1 }]);
const day = ref(1);
const record = computed(() => records.value.find(({ id }) => id === route.query.record));
const recordApprovals = computed(() => approvals.value.filter(({ subjectId }) => subjectId === record.value?.id));
const approval = computed(() => recordApprovals.value[0]);
const issueResult = ref('');
watch(record, () => { day.value = 1; issueResult.value = ''; });
const rows = computed(() => records.value.filter(row => !kind.value || row.kind === kind.value));
const maxDay = computed(() => Math.max(1, ...(record.value?.data.steps ?? []).map(({ day }) => day)));
watch([resource, revision], async ([path], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  error.value = ''; pending.value = Boolean(path);
  if (!path) { records.value = []; releases.value = []; approvals.value = []; return; }
  try {
    const data = await read<{ records: Item[]; releases: Release[]; approvals: Approval[] }>(path, controller.signal);
    if (controller.signal.aborted) return;
    records.value = data.records; releases.value = data.releases; approvals.value = data.approvals;
    if (!data.releases.some(({id}) => id === releaseId.value)) releaseId.value = data.releases.find(({id}) => id === route.query.release)?.id ?? data.releases[0]?.id ?? '';
  } catch (reason) { if (!controller.signal.aborted) error.value = (reason as Error).message; }
  finally { if (!controller.signal.aborted) pending.value = false; }
}, { immediate: true });
watch(resource, () => { records.value = []; releases.value = []; approvals.value = []; releaseId.value = ''; });
function select(id?: string) { return router.replace({ query: { ...route.query, ...scope.value, record: id, mode: undefined } }); }
function closeForm() {
  openForm.value = false; error.value = '';evidence.value=[];
  if (route.query.mode === 'submit') void router.replace({ query: { ...route.query, mode: undefined } });
}
async function submit() {
  if (!releaseId.value || busy.value) return;
  busy.value = true; error.value = ''; status.value = '';
  try {
    const result = kind.value === 'PROGRESS'
      ? await siteWrite<Item & {approval?:Approval}>('site/' + base.value + '/progress', 'POST', { releaseId: releaseId.value, source: 'IMPORT', percent: percent.value, note: noteView.value==='edit'?detail.value:undefined },evidence.value)
      : await siteWrite<Item & {approval?:Approval}>(resource.value + '/releases/' + releaseId.value, 'POST',
        { title: name.value, kind: kind.value, source: source.value, detail: noteView.value==='edit'?detail.value:undefined, componentCode: code.value, steps: steps.value, date:date.value,completed:completed.value,factors:factors.value },evidence.value);
    openForm.value = false;evidence.value=[];date.value='';completed.value='';factors.value='';
    await select(result.id);
    revision.value++;
    status.value = '已送审。'+(nextApproval(result.approval)?' 当前办理 · '+nextApproval(result.approval):'');
  } catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = false; }
}
async function decide(value: Decision) {
  if (!record.value || busy.value) return;
  busy.value = true; error.value = '';
  try { await write(resource.value + '/' + record.value.id + '/decision', 'POST', value); revision.value++; }
  catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = false; }
}
async function convert() {
  if (!record.value || busy.value) return;
  busy.value = true; error.value = '';
  try { const item = await write<{id:string}>(resource.value + '/' + record.value.id + '/issue', 'POST', {}); issueResult.value = item.id; }
  catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <main class="main"><div class="content operation-page">
    <ModuleHeader module="construction" :title="title" description="施工记录关联到具体发布成果，审批后进入同一区域的业务记录。" :project="project" :area="area" :submit="openForm">
      <button v-if="kind && writing && !openForm" class="button primary compact" @click="openForm=true">{{ kind === 'CLASH' ? '接收检测结果' : '新增记录' }}</button>
    </ModuleHeader>
    <DesignScopeBar :projects="projects" :areas="areas" :project="project" :area="area" :busy="busy || isScopeLoading" @project="changeProject" @area="changeArea" />
    <SiteReleaseScope v-if="!pending && !isScopeLoading" :project="project" :area="area" :release="chosenRelease" />
    <p v-if="scopeError || error" class="notice" role="alert">{{ scopeError || error }}</p>
    <p v-if="status" class="saved" role="status">{{ status }}</p>
    <p v-if="pending" class="notice" role="status">正在读取施工记录…</p>
    <SubmissionDialog :open="Boolean(openForm && kind && writing && project && area)" :title="'新建 · ' + title" :project="project" :area="area" :busy="busy" :error="error" @close="closeForm">
      <form class="record-form" @submit.prevent="submit">
        <div class="form-fields">
          <label>发布成果<select v-model="releaseId" required><option disabled value="">请选择发布版</option>
            <option v-for="item in releases" :key="item.id" :value="item.id">{{ item.serialNo }} · {{ item.title }} · V{{ item.version }}</option></select></label>
          <label v-if="kind !== 'PROGRESS' && kind !== 'DAILY'">记录名称<input v-model.trim="name" required maxlength="80"></label>
          <label v-if="kind === 'CLASH'">检测来源<input v-model.trim="source" required maxlength="80" placeholder="报告编号或检测来源"></label>
          <label v-if="kind === 'CLASH'">构件编码（选填）<input v-model.trim="code" maxlength="80"></label>
          <label v-if="kind === 'PROGRESS'">进度百分比<input v-model.number="percent" type="number" min="0" max="100" required></label>
        </div>
        <template v-if="kind==='DAILY'">
          <label class="review-note">日报日期<input v-model="date" type="date" required></label>
          <label class="review-note">当日完成内容<textarea v-model.trim="completed" rows="3" maxlength="1200" required></textarea></label>
          <label class="review-note">影响因素<textarea v-model.trim="factors" rows="2" maxlength="800"></textarea></label>
        </template>
        <label v-else-if="noteView==='edit'" class="review-note">{{ kind === 'CLASH' ? '冲突位置及检测结果' : '说明（选填）' }}<textarea v-model.trim="detail" :required="kind === 'CLASH'" maxlength="400"></textarea></label>
        <div v-if="kind === 'SIMULATION'">
          <p class="muted">按相对日序编排施工工序。审批通过后可按天查看工序演进。</p>
          <div v-for="(step,index) in steps" :key="index" class="form-fields">
            <label>工序名称<input v-model.trim="step.name" required maxlength="80"></label>
            <label>计划日序<input v-model.number="step.day" type="number" min="1" max="3650" required></label>
            <button type="button" class="button compact" :disabled="steps.length === 1" @click="steps.splice(index,1)">移除工序</button>
          </div>
          <button type="button" class="button" :disabled="steps.length >= 50" @click="steps.push({name:'',day:1})">添加工序</button>
        </div>
        <SiteEvidenceInput v-if="canAttach" v-model="evidence" :busy="busy"/>
        <div class="actions"><button class="button primary" :disabled="busy || !releases.length">提交审批</button><button type="button" class="button" @click="closeForm">取消</button></div>
        <p v-if="!releases.length" class="muted">请先在流程管控发布对应成果。</p>
      </form>
    </SubmissionDialog>
    <section v-if="!pending" class="panel"><div class="panel-heading"><h2>{{ title }}列表</h2>
      <div v-if="pageKey==='activity'" class="actions" aria-label="施工记录分类">
        <button type="button" class="button compact" :aria-pressed="tab==='all'" @click="tab='all'">全部记录</button>
        <button v-if="showPage('construction','clash',project,area)" type="button" class="button compact" :aria-pressed="tab==='clash'" @click="tab='clash'">冲突检测</button>
        <button v-if="showPage('construction','simulation',project,area)" type="button" class="button compact" :aria-pressed="tab==='simulation'" @click="tab='simulation'">工序模拟</button>
      </div></div>
      <p v-if="!rows.length" class="empty">当前区域暂无记录。</p>
      <div v-else class="table-scroll"><table role="table" class="phone-records">
        <thead role="rowgroup"><tr role="row"><th role="columnheader">流水号</th><th role="columnheader">记录</th><th role="columnheader">类型</th><th role="columnheader">状态</th><th role="columnheader">操作</th></tr></thead>
        <tbody role="rowgroup"><tr role="row" v-for="item in rows" :key="item.id">
          <td role="cell" class="document-serial">{{ item.serialNo }}</td><td role="cell" data-phone-title>{{ item.title }}</td><td role="cell" data-phone-label="类型">{{ kindName[item.kind] }}</td><td role="cell" data-phone-label="状态">{{ approvalState[item.status] }}</td>
          <td role="cell"><button class="button compact" @click="select(item.id)">查看详情</button></td>
        </tr></tbody>
      </table></div>
    </section>
    <RecordDialog :open="Boolean(record) && !openForm" title="施工记录详情" @close="select()">
      <div v-if="record" class="record-detail">
        <DocumentContext :project="project" :area="area" :serial="record.serialNo" />
        <h3>{{ record.title }} · {{ approvalState[record.status] }}</h3>
        <p>来源 {{ record.source }} · {{ record.release.title }} V{{ record.release.version }}</p>
        <p v-if="record.data.workQuantity">{{record.data.workStep}} · {{record.data.workDate}} · 本次工程量 {{record.data.workQuantity}} {{record.data.workUnit}}</p>
        <p v-if="record.data.percent !== undefined">登记进度 {{ record.data.percent }}%</p>
        <div v-if="record.kind==='DAILY'"><p>日报日期 {{record.data.date}}</p><p>当日完成 {{record.data.completed}}</p><p v-if="record.data.factors">影响因素 {{record.data.factors}}</p></div>
        <p v-if="record.data.componentCode">构件 {{ record.data.componentCode }}</p>
        <p>{{ record.data.detail ?? record.data.note ?? record.data.resolution }}</p>
        <EvidenceFiles :files="record.evidence" :base="'site/'+base+'/evidence/activity/'+record.id"/>
        <template v-if="record.data.steps?.length">
          <label v-if="record.status === 'APPROVED'">查看到第 {{ day }} 日<input v-model.number="day" type="range" min="1" :max="maxDay"></label>
          <ol class="event-list"><li v-for="(step,index) in record.data.steps" :key="index">第 {{ step.day }} 日 · {{ step.name }}
            <span v-if="record.status === 'APPROVED'" class="state">{{ step.day <= day ? '已到计划日' : '后续工序' }}</span></li></ol>
        </template>
        <ApprovalPanel v-if="approval" :item="approval" :busy="busy" @decide="decide" />
        <details v-for="history in recordApprovals.slice(1)" :key="history.id" class="version">
          <summary>第 {{ history.round }} 轮 · {{ approvalState[history.status] }}</summary>
          <p v-if="history.payload?.resolution">{{ history.payload.resolution }}</p>
          <ApprovalPanel :item="history" readonly />
        </details>
        <p v-if="error" class="form-message" role="alert">{{ error }}</p>
        <div class="actions">
          <button v-if="record.kind === 'CLASH' && record.status === 'APPROVED' && writing && !(record.issueId || issueResult)" type="button" class="button primary" :disabled="busy" @click="convert">转为现场问题</button>
          <RouterLink v-if="record.issueId || issueResult" class="button compact" :to="{ path:'/modules/construction/issues', query:{...scope,issue:record.issueId || issueResult} }">打开现场问题</RouterLink>
        </div>
      </div>
    </RecordDialog>
  </div></main>
</template>
